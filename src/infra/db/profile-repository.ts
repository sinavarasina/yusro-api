import { notFound } from '../../domain/errors.js';
import type {
  AdminUpdateUserInput,
  ProfileRepository,
  SelfProfileUpdateInput,
} from '../../domain/ports.js';
import type { Role, UserProfile } from '../../domain/models.js';
import type { Database } from './client.js';
import { toSqlNullable } from './database-values.js';
import { mapProfile, type ProfileRow } from './row-mappers.js';

const PROFILE_SELECT = `
  p.user_id, p.display_name, p.phone, p.school, p.role, p.disabled_at,
  p.last_seen_at, p.created_at, p.updated_at,
  a.id as avatar_id, a.bucket as avatar_bucket, a.object_key as avatar_object_key,
  a.mime_type as avatar_mime_type, a.size_bytes as avatar_size_bytes,
  a.etag as avatar_etag, a.created_at as avatar_created_at,
  a.updated_at as avatar_updated_at
`;

export class PostgresProfileRepository implements ProfileRepository {
  constructor(private readonly sql: Database) {}

  async ensureProfile(input: {
    userId: string;
    displayName: string | null;
    role?: Role;
  }): Promise<UserProfile> {
    await this.sql`
      insert into public.profiles (user_id, display_name, role)
      values (${input.userId}::uuid, ${input.displayName}, ${input.role ?? 'user'}::public.app_role)
      on conflict (user_id) do update
      set display_name = coalesce(public.profiles.display_name, excluded.display_name),
          role = case
            when ${input.role !== undefined} then excluded.role
            else public.profiles.role
          end,
          updated_at = now()
    `;
    return this.requireProfile(input.userId);
  }

  async getByUserId(userId: string): Promise<UserProfile | null> {
    const rows = await this.sql<ProfileRow[]>`
      select ${this.sql.unsafe(PROFILE_SELECT)}
      from public.profiles p
      left join public.profile_avatars a on a.user_id = p.user_id
      where p.user_id = ${userId}::uuid
      limit 1
    `;
    return rows[0] ? mapProfile(rows[0]) : null;
  }

  async getByUserIds(userIds: readonly string[]): Promise<UserProfile[]> {
    if (userIds.length === 0) return [];
    const rows = await this.sql<ProfileRow[]>`
      select ${this.sql.unsafe(PROFILE_SELECT)}
      from public.profiles p
      left join public.profile_avatars a on a.user_id = p.user_id
      where p.user_id = any(${this.sql.array([...userIds])}::uuid[])
    `;
    return rows.map((row) => mapProfile(row));
  }

  async update(userId: string, input: AdminUpdateUserInput): Promise<UserProfile> {
    const displayName = toSqlNullable(input.displayName);
    const phone = toSqlNullable(input.phone);
    const school = toSqlNullable(input.school);
    const role = input.role ?? null;
    const disabledAt =
      input.disabled === undefined ? null : input.disabled ? new Date() : ('enabled' as const);

    const rows = await this.sql<{ userId: string }[]>`
      update public.profiles
      set display_name = case
            when ${input.displayName !== undefined} then ${displayName}
            else display_name
          end,
          phone = case
            when ${input.phone !== undefined} then ${phone}
            else phone
          end,
          school = case
            when ${input.school !== undefined} then ${school}
            else school
          end,
          role = coalesce(${role}::public.app_role, role),
          disabled_at = case
            when ${input.disabled === undefined} then disabled_at
            when ${disabledAt === 'enabled'} then null
            else ${disabledAt instanceof Date ? disabledAt : null}
          end,
          updated_at = now()
      where user_id = ${userId}::uuid
      returning user_id
    `;
    if (!rows[0]) throw notFound('User was not found.');
    return this.requireProfile(userId);
  }

  async updateSelf(userId: string, input: SelfProfileUpdateInput): Promise<UserProfile> {
    const displayName = toSqlNullable(input.displayName);
    const phone = toSqlNullable(input.phone);
    const school = toSqlNullable(input.school);

    const rows = await this.sql<{ userId: string }[]>`
      update public.profiles
      set display_name = case
            when ${input.displayName !== undefined} then ${displayName}
            else display_name
          end,
          phone = case
            when ${input.phone !== undefined} then ${phone}
            else phone
          end,
          school = case
            when ${input.school !== undefined} then ${school}
            else school
          end,
          updated_at = now()
      where user_id = ${userId}::uuid
      returning user_id
    `;
    if (!rows[0]) throw notFound('User profile was not found.');
    return this.requireProfile(userId);
  }

  async touchLastSeen(userId: string, now: Date): Promise<Date> {
    const rows = await this.sql<{ lastSeenAt: Date }[]>`
      update public.profiles
      set last_seen_at = ${now}, updated_at = ${now}
      where user_id = ${userId}::uuid
        and (last_seen_at is null or last_seen_at < ${new Date(now.getTime() - 6 * 60 * 60 * 1000)})
      returning last_seen_at
    `;
    if (rows[0]) return rows[0].lastSeenAt;

    const existing = await this.sql<{ lastSeenAt: Date | null }[]>`
      select last_seen_at from public.profiles where user_id = ${userId}::uuid
    `;
    if (!existing[0]) throw notFound('User profile was not found.');
    return existing[0].lastSeenAt ?? now;
  }

  private async requireProfile(userId: string): Promise<UserProfile> {
    const profile = await this.getByUserId(userId);
    if (!profile) throw notFound('User profile was not found.');
    return profile;
  }
}
