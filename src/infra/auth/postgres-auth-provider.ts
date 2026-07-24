import { timingSafeEqual } from 'node:crypto';
import { conflict, unauthenticated } from '../../domain/errors.js';
import type {
  AdminCreateUserInput,
  AdminUpdateUserInput,
  AuthProvider,
  RegisterInput,
} from '../../domain/ports.js';
import type { AuthIdentity, AuthSession } from '../../domain/models.js';
import type { Database } from '../db/client.js';
import { ScryptPasswordHasher } from './password-hasher.js';
import { TokenService } from './token-service.js';

type AccountRow = {
  userId: string;
  email: string;
  passwordHash: string;
};

type SessionRow = {
  id: string;
  userId: string;
  email: string;
  refreshTokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
};

export class PostgresAuthProvider implements AuthProvider {
  constructor(
    private readonly sql: Database,
    private readonly hasher: ScryptPasswordHasher,
    private readonly tokens: TokenService,
    private readonly options: {
      accessTokenTtlSeconds: number;
      refreshTokenTtlDays: number;
    },
  ) {}

  async register(input: RegisterInput) {
    const passwordHash = await this.hasher.hash(input.password);
    let identity: AuthIdentity;
    try {
      const rows = await this.sql<AccountRow[]>`
        insert into public.app_accounts (email, password_hash)
        values (${normalizeEmail(input.email)}::citext, ${passwordHash})
        returning id as user_id, email::text as email, password_hash
      `;
      const row = rows[0];
      if (!row) throw new Error('Account insert returned no row.');
      identity = { userId: row.userId, email: row.email };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict('An account with this email already exists.');
      }
      throw error;
    }

