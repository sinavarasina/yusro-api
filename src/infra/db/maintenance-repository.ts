import type { MaintenanceRepository, StorageDeletion } from '../../domain/ports.js';
import type { Database } from './client.js';
import { type DatabaseInteger, toSafeInteger } from './database-values.js';

type StorageDeletionRow = Omit<StorageDeletion, 'id'> & { id: DatabaseInteger };

const mapStorageDeletion = (row: StorageDeletionRow): StorageDeletion => ({
  ...row,
  id: toSafeInteger(row.id, 'storage_deletion_queue.id'),
});

export class PostgresMaintenanceRepository implements MaintenanceRepository {
  constructor(private readonly sql: Database) {}

  async expireAssessmentSessions(input: {
    expiresBefore: Date;
    now: Date;
    limit: number;
  }): Promise<number> {
    const rows = await this.sql<{ count: number }[]>`
      with expired as (
        select id
        from public.assessment_sessions
        where status = 'pending' and expires_at <= ${input.expiresBefore}
        order by expires_at, id
        limit ${input.limit}
        for update skip locked
      ), updated as (
        update public.assessment_sessions s
        set status = 'expired', updated_at = ${input.now}
        from expired e
        where s.id = e.id
        returning s.id
      )
      select count(*)::int as count from updated
    `;
    return rows[0]?.count ?? 0;
  }

  async expireLessonAudioUploads(input: {
    expiresBefore: Date;
    now: Date;
    limit: number;
  }): Promise<number> {
    const rows = await this.sql<{ count: number }[]>`
      with expired as (
        select id, bucket, object_key
        from public.lesson_audio_uploads
        where status = 'reserved' and expires_at <= ${input.expiresBefore}
        order by expires_at, id
        limit ${input.limit}
        for update skip locked
      ), updated as (
        update public.lesson_audio_uploads u
        set status = 'expired', updated_at = ${input.now}
        from expired e
        where u.id = e.id
        returning e.bucket, e.object_key
      ), queued as (
        insert into public.storage_deletion_queue (
          bucket, object_key, reason, status, available_at, created_at, updated_at
        )
        select bucket, object_key, 'lesson_audio_upload_expired', 'pending',
               ${input.now}, ${input.now}, ${input.now}
        from updated
        on conflict (bucket, object_key) do update
        set status = case
              when public.storage_deletion_queue.status = 'completed'
                then 'completed'::public.deletion_status
              when public.storage_deletion_queue.status = 'processing'
                then 'processing'::public.deletion_status
              else 'pending'::public.deletion_status
            end,
            reason = excluded.reason,
            available_at = least(public.storage_deletion_queue.available_at, excluded.available_at),
            updated_at = excluded.updated_at
        returning 1
      )
      select count(*)::int as count from updated
    `;
    return rows[0]?.count ?? 0;
  }

  async expireProfileAvatarUploads(input: {
    expiresBefore: Date;
    now: Date;
    limit: number;
  }): Promise<number> {
    const rows = await this.sql<{ count: number }[]>`
      with expired as (
        select id, bucket, object_key
        from public.profile_avatar_uploads
        where status = 'reserved' and expires_at <= ${input.expiresBefore}
        order by expires_at, id
        limit ${input.limit}
        for update skip locked
      ), updated as (
        update public.profile_avatar_uploads u
        set status = 'expired', updated_at = ${input.now}
        from expired e
        where u.id = e.id
        returning e.bucket, e.object_key
      ), queued as (
        insert into public.storage_deletion_queue (
          bucket, object_key, reason, status, available_at, created_at, updated_at
        )
        select bucket, object_key, 'profile_avatar_upload_expired', 'pending',
               ${input.now}, ${input.now}, ${input.now}
        from updated
        on conflict (bucket, object_key) do update
        set status = case
              when public.storage_deletion_queue.status = 'completed'
                then 'completed'::public.deletion_status
              when public.storage_deletion_queue.status = 'processing'
                then 'processing'::public.deletion_status
              else 'pending'::public.deletion_status
            end,
            reason = excluded.reason,
            available_at = least(public.storage_deletion_queue.available_at, excluded.available_at),
            updated_at = excluded.updated_at
        returning 1
      )
      select count(*)::int as count from updated
    `;
    return rows[0]?.count ?? 0;
  }

