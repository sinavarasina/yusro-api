import { conflict, notFound } from '../../domain/errors.js';
import type {
  ProfileAvatarRepository,
  ProfileAvatarUploadReservation,
} from '../../domain/ports.js';
import type { ProfileAvatar } from '../../domain/models.js';
import type { Database } from './client.js';
import { type DatabaseInteger, toSafeInteger } from './database-values.js';
import { mapProfileAvatar, type ProfileAvatarRow } from './row-mappers.js';

type ReservationRow = Omit<ProfileAvatarUploadReservation, 'expectedSizeBytes'> & {
  expectedSizeBytes: DatabaseInteger;
};

const mapReservation = (row: ReservationRow): ProfileAvatarUploadReservation => ({
  ...row,
  expectedSizeBytes: toSafeInteger(
    row.expectedSizeBytes,
    'profile_avatar_uploads.expected_size_bytes',
  ),
});

export class PostgresProfileAvatarRepository implements ProfileAvatarRepository {
  constructor(private readonly sql: Database) {}

  async reserveUpload(input: {
    id: string;
    userId: string;
    bucket: string;
    objectKey: string;
    mimeType: string;
    expectedSizeBytes: number;
    expiresAt: Date;
    now: Date;
  }): Promise<void> {
    await this.sql`
      insert into public.profile_avatar_uploads (
        id, user_id, bucket, object_key, mime_type, expected_size_bytes,
        status, expires_at, created_at, updated_at
      ) values (
        ${input.id}::uuid, ${input.userId}::uuid, ${input.bucket},
        ${input.objectKey}, ${input.mimeType}, ${input.expectedSizeBytes},
        'reserved', ${input.expiresAt}, ${input.now}, ${input.now}
      )
    `;
  }

  async getReservation(input: {
    id: string;
    userId: string;
  }): Promise<ProfileAvatarUploadReservation | null> {
    const rows = await this.sql<ReservationRow[]>`
      select id, user_id, bucket, object_key, mime_type,
             expected_size_bytes, status, expires_at
      from public.profile_avatar_uploads
      where id = ${input.id}::uuid
        and user_id = ${input.userId}::uuid
      limit 1
    `;
    return rows[0] ? mapReservation(rows[0]) : null;
  }

  async finalizeUpload(input: {
    reservationId: string;
    userId: string;
    sizeBytes: number;
    etag: string | null;
    now: Date;
  }): Promise<ProfileAvatar> {
    return this.sql.begin(async (tx) => {
      const rows = await tx<ReservationRow[]>`
        select id, user_id, bucket, object_key, mime_type,
               expected_size_bytes, status, expires_at
        from public.profile_avatar_uploads
        where id = ${input.reservationId}::uuid
          and user_id = ${input.userId}::uuid
        for update
      `;
      const reservation = rows[0] ? mapReservation(rows[0]) : null;
      if (!reservation) throw notFound('Profile avatar upload reservation was not found.');

      if (reservation.status === 'finalized') {
        const existing = await readAvatar(tx, input.userId);
        if (!existing || existing.id !== reservation.id) {
          throw conflict('Profile avatar reservation is finalized but no longer attached.');
        }
        return existing;
      }
      if (reservation.status !== 'reserved' || reservation.expiresAt <= input.now) {
        throw conflict('Profile avatar upload reservation has expired.');
      }

      const current = await readAvatar(tx, input.userId, true);
      await tx`
        delete from public.storage_deletion_queue
        where bucket = ${reservation.bucket}
          and object_key = ${reservation.objectKey}
      `;
      await tx`
        insert into public.profile_avatars (
          id, user_id, bucket, object_key, mime_type, size_bytes, etag,
          created_at, updated_at
        ) values (
          ${reservation.id}::uuid, ${input.userId}::uuid, ${reservation.bucket},
          ${reservation.objectKey}, ${reservation.mimeType}, ${input.sizeBytes},
          ${input.etag}, ${input.now}, ${input.now}
        )
        on conflict (user_id) do update set
          id = excluded.id,
          bucket = excluded.bucket,
          object_key = excluded.object_key,
          mime_type = excluded.mime_type,
          size_bytes = excluded.size_bytes,
          etag = excluded.etag,
          updated_at = excluded.updated_at
      `;
      await tx`
        update public.profile_avatar_uploads
        set status = 'finalized', finalized_at = ${input.now}, updated_at = ${input.now}
        where id = ${reservation.id}::uuid
      `;

      if (current && current.id !== reservation.id) {
        await queueDeletion(
          tx,
          current.bucket,
          current.objectKey,
          'profile_avatar_replaced',
          input.now,
        );
      }

      const avatar = await readAvatar(tx, input.userId);
      if (!avatar) throw notFound('Profile avatar could not be finalized.');
      return avatar;
    });
  }

  async removeForUser(userId: string, _now: Date): Promise<void> {
    await this.sql.begin(async (tx) => {
      const current = await readAvatar(tx, userId, true);
      if (!current) return;
      await tx`delete from public.profile_avatars where user_id = ${userId}::uuid`;
    });
  }
}

async function readAvatar(
  tx: Database,
  userId: string,
  forUpdate = false,
): Promise<ProfileAvatar | null> {
  const rows = forUpdate
    ? await tx<ProfileAvatarRow[]>`
        select id, user_id, bucket, object_key, mime_type, size_bytes, etag,
               created_at, updated_at
        from public.profile_avatars
        where user_id = ${userId}::uuid
        for update
      `
    : await tx<ProfileAvatarRow[]>`
        select id, user_id, bucket, object_key, mime_type, size_bytes, etag,
               created_at, updated_at
        from public.profile_avatars
        where user_id = ${userId}::uuid
      `;
  return rows[0] ? mapProfileAvatar(rows[0]) : null;
}

async function queueDeletion(
  tx: Database,
  bucket: string,
  objectKey: string,
  reason: string,
  now: Date,
): Promise<void> {
  await tx`
    insert into public.storage_deletion_queue (
      bucket, object_key, reason, status, available_at, created_at, updated_at
    ) values (
      ${bucket}, ${objectKey}, ${reason}, 'pending', ${now}, ${now}, ${now}
    )
    on conflict (bucket, object_key) do update
    set status = case
          when public.storage_deletion_queue.status = 'processing'
          then 'processing'::public.deletion_status
          else 'pending'::public.deletion_status
        end,
        reason = excluded.reason,
        available_at = least(public.storage_deletion_queue.available_at, excluded.available_at),
        completed_at = null,
        updated_at = excluded.updated_at
  `;
}
