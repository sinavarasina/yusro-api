import { notFound } from '../../domain/errors.js';
import type { ProgressRepository } from '../../domain/ports.js';
import type { LessonProgress } from '../../domain/models.js';
import type { Database } from './client.js';

export class PostgresProgressRepository implements ProgressRepository {
  constructor(private readonly sql: Database) {}

  async listForUser(userId: string): Promise<LessonProgress[]> {
    return this.sql<LessonProgress[]>`
      select user_id, lesson_code, status, started_at, completed_at, updated_at
      from public.user_lesson_progress
      where user_id = ${userId}::uuid
      order by updated_at desc
    `;
  }

  async upsert(input: {
    userId: string;
    lessonCode: string;
    status: 'started' | 'completed';
    now: Date;
  }): Promise<LessonProgress> {
    const lesson = await this.sql<{ code: string }[]>`
      select code from public.lessons
      where code = ${input.lessonCode} and deleted_at is null and is_published = true
    `;
    if (!lesson[0]) throw notFound('Lesson was not found.');

    const rows = await this.sql<LessonProgress[]>`
      insert into public.user_lesson_progress (
        user_id, lesson_code, status, started_at, completed_at, updated_at
      ) values (
        ${input.userId}::uuid,
        ${input.lessonCode},
        ${input.status}::public.lesson_progress_status,
        ${input.now},
        ${input.status === 'completed' ? input.now : null},
        ${input.now}
      )
      on conflict (user_id, lesson_code) do update set
        status = case
          when public.user_lesson_progress.status = 'completed'
            then 'completed'::public.lesson_progress_status
          else excluded.status
        end,
        started_at = coalesce(public.user_lesson_progress.started_at, excluded.started_at),
        completed_at = case
          when public.user_lesson_progress.completed_at is not null
            then public.user_lesson_progress.completed_at
          when excluded.status = 'completed' then excluded.completed_at
          else null
        end,
        updated_at = excluded.updated_at
      returning user_id, lesson_code, status, started_at, completed_at, updated_at
    `;
    const row = rows[0];
    if (!row) throw notFound('Progress could not be saved.');
    return row;
  }
}
