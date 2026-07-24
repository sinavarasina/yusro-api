import { conflict, notFound } from '../../domain/errors.js';
import type {
  AudioAssetRepository,
  LessonAudioUploadReservation,
} from '../../domain/ports.js';
import type { AudioAsset, LessonItem } from '../../domain/models.js';
import type { Database } from './client.js';
import { type DatabaseInteger, toSafeInteger } from './database-values.js';
import {
  mapAudioAsset,
  mapLessonItem,
  type AudioAssetRow,
  type LessonItemJoinedRow,
} from './row-mappers.js';

const ITEM_SELECT = `
  i.id, i.lesson_code, i.exercise_code, i.item_type, i.transcription,
  i.latin, i.marker_pattern, i.sort_order, i.is_published, i.deleted_at,
  i.created_at, i.updated_at,
  a.id as audio_id, a.bucket as audio_bucket, a.object_key as audio_object_key,
  a.mime_type as audio_mime_type, a.size_bytes as audio_size_bytes,
  a.etag as audio_etag, a.is_public as audio_is_public,
  a.created_by as audio_created_by, a.deleted_at as audio_deleted_at,
  a.created_at as audio_created_at
`;

type ReservationRow = Omit<LessonAudioUploadReservation, 'expectedSizeBytes'> & {
  expectedSizeBytes: DatabaseInteger;
};

const mapReservation = (row: ReservationRow): LessonAudioUploadReservation => ({
  ...row,
  expectedSizeBytes: toSafeInteger(
    row.expectedSizeBytes,
    'lesson_audio_uploads.expected_size_bytes',
  ),
});

export class PostgresAudioAssetRepository implements AudioAssetRepository {
  constructor(private readonly sql: Database) {}

  async reserveLessonUpload(input: {
    id: string;
    lessonItemId: string;
    createdBy: string;
    bucket: string;
    objectKey: string;
    mimeType: string;
    expectedSizeBytes: number;
    expiresAt: Date;
    now: Date;
  }): Promise<void> {
    await this.sql`
      insert into public.lesson_audio_uploads (
        id, lesson_item_id, created_by, bucket, object_key, mime_type,
        expected_size_bytes, status, expires_at, created_at, updated_at
      ) values (
        ${input.id}::uuid, ${input.lessonItemId}::uuid, ${input.createdBy}::uuid,
        ${input.bucket}, ${input.objectKey}, ${input.mimeType},
        ${input.expectedSizeBytes}, 'reserved', ${input.expiresAt}, ${input.now}, ${input.now}
      )
    `;
  }

  async getLessonUploadReservation(input: {
    id: string;
    lessonItemId: string;
    createdBy: string;
  }): Promise<LessonAudioUploadReservation | null> {
    const rows = await this.sql<ReservationRow[]>`
      select id, lesson_item_id, created_by, bucket, object_key, mime_type,
             expected_size_bytes, status, expires_at
      from public.lesson_audio_uploads
      where id = ${input.id}::uuid
        and lesson_item_id = ${input.lessonItemId}::uuid
        and created_by = ${input.createdBy}::uuid
      limit 1
    `;
    return rows[0] ? mapReservation(rows[0]) : null;
  }

