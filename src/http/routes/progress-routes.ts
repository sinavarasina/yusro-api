import { Hono } from 'hono';
import { z } from 'zod';
import type { AuthService } from '../../application/auth-service.js';
import type { ProgressService } from '../../application/progress-service.js';
import { requireAuth } from '../middleware/auth.js';
import { ok } from '../respond.js';
import type { ApiEnv } from '../types.js';
import { parseJson } from '../validation.js';

const schema = z.object({
  status: z.enum(['started', 'completed']),
});

export function createProgressRoutes(
  auth: AuthService,
  progress: ProgressService,
): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();
  routes.use('*', requireAuth(auth));

  routes.put('/:lessonCode', async (c) => {
    const input = await parseJson(c, schema);
    return ok(
      c,
      await progress.upsert(c.get('actor'), c.req.param('lessonCode'), input.status),
    );
  });

  return routes;
}