  async queueOrphanedAudioAssets(input: {
    olderThan: Date;
    now: Date;
    limit: number;
  }): Promise<number> {
    const rows = await this.sql<{ count: number }[]>`
      with orphaned as (
        select a.id, a.bucket, a.object_key
        from public.audio_assets a
        where a.deleted_at is null
          and a.created_at < ${input.olderThan}
          and not exists (
            select 1
            from public.lesson_items i
            join public.lessons l on l.code = i.lesson_code
            where i.audio_asset_id = a.id
              and i.deleted_at is null
              and l.deleted_at is null
          )
        order by a.created_at, a.id
        limit ${input.limit}
        for update skip locked
      ), updated as (
        update public.audio_assets a
        set deleted_at = ${input.now}
        from orphaned o
        where a.id = o.id
        returning o.bucket, o.object_key
      ), queued as (
        insert into public.storage_deletion_queue (
          bucket, object_key, reason, status, available_at, created_at, updated_at
        )
        select bucket, object_key, 'orphaned_lesson_audio', 'pending',
               ${input.now}, ${input.now}, ${input.now}
        from updated
        on conflict (bucket, object_key) do update
        set status = case
              when public.storage_deletion_queue.status = 'completed'
                then 'completed'::public.deletion_status
              when public.storage_deletion_queue.status = 'processing'
                then 'processing'::public.deletion_status
              else 'pending'::public.deletion_status
            end,
            reason = excluded.reason,
            available_at = least(public.storage_deletion_queue.available_at, excluded.available_at),
            updated_at = excluded.updated_at
        returning 1
      )
      select count(*)::int as count from updated
    `;
    return rows[0]?.count ?? 0;
  }

  async claimStorageDeletions(input: {
    workerId: string;
    now: Date;
    lockUntil: Date;
    limit: number;
  }): Promise<StorageDeletion[]> {
    return this.sql.begin(async (tx) => {
      const rows = await tx<StorageDeletionRow[]>`
        select id, bucket, object_key
        from public.storage_deletion_queue
        where (
            (status in ('pending', 'failed') and available_at <= ${input.now})
            or (status = 'processing' and lock_expires_at < ${input.now})
          )
          and attempts < 10
        order by available_at, id
        limit ${input.limit}
        for update skip locked
      `;
      if (rows.length === 0) return [];
      const deletions = rows.map(mapStorageDeletion);
      const ids = deletions.map((row) => row.id);
      await tx`
        update public.storage_deletion_queue
        set status = 'processing', locked_by = ${input.workerId},
            lock_expires_at = ${input.lockUntil}, attempts = attempts + 1,
            updated_at = ${input.now}
        where id = any(${this.sql.array(ids, 'int8')})
      `;
      return deletions;
    });
  }

  async completeStorageDeletion(input: { id: number; now: Date }): Promise<void> {
    await this.sql`
      update public.storage_deletion_queue
      set status = 'completed', completed_at = ${input.now}, locked_by = null,
          lock_expires_at = null, last_error = null, updated_at = ${input.now}
      where id = ${input.id} and status = 'processing'
    `;
  }

  async failStorageDeletion(input: {
    id: number;
    now: Date;
    error: string;
    retryAfter: Date;
  }): Promise<void> {
    await this.sql`
      update public.storage_deletion_queue
      set status = 'failed', locked_by = null, lock_expires_at = null,
          last_error = ${input.error.slice(0, 1000)}, available_at = ${input.retryAfter},
          updated_at = ${input.now}
      where id = ${input.id} and status = 'processing'
    `;
  }

  async purgeExpiredRows(input: {
    now: Date;
    contentEventsBefore: Date;
    auditLogsBefore: Date;
    completedDeletionsBefore: Date;
    expiredAssessmentsBefore: Date;
  }): Promise<Record<string, number>> {
    return this.sql.begin(async (tx) => {
      const sessions = await tx`
        delete from public.auth_sessions
        where expires_at < ${input.now}
           or revoked_at < ${new Date(input.now.getTime() - 7 * 86_400_000)}
      `;
      const rateLimits = await tx`
        delete from public.api_rate_limits where expires_at < ${input.now}
      `;
      const contentEvents = await tx`
        delete from public.content_events where changed_at < ${input.contentEventsBefore}
      `;
      const auditLogs = await tx`
        delete from public.admin_audit_logs where created_at < ${input.auditLogsBefore}
      `;
      const deletionQueue = await tx`
        delete from public.storage_deletion_queue
        where status = 'completed' and completed_at < ${input.completedDeletionsBefore}
      `;
      const lessonAudioUploads = await tx`
        delete from public.lesson_audio_uploads
        where status in ('finalized', 'expired')
          and updated_at < ${input.completedDeletionsBefore}
      `;
      const audioAssets = await tx`
        delete from public.audio_assets where deleted_at < ${input.completedDeletionsBefore}
      `;
      const profileAvatarUploads = await tx`
        delete from public.profile_avatar_uploads
        where status in ('finalized', 'expired')
          and updated_at < ${input.completedDeletionsBefore}
      `;
      const expiredAssessments = await tx`
        delete from public.assessment_sessions
        where status = 'expired' and updated_at < ${input.expiredAssessmentsBefore}
      `;

      return {
        sessions: sessions.count,
        rateLimits: rateLimits.count,
        contentEvents: contentEvents.count,
        auditLogs: auditLogs.count,
        deletionQueue: deletionQueue.count,
        lessonAudioUploads: lessonAudioUploads.count,
        audioAssets: audioAssets.count,
        profileAvatarUploads: profileAvatarUploads.count,
        expiredAssessments: expiredAssessments.count,
      };
    });
  }
}