  async finalizeLessonUpload(input: {
    reservationId: string;
    lessonItemId: string;
    createdBy: string;
    sizeBytes: number;
    etag: string | null;
    now: Date;
  }): Promise<LessonItem> {
    return this.sql.begin(async (tx) => {
      const reservations = await tx<ReservationRow[]>`
        select id, lesson_item_id, created_by, bucket, object_key, mime_type,
               expected_size_bytes, status, expires_at
        from public.lesson_audio_uploads
        where id = ${input.reservationId}::uuid
          and lesson_item_id = ${input.lessonItemId}::uuid
          and created_by = ${input.createdBy}::uuid
        for update
      `;
      const reservation = reservations[0] ? mapReservation(reservations[0]) : null;
      if (!reservation) throw notFound('Lesson audio upload reservation was not found.');

      if (reservation.status === 'finalized') {
        const finalizedItem = await readLessonItem(tx, input.lessonItemId);
        if (finalizedItem.audioAsset?.id !== reservation.id) {
          throw conflict('Lesson audio reservation is finalized but no longer attached.');
        }
        return finalizedItem;
      }
      if (reservation.status !== 'reserved' || reservation.expiresAt <= input.now) {
        throw conflict('Lesson audio upload reservation has expired.');
      }

      const items = await tx<{ audioAssetId: string | null }[]>`
        select audio_asset_id
        from public.lesson_items
        where id = ${input.lessonItemId}::uuid and deleted_at is null
        for update
      `;
      const item = items[0];
      if (!item) throw notFound('Lesson item was not found.');

      await tx`
        delete from public.storage_deletion_queue
        where bucket = ${reservation.bucket} and object_key = ${reservation.objectKey}
      `;
      await tx`
        insert into public.audio_assets (
          id, bucket, object_key, mime_type, size_bytes, etag, is_public, created_by
        ) values (
          ${reservation.id}::uuid, ${reservation.bucket}, ${reservation.objectKey},
          ${reservation.mimeType}, ${input.sizeBytes}, ${input.etag}, true,
          ${input.createdBy}::uuid
        )
        on conflict (bucket, object_key) do update set
          mime_type = excluded.mime_type,
          size_bytes = excluded.size_bytes,
          etag = excluded.etag,
          is_public = true,
          created_by = excluded.created_by,
          deleted_at = null
      `;
      await tx`
        update public.lesson_items
        set audio_asset_id = ${reservation.id}::uuid, updated_at = ${input.now}
        where id = ${input.lessonItemId}::uuid
      `;
      await tx`
        update public.lesson_audio_uploads
        set status = 'finalized', finalized_at = ${input.now}, updated_at = ${input.now}
        where id = ${reservation.id}::uuid
      `;

      if (item.audioAssetId && item.audioAssetId !== reservation.id) {
        await markAssetForDeletion(
          tx,
          item.audioAssetId,
          'lesson_audio_replaced',
          input.now,
        );
      }

      return readLessonItem(tx, input.lessonItemId);
    });
  }

  async getById(id: string): Promise<AudioAsset | null> {
    const rows = await this.sql<AudioAssetRow[]>`
      select id, bucket, object_key, mime_type, size_bytes, etag, is_public,
             created_by, deleted_at, created_at
      from public.audio_assets where id = ${id}::uuid limit 1
    `;
    return mapAudioAsset(rows[0] ?? null);
  }

  async softDelete(id: string): Promise<void> {
    await this.sql.begin(async (tx) => {
      const deleted = await markAssetForDeletion(
        tx,
        id,
        'lesson_audio_removed',
        new Date(),
      );
      if (!deleted) throw notFound('Audio asset was not found.');
    });
  }
}

async function readLessonItem(tx: Database, itemId: string): Promise<LessonItem> {
  const rows = await tx<LessonItemJoinedRow[]>`
    select ${tx.unsafe(ITEM_SELECT)}
    from public.lesson_items i
    left join public.audio_assets a on a.id = i.audio_asset_id
    where i.id = ${itemId}::uuid and i.deleted_at is null
    limit 1
  `;
  const row = rows[0];
  if (!row) throw notFound('Lesson item was not found.');
  return mapLessonItem(row);
}

async function markAssetForDeletion(
  tx: Database,
  id: string,
  reason: string,
  now: Date,
): Promise<boolean> {
  const rows = await tx<{ bucket: string; objectKey: string }[]>`
    update public.audio_assets
    set deleted_at = ${now}
    where id = ${id}::uuid and deleted_at is null
    returning bucket, object_key
  `;
  const asset = rows[0];
  if (!asset) return false;

  await tx`
    insert into public.storage_deletion_queue (
      bucket, object_key, reason, status, available_at, created_at, updated_at
    ) values (
      ${asset.bucket}, ${asset.objectKey}, ${reason}, 'pending', ${now}, ${now}, ${now}
    )
    on conflict (bucket, object_key) do update
    set status = case
          when public.storage_deletion_queue.status = 'processing'
          then 'processing'::public.deletion_status
          else 'pending'::public.deletion_status
        end,
        reason = excluded.reason,
        available_at = least(public.storage_deletion_queue.available_at, excluded.available_at),
        locked_by = case
          when public.storage_deletion_queue.status = 'processing'
          then public.storage_deletion_queue.locked_by
          else null
        end,
        lock_expires_at = case
          when public.storage_deletion_queue.status = 'processing'
          then public.storage_deletion_queue.lock_expires_at
          else null
        end,
        completed_at = null,
        updated_at = excluded.updated_at
  `;
  return true;
}
