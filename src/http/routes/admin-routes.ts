import { Hono } from 'hono';
import { z } from 'zod';
import type { AssessmentService } from '../../application/assessment-service.js';
import type { AuthService } from '../../application/auth-service.js';
import type { ContentService } from '../../application/content-service.js';
import type { ProfileService } from '../../application/profile-service.js';
import { badRequest } from '../../domain/errors.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { ok } from '../respond.js';
import type { ApiEnv } from '../types.js';
import { parseJson, parseQuery, parseValue } from '../validation.js';

const uuid = z.uuid();
const email = z.string().trim().email().max(254).transform((value: string) => value.toLowerCase());
const password = z.string().min(8).max(128);

const userListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(50),
});

const createUserSchema = z.object({
  email,
  password,
  displayName: z.string().trim().min(2).max(80),
  role: z.enum(['user', 'admin']).default('user'),
});

const updateUserSchema = z
  .object({
    email: email.optional(),
    password: password.optional(),
    displayName: z.string().trim().min(2).max(80).nullable().optional(),
    phone: z.string().trim().min(6).max(32).nullable().optional(),
    school: z.string().trim().min(2).max(160).nullable().optional(),
    role: z.enum(['user', 'admin']).optional(),
    disabled: z.boolean().optional(),
  })
  .refine(
    (value: Record<string, unknown>) => Object.keys(value).length > 0,
    'At least one field must be supplied.',
  );

const lessonSchema = z.object({
  code: z.string().regex(/^l\d{3}m\d{3}$/),
  step: z.number().int().min(1).max(999),
  materialNumber: z.number().int().min(1).max(999),
  title: z.string().trim().min(1).max(160),
  subtitle: z.string().trim().max(160).nullable(),
  description: z.string().trim().max(2000).nullable(),
  previousLessonCode: z.string().regex(/^l\d{3}m\d{3}$/).nullable(),
  sortOrder: z.number().int().min(1),
  isPublished: z.boolean(),
});

const lessonPatchSchema = lessonSchema.omit({ code: true }).partial();

const itemSchema = z.object({
  id: z.uuid().optional(),
  lessonCode: z.string().regex(/^l\d{3}m\d{3}$/),
  exerciseCode: z.string().regex(/^[cl]\d{3}$/),
  itemType: z.enum(['example', 'practice']),
  transcription: z.string().trim().min(1).max(2000),
  latin: z.string().trim().max(2000).nullable(),
  markerPattern: z.string().trim().max(2000).nullable(),
  sortOrder: z.number().int().min(1),
  isPublished: z.boolean(),
});

const itemPatchSchema = itemSchema
  .omit({ id: true, lessonCode: true })
  .partial()
  .refine(
    (value: Record<string, unknown>) => Object.keys(value).length > 0,
    'At least one field must be supplied.',
  );

const includeDeletedQuery = z.object({
  includeDeleted: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value: 'true' | 'false') => value === 'true'),
});

const audioUploadSchema = z.object({
  lessonItemId: z.uuid(),
  mimeType: z.enum(['audio/mpeg', 'audio/mp3']),
  sizeBytes: z.number().int().positive(),
});

const audioFinalizeSchema = z.object({
  lessonItemId: z.uuid(),
  uploadId: z.uuid(),
  objectKey: z.string().min(10).max(1024),
});

const modelSha256 = z.string().regex(/^[a-fA-F0-9]{64}$/);
const modelVersionSchema = z.object({
  version: z.string().trim().min(1).max(120),
  sha256: modelSha256,
  platform: z.enum(['android', 'ios']),
  minimumAppVersion: z.string().trim().min(1).max(64).nullable().default(null),
  isActive: z.boolean().default(true),
  releasedAt: z.string().datetime({ offset: true }).transform((value: string) => new Date(value)),
});

const modelVersionPatchSchema = z
  .object({
    sha256: modelSha256.optional(),
    minimumAppVersion: z.string().trim().min(1).max(64).nullable().optional(),
    isActive: z.boolean().optional(),
    releasedAt: z
      .string()
      .datetime({ offset: true })
      .transform((value: string) => new Date(value))
      .optional(),
  })
  .refine(
    (value: Record<string, unknown>) => Object.keys(value).length > 0,
    'At least one field must be supplied.',
  );

const modelListQuery = z.object({
  includeInactive: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value: 'true' | 'false') => value === 'true'),
});

