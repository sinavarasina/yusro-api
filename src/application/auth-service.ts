import { conflict, forbidden, notFound, unauthenticated } from '../domain/errors.js';
import type { Actor, AuthSession, UserProfile } from '../domain/models.js';
import type {
  AdminCreateUserInput,
  AdminUpdateUserInput,
  AuthProvider,
  Clock,
  ProfileRepository,
  RegisterInput,
} from '../domain/ports.js';

export class AuthService {
  constructor(
    private readonly authProvider: AuthProvider,
    private readonly profiles: ProfileRepository,
    private readonly clock: Clock,
  ) {}

  async register(input: RegisterInput): Promise<{
    session: AuthSession | null;
    profile: UserProfile;
  }> {
    const result = await this.authProvider.register(input);
    try {
      const profile = await this.profiles.ensureProfile({
        userId: result.identity.userId,
        displayName: input.displayName,
      });

      if (profile.disabledAt) {
        throw forbidden('The account is disabled.');
      }

      return { session: result.session, profile: withEmail(profile, result.identity.email) };
    } catch (error) {
      await this.authProvider.adminDeleteUser(result.identity.userId).catch(() => undefined);
      throw error;
    }
  }

  async login(
    email: string,
    password: string,
  ): Promise<{
    session: AuthSession;
    profile: UserProfile;
  }> {
    const session = await this.authProvider.login(email, password);
    const profile = await this.profiles.ensureProfile({
      userId: session.user.id,
      displayName: null,
    });

    if (profile.disabledAt) {
      await this.authProvider.logout(session.accessToken).catch(() => undefined);
      throw forbidden('The account is disabled.');
    }

    await this.profiles.touchLastSeen(profile.userId, this.clock.now());
    return { session, profile: withEmail(profile, session.user.email) };
  }

  async refresh(refreshToken: string): Promise<{
    session: AuthSession;
    profile: UserProfile;
  }> {
    const session = await this.authProvider.refresh(refreshToken);
    try {
      const profile = await this.profiles.getByUserId(session.user.id);
      if (!profile) {
        throw unauthenticated('The account profile no longer exists.');
      }
      if (profile.disabledAt) {
        throw forbidden('The account is disabled.');
      }
      await this.profiles.touchLastSeen(profile.userId, this.clock.now());
      return { session, profile: withEmail(profile, session.user.email) };
    } catch (error) {
      // Refresh tokens rotate before profile checks. Revoke the newly issued session
      // when the account can no longer be used so no orphan active session remains.
      await this.authProvider.logout(session.accessToken).catch(() => undefined);
      throw error;
    }
  }

  async logout(accessToken: string): Promise<void> {
    await this.authProvider.logout(accessToken);
  }

  async authenticate(accessToken: string): Promise<Actor> {
    const identity = await this.authProvider.verifyAccessToken(accessToken);
    const profile = await this.profiles.getByUserId(identity.userId);
    if (!profile) {
      throw unauthenticated('The account profile was not found.');
    }
    if (profile.disabledAt) {
      throw forbidden('The account is disabled.');
    }
    return {
      userId: identity.userId,
      email: identity.email,
      role: profile.role,
    };
  }

  async heartbeat(actor: Actor): Promise<Date> {
    return this.profiles.touchLastSeen(actor.userId, this.clock.now());
  }

  async getProfile(actor: Actor): Promise<UserProfile> {
    const profile = await this.profiles.getByUserId(actor.userId);
    if (!profile) {
      throw notFound('User profile was not found.');
    }
    return withEmail(profile, actor.email);
  }

  async adminCreateUser(input: AdminCreateUserInput): Promise<UserProfile> {
    const identity = await this.authProvider.adminCreateUser(input);
    try {
      const profile = await this.profiles.ensureProfile({
        userId: identity.userId,
        displayName: input.displayName,
        role: input.role,
      });
      return withEmail(profile, identity.email);
    } catch (error) {
      await this.authProvider.adminDeleteUser(identity.userId).catch(() => undefined);
      throw error;
    }
  }

  async adminUpdateUser(
    actor: Actor,
    userId: string,
    input: AdminUpdateUserInput,
  ): Promise<UserProfile> {
    if (
      actor.userId === userId &&
      (input.disabled === true || (input.role !== undefined && input.role !== 'admin'))
    ) {
      throw conflict('An administrator cannot disable or demote their own active account.');
    }

    const existing = await this.profiles.getByUserId(userId);
    if (!existing) {
      throw notFound('User was not found.');
    }

    const identity =
      input.email !== undefined || input.password !== undefined
        ? await this.authProvider.adminUpdateUser(userId, input)
        : null;
    const profile = await this.profiles.update(userId, input);
    return withEmail(profile, identity?.email ?? existing.email);
  }

  async adminDeleteUser(actor: Actor, userId: string): Promise<void> {
    if (actor.userId === userId) {
      throw conflict('An administrator cannot delete their own active account.');
    }
    const existing = await this.profiles.getByUserId(userId);
    if (!existing) {
      throw notFound('User was not found.');
    }
    await this.authProvider.adminDeleteUser(userId);
  }

  async adminListUsers(
    page: number,
    perPage: number,
  ): Promise<{
    users: UserProfile[];
    total: number;
  }> {
    const identities = await this.authProvider.adminListUsers(page, perPage);
    const profiles = await this.profiles.getByUserIds(
      identities.users.map((identity) => identity.userId),
    );
    const byId = new Map(profiles.map((profile) => [profile.userId, profile]));

    return {
      users: identities.users.map((identity) => {
        const profile = byId.get(identity.userId);
        if (!profile) {
          throw notFound(`Profile for user ${identity.userId} was not found.`);
        }
        return { ...profile, email: identity.email };
      }),
      total: identities.total,
    };
  }
}

function withEmail(profile: UserProfile, email: string | null): UserProfile {
  return { ...profile, email };
}
