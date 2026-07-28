import { Hono } from 'hono';
import { z } from 'zod';
import type { AssessmentService } from '../../application/assessment-service.js';
import type { AuthService } from '../../application/auth-service.js';
import type { ProfileService } from '../../application/profile-service.js';
import type { ProgressService } from '../../application/progress-service.js';
import { requireAuth } from '../middleware/auth.js';
import { ok } from '../respond.js';
import type { ApiEnv } from '../types.js';
import { parseJson } from '../validation.js';

const profileUpdateSchema = z
  .object({
    displayName: z.string().trim().min(2).max(80).optional(),
    phone: z.string().trim().min(6).max(32).nullable().optional(),
    school: z.string().trim().min(2).max(160).nullable().optional(),
  })
  .refine(
    (value: Record<string, unknown>) => Object.keys(value).length > 0,
    'At least one profile field must be supplied.',
  );

const avatarUploadSchema = z.object({
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  sizeBytes: z.number().int().positive(),
});

const avatarFinalizeSchema = z.object({
  uploadId: z.uuid(),
  objectKey: z.string().min(10).max(1024),
});

export function createMeRoutes(
  auth: AuthService,
  profiles: ProfileService,
  progress: ProgressService,
  assessments: AssessmentService,
): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();
  routes.use('*', requireAuth(auth));

  routes.get('/', async (c) => ok(c, await profiles.get(c.get('actor'))));

  routes.patch('/', async (c) => {
    const input = await parseJson(c, profileUpdateSchema);
    return ok(c, await profiles.update(c.get('actor'), input));
  });

  routes.post('/avatar/upload-url', async (c) => {
    const input = await parseJson(c, avatarUploadSchema);
    return ok(c, await profiles.createAvatarUpload({ actor: c.get('actor'), ...input }), 201);
  });

  routes.post('/avatar/finalize', async (c) => {
    const input = await parseJson(c, avatarFinalizeSchema);
    return ok(c, await profiles.finalizeAvatarUpload({ actor: c.get('actor'), ...input }));
  });

  routes.delete('/avatar', async (c) => ok(c, await profiles.removeAvatar(c.get('actor'))));

  routes.post('/heartbeat', async (c) => {
    const lastSeenAt = await auth.heartbeat(c.get('actor'));
    return ok(c, { lastSeenAt });
  });

  routes.get('/progress', async (c) => ok(c, await progress.list(c.get('actor'))));

  routes.get('/assessments', async (c) => {
    const raw = Number(c.req.query('limit') ?? '30');
    const limit = Number.isInteger(raw) ? Math.min(Math.max(raw, 1), 100) : 30;
    return ok(c, await assessments.history(c.get('actor'), limit));
  });

  return routes;
}