export function createAdminRoutes(
  auth: AuthService,
  profiles: ProfileService,
  content: ContentService,
  assessments: AssessmentService,
): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();
  routes.use('*', requireAuth(auth), requireAdmin);

  routes.get('/users', async (c) => {
    const query = parseQuery(c.req.query(), userListQuery);
    const result = await auth.adminListUsers(query.page, query.perPage);
    return ok(c, { ...result, users: result.users.map((user) => profiles.toResponse(user)) });
  });

  routes.post('/users', async (c) => {
    const input = await parseJson(c, createUserSchema);
    return ok(c, profiles.toResponse(await auth.adminCreateUser(input)), 201);
  });

  routes.patch('/users/:userId', async (c) => {
    const input = await parseJson(c, updateUserSchema);
    const userId = parseValue(c.req.param('userId'), uuid, 'User ID');
    return ok(
      c,
      profiles.toResponse(await auth.adminUpdateUser(c.get('actor'), userId, input)),
    );
  });

  routes.delete('/users/:userId', async (c) => {
    const userId = parseValue(c.req.param('userId'), uuid, 'User ID');
    await auth.adminDeleteUser(c.get('actor'), userId);
    return ok(c, { deleted: true });
  });

  routes.get('/lessons', async (c) => {
    const query = parseQuery(c.req.query(), includeDeletedQuery);
    return ok(c, await content.listLessons(query.includeDeleted));
  });

  routes.put('/lessons/:code', async (c) => {
    const input = await parseJson(c, lessonSchema);
    if (input.code !== c.req.param('code')) {
      throw badRequest('Route code and body code must match.');
    }
    return ok(c, await content.upsertLesson(input));
  });

  routes.patch('/lessons/:code', async (c) => {
    const input = await parseJson(c, lessonPatchSchema);
    return ok(c, await content.patchLesson(c.req.param('code'), input));
  });

  routes.delete('/lessons/:code', async (c) => {
    await content.deleteLesson(c.req.param('code'), c.get('actor'));
    return ok(c, { deleted: true });
  });

  routes.get('/lessons/:code/items', async (c) => {
    const query = parseQuery(c.req.query(), includeDeletedQuery);
    return ok(
      c,
      await content.listLessonItems(c.req.param('code'), query.includeDeleted),
    );
  });

  routes.put('/lesson-items/:id', async (c) => {
    const input = await parseJson(c, itemSchema);
    const id = parseValue(c.req.param('id'), uuid, 'Lesson item ID');
    return ok(c, await content.upsertLessonItem({ ...input, id }));
  });

  routes.patch('/lesson-items/:id', async (c) => {
    const input = await parseJson(c, itemPatchSchema);
    const id = parseValue(c.req.param('id'), uuid, 'Lesson item ID');
    return ok(c, await content.patchLessonItem(id, input));
  });

  routes.delete('/lesson-items/:id', async (c) => {
    const id = parseValue(c.req.param('id'), uuid, 'Lesson item ID');
    await content.deleteLessonItem(id, c.get('actor'));
    return ok(c, { deleted: true });
  });

  routes.post('/audio/upload-url', async (c) => {
    const input = await parseJson(c, audioUploadSchema);
    return ok(
      c,
      await content.createLessonAudioUpload({ actor: c.get('actor'), ...input }),
      201,
    );
  });

  routes.post('/audio/finalize', async (c) => {
    const input = await parseJson(c, audioFinalizeSchema);
    return ok(
      c,
      await content.finalizeLessonAudio({ actor: c.get('actor'), ...input }),
    );
  });

  routes.delete('/lesson-items/:id/audio', async (c) => {
    const id = parseValue(c.req.param('id'), uuid, 'Lesson item ID');
    return ok(c, await content.removeLessonAudio(id));
  });

  routes.get('/models', async (c) => {
    const query = parseQuery(c.req.query(), modelListQuery);
    return ok(c, await assessments.listModels(query.includeInactive));
  });

  routes.post('/models', async (c) => {
    const input = await parseJson(c, modelVersionSchema);
    return ok(c, await assessments.createModel(input), 201);
  });

  routes.patch('/models/:id', async (c) => {
    const input = await parseJson(c, modelVersionPatchSchema);
    const id = parseValue(c.req.param('id'), uuid, 'Model version ID');
    return ok(c, await assessments.patchModel(id, input));
  });

  return routes;
}