    return { identity, session: await this.issueSession(identity) };
  }

  async login(email: string, password: string): Promise<AuthSession> {
    const rows = await this.sql<AccountRow[]>`
      select id as user_id, email::text as email, password_hash
      from public.app_accounts
      where email = ${normalizeEmail(email)}::citext
      limit 1
    `;
    const account = rows[0];
    const valid = account
      ? await this.hasher.verify(password, account.passwordHash)
      : await this.hasher.verify(password, DUMMY_PASSWORD_HASH);
    if (!account || !valid) {
      throw unauthenticated('Email or password is incorrect.');
    }
    return this.issueSession({ userId: account.userId, email: account.email });
  }

  async refresh(refreshToken: string): Promise<AuthSession> {
    const parsed = parseRefreshToken(refreshToken);
    const tokenHash = this.tokens.hashRefreshSecret(parsed.secret);

    return this.sql.begin(async (tx) => {
      const rows = await tx<SessionRow[]>`
        select s.id, s.user_id, a.email::text as email, s.refresh_token_hash,
               s.expires_at, s.revoked_at
        from public.auth_sessions s
        join public.app_accounts a on a.id = s.user_id
        where s.id = ${parsed.sessionId}::uuid
        for update
      `;
      const session = rows[0];
      if (
        !session ||
        session.revokedAt ||
        session.expiresAt <= new Date() ||
        !safeEqualText(session.refreshTokenHash, tokenHash)
      ) {
        throw unauthenticated('The refresh token is invalid or expired.');
      }

      await tx`
        update public.auth_sessions
        set revoked_at = now(), last_used_at = now()
        where id = ${session.id}::uuid
      `;
      return this.issueSession(
        { userId: session.userId, email: session.email },
        tx,
      );
    });
  }

  async logout(accessToken: string): Promise<void> {
    const claims = await this.tokens.verifyAccessToken(accessToken);
    await this.sql`
      update public.auth_sessions
      set revoked_at = coalesce(revoked_at, now()), last_used_at = now()
      where id = ${claims.sessionId}::uuid and user_id = ${claims.userId}::uuid
    `;
  }

  async verifyAccessToken(accessToken: string): Promise<AuthIdentity> {
    const claims = await this.tokens.verifyAccessToken(accessToken);
    const rows = await this.sql<{ exists: boolean }[]>`
      select exists(
        select 1 from public.auth_sessions
        where id = ${claims.sessionId}::uuid
          and user_id = ${claims.userId}::uuid
          and revoked_at is null
          and expires_at > now()
      ) as exists
    `;
    if (!rows[0]?.exists) throw unauthenticated('The session is no longer active.');
    return { userId: claims.userId, email: claims.email };
  }

  async adminCreateUser(input: AdminCreateUserInput): Promise<AuthIdentity> {
    const passwordHash = await this.hasher.hash(input.password);
    try {
      const rows = await this.sql<AccountRow[]>`
        insert into public.app_accounts (email, password_hash)
        values (${normalizeEmail(input.email)}::citext, ${passwordHash})
        returning id as user_id, email::text as email, password_hash
      `;
      const row = rows[0];
      if (!row) throw new Error('Account insert returned no row.');
      return { userId: row.userId, email: row.email };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict('An account with this email already exists.');
      }
      throw error;
    }
  }

  async adminUpdateUser(userId: string, input: AdminUpdateUserInput): Promise<AuthIdentity> {
    const passwordHash =
      input.password === undefined ? null : await this.hasher.hash(input.password);
    try {
      const rows = await this.sql<{ userId: string; email: string }[]>`
        update public.app_accounts
        set email = case
              when ${input.email !== undefined} then ${normalizeEmail(input.email ?? '')}::citext
              else email
            end,
            password_hash = coalesce(${passwordHash}, password_hash),
            updated_at = now()
        where id = ${userId}::uuid
        returning id as user_id, email::text as email
      `;
      const row = rows[0];
      if (!row) throw unauthenticated('User was not found.');
      if (passwordHash) {
        await this.sql`
          update public.auth_sessions
          set revoked_at = coalesce(revoked_at, now())
          where user_id = ${userId}::uuid
        `;
      }
      return { userId: row.userId, email: row.email };
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict('An account with this email already exists.');
      }
      throw error;
    }
  }

  async adminDeleteUser(userId: string): Promise<void> {
    await this.sql`delete from public.app_accounts where id = ${userId}::uuid`;
  }

  async adminListUsers(page: number, perPage: number) {
    const offset = (page - 1) * perPage;
    const [users, totals] = await Promise.all([
      this.sql<{ userId: string; email: string }[]>`
        select id as user_id, email::text as email
        from public.app_accounts
        order by created_at desc, id
        limit ${perPage} offset ${offset}
      `,
      this.sql<{ total: number }[]>`
        select count(*)::int as total from public.app_accounts
      `,
    ]);
    return { users, total: totals[0]?.total ?? 0 };
  }

  private async issueSession(
    identity: AuthIdentity,
    database: Database = this.sql,
  ): Promise<AuthSession> {
    const secret = this.tokens.createRefreshSecret();
    const refreshTokenHash = this.tokens.hashRefreshSecret(secret);
    const expiresAt = new Date(
      Date.now() + this.options.refreshTokenTtlDays * 24 * 60 * 60 * 1000,
    );
    const rows = await database<{ id: string }[]>`
      insert into public.auth_sessions (user_id, refresh_token_hash, expires_at)
      values (${identity.userId}::uuid, ${refreshTokenHash}, ${expiresAt})
      returning id
    `;
    const sessionId = rows[0]?.id;
    if (!sessionId) throw new Error('Session insert returned no row.');
    const accessToken = await this.tokens.issueAccessToken({
      userId: identity.userId,
      email: identity.email,
      sessionId,
    });
    return {
      accessToken,
      refreshToken: `${sessionId}.${secret}`,
      expiresIn: this.options.accessTokenTtlSeconds,
      expiresAt: Math.floor(Date.now() / 1000) + this.options.accessTokenTtlSeconds,
      tokenType: 'bearer',
      user: { id: identity.userId, email: identity.email },
    };
  }
}

const DUMMY_PASSWORD_HASH =
  'scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA$tXx13xRyV6JXY3McCyDXhCMDMekuYYyLW6yyVbVvEONk350nRoknU2jCtWpe7BGcYu_r8xQnOUxFJLWNjhu5PA';

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function parseRefreshToken(token: string): { sessionId: string; secret: string } {
  const [sessionId, secret, extra] = token.split('.');
  if (
    !sessionId ||
    !UUID_PATTERN.test(sessionId) ||
    !secret ||
    extra ||
    secret.length < 32
  ) {
    throw unauthenticated('The refresh token is invalid or expired.');
  }
  return { sessionId, secret };
}

function safeEqualText(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === '23505');
}
