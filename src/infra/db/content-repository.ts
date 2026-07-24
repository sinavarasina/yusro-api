import { randomUUID } from 'node:crypto';
import { notFound } from '../../domain/errors.js';
import type {
  ContentRepository,
  LessonItemPatch,
  LessonItemWrite,
  LessonPatch,
  LessonWrite,
} from '../../domain/ports.js';
import type { Actor, ContentEvent, Lesson, LessonItem } from '../../domain/models.js';
import type { Database } from './client.js';
import {
  mapContentEvent,
  mapLesson,
  mapLessonItem,
  type ContentEventRow,
  type LessonItemJoinedRow,
  type LessonRow,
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

export class PostgresContentRepository implements ContentRepository {
  constructor(private readonly sql: Database) {}

  async getLatestRevision(): Promise<number> {
    const rows = await this.sql<{ revision: string | number }[]>`
      select coalesce(max(revision), 0) as revision from public.content_events
    `;
    return Number(rows[0]?.revision ?? 0);
  }

  async getSnapshot(): Promise<{ lessons: Lesson[]; items: LessonItem[]; revision: number }> {
    const [lessons, items, revision] = await Promise.all([
      this.sql<LessonRow[]>`
        select code, step, material_number, title, subtitle, description,
               previous_lesson_code, sort_order, is_published, deleted_at,
               created_at, updated_at
        from public.lessons
        where is_published = true and deleted_at is null
        order by sort_order, code
      `,
      this.sql<LessonItemJoinedRow[]>`
        select ${this.sql.unsafe(ITEM_SELECT)}
        from public.lesson_items i
        left join public.audio_assets a on a.id = i.audio_asset_id
        join public.lessons l on l.code = i.lesson_code
        where i.is_published = true
          and i.deleted_at is null
          and l.is_published = true
          and l.deleted_at is null
        order by l.sort_order, i.sort_order, i.exercise_code
      `,
      this.getLatestRevision(),
    ]);
    return {
      lessons: lessons.map(mapLesson),
      items: items.map(mapLessonItem),
      revision,
    };
  }

  async getChanges(
    afterRevision: number,
    limit: number,
  ): Promise<{
    events: ContentEvent[];
    latestRevision: number;
    nextRevision: number;
    hasMore: boolean;
    resetRequired: boolean;
  }> {
    const bounds = await this.sql<
      { oldestRevision: string | number; latestRevision: string | number }[]
    >`
      select coalesce(min(revision), 0) as oldest_revision,
             coalesce(max(revision), 0) as latest_revision
      from public.content_events
    `;
    const oldestRevision = Number(bounds[0]?.oldestRevision ?? 0);
    const latestRevision = Number(bounds[0]?.latestRevision ?? 0);
    if (afterRevision > 0 && oldestRevision > 0 && afterRevision < oldestRevision - 1) {
      return {
        events: [],
        latestRevision,
        nextRevision: afterRevision,
        hasMore: false,
        resetRequired: true,
      };
    }

    const rows = await this.sql<ContentEventRow[]>`
      select revision, entity_type, entity_id, operation, payload, changed_at
      from public.content_events
      where revision > ${afterRevision}
      order by revision
      limit ${limit + 1}
    `;
    const hasMore = rows.length > limit;
    const selected = hasMore ? rows.slice(0, limit) : rows;
    const events = selected.map(mapContentEvent);
    return {
      events,
      latestRevision,
      nextRevision: events.at(-1)?.revision ?? afterRevision,
      hasMore,
      resetRequired: false,
    };
  }

  async listLessons(includeDeleted: boolean): Promise<Lesson[]> {
    const rows = await this.sql<LessonRow[]>`
      select code, step, material_number, title, subtitle, description,
             previous_lesson_code, sort_order, is_published, deleted_at,
             created_at, updated_at
      from public.lessons
      where ${includeDeleted} or deleted_at is null
      order by sort_order, code
    `;
    return rows.map(mapLesson);
  }

  async getLesson(code: string): Promise<Lesson | null> {
    const rows = await this.sql<LessonRow[]>`
      select code, step, material_number, title, subtitle, description,
             previous_lesson_code, sort_order, is_published, deleted_at,
             created_at, updated_at
      from public.lessons where code = ${code} limit 1
    `;
    return rows[0] ? mapLesson(rows[0]) : null;
  }

  async upsertLesson(input: LessonWrite): Promise<Lesson> {
    const rows = await this.sql<LessonRow[]>`
      insert into public.lessons (
        code, step, material_number, title, subtitle, description,
        previous_lesson_code, sort_order, is_published, deleted_at
      ) values (
        ${input.code}, ${input.step}, ${input.materialNumber}, ${input.title},
        ${input.subtitle}, ${input.description}, ${input.previousLessonCode},
        ${input.sortOrder}, ${input.isPublished}, null
      )
      on conflict (code) do update set
        step = excluded.step,
        material_number = excluded.material_number,
        title = excluded.title,
        subtitle = excluded.subtitle,
        description = excluded.description,
        previous_lesson_code = excluded.previous_lesson_code,
        sort_order = excluded.sort_order,
        is_published = excluded.is_published,
        deleted_at = null,
        updated_at = now()
      returning code, step, material_number, title, subtitle, description,
                previous_lesson_code, sort_order, is_published, deleted_at,
                created_at, updated_at
    `;
    const row = rows[0];
    if (!row) throw notFound('Lesson could not be saved.');
    return mapLesson(row);
  }

  async patchLesson(code: string, input: LessonPatch): Promise<Lesson> {
    const existing = await this.getLesson(code);
    if (!existing) throw notFound('Lesson was not found.');
    return this.upsertLesson({
      code,
      step: input.step ?? existing.step,
      materialNumber: input.materialNumber ?? existing.materialNumber,
      title: input.title ?? existing.title,
      subtitle: input.subtitle === undefined ? existing.subtitle : input.subtitle,
      description: input.description === undefined ? existing.description : input.description,
      previousLessonCode:
        input.previousLessonCode === undefined
          ? existing.previousLessonCode
          : input.previousLessonCode,
      sortOrder: input.sortOrder ?? existing.sortOrder,
      isPublished: input.isPublished ?? existing.isPublished,
    });
  }

  async softDeleteLesson(code: string, actor: Actor): Promise<void> {
    await this.sql.begin(async (tx) => {
      const rows = await tx<{ code: string }[]>`
        update public.lessons set deleted_at = now(), is_published = false, updated_at = now()
        where code = ${code} and deleted_at is null returning code
      `;
      if (!rows[0]) throw notFound('Lesson was not found.');
      await tx`
        insert into public.admin_audit_logs (actor_user_id, action, entity_type, entity_id)
        values (${actor.userId}::uuid, 'lesson.delete', 'lesson', ${code})
      `;
    });
  }

  async listLessonItems(lessonCode: string, includeDeleted: boolean): Promise<LessonItem[]> {
    const rows = await this.sql<LessonItemJoinedRow[]>`
      select ${this.sql.unsafe(ITEM_SELECT)}
      from public.lesson_items i
      left join public.audio_assets a on a.id = i.audio_asset_id
      where i.lesson_code = ${lessonCode}
        and (${includeDeleted} or i.deleted_at is null)
      order by i.sort_order, i.exercise_code
    `;
    return rows.map(mapLessonItem);
  }

  async getLessonItem(id: string): Promise<LessonItem | null> {
    const rows = await this.sql<LessonItemJoinedRow[]>`
      select ${this.sql.unsafe(ITEM_SELECT)}
      from public.lesson_items i
      left join public.audio_assets a on a.id = i.audio_asset_id
      where i.id = ${id}::uuid
      limit 1
    `;
    return rows[0] ? mapLessonItem(rows[0]) : null;
  }

  async upsertLessonItem(input: LessonItemWrite): Promise<LessonItem> {
    const id = input.id ?? randomUUID();
    const rows = await this.sql<{ id: string }[]>`
      insert into public.lesson_items (
        id, lesson_code, exercise_code, item_type, transcription, latin,
        marker_pattern, sort_order, is_published, audio_asset_id, deleted_at
      ) values (
        ${id}::uuid, ${input.lessonCode}, ${input.exerciseCode},
        ${input.itemType}::public.lesson_item_type, ${input.transcription},
        ${input.latin}, ${input.markerPattern}, ${input.sortOrder},
        ${input.isPublished}, ${input.audioAssetId ?? null}::uuid, null
      )
      on conflict (lesson_code, exercise_code) do update set
        item_type = excluded.item_type,
        transcription = excluded.transcription,
        latin = excluded.latin,
        marker_pattern = excluded.marker_pattern,
        sort_order = excluded.sort_order,
        is_published = excluded.is_published,
        audio_asset_id = case
          when ${input.audioAssetId !== undefined} then excluded.audio_asset_id
          else public.lesson_items.audio_asset_id
        end,
        deleted_at = null,
        updated_at = now()
      returning id
    `;
    const savedId = rows[0]?.id;
    if (!savedId) throw notFound('Lesson item could not be saved.');
    const saved = await this.getLessonItem(savedId);
    if (!saved) throw notFound('Saved lesson item could not be read.');
    return saved;
  }

  async patchLessonItem(id: string, input: LessonItemPatch): Promise<LessonItem> {
    const existing = await this.getLessonItem(id);
    if (!existing) throw notFound('Lesson item was not found.');
    return this.upsertLessonItem({
      id,
      lessonCode: existing.lessonCode,
      exerciseCode: input.exerciseCode ?? existing.exerciseCode,
      itemType: input.itemType ?? existing.itemType,
      transcription: input.transcription ?? existing.transcription,
      latin: input.latin === undefined ? existing.latin : input.latin,
      markerPattern:
        input.markerPattern === undefined ? existing.markerPattern : input.markerPattern,
      sortOrder: input.sortOrder ?? existing.sortOrder,
      isPublished: input.isPublished ?? existing.isPublished,
      audioAssetId:
        input.audioAssetId === undefined ? (existing.audioAsset?.id ?? null) : input.audioAssetId,
    });
  }

  async softDeleteLessonItem(id: string, actor: Actor): Promise<void> {
    await this.sql.begin(async (tx) => {
      const rows = await tx<{ id: string }[]>`
        update public.lesson_items
        set deleted_at = now(), is_published = false, updated_at = now()
        where id = ${id}::uuid and deleted_at is null
        returning id
      `;
      if (!rows[0]) throw notFound('Lesson item was not found.');
      await tx`
        insert into public.admin_audit_logs (actor_user_id, action, entity_type, entity_id)
        values (${actor.userId}::uuid, 'lesson_item.delete', 'lesson_item', ${id})
      `;
    });
  }

  async attachAudioAsset(itemId: string, assetId: string | null): Promise<LessonItem> {
    const rows = await this.sql<{ id: string }[]>`
      update public.lesson_items
      set audio_asset_id = ${assetId}::uuid, updated_at = now()
      where id = ${itemId}::uuid and deleted_at is null
      returning id
    `;
    if (!rows[0]) throw notFound('Lesson item was not found.');
    const item = await this.getLessonItem(itemId);
    if (!item) throw notFound('Updated lesson item could not be read.');
    return item;
  }
}
