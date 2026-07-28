import { Hono } from 'hono';
import { z } from 'zod';
import type { AuthService } from '../../application/auth-service.js';
import type { ContentService } from '../../application/content-service.js';
import { requireAuth } from '../middleware/auth.js';
import { ok } from '../respond.js';
import type { ApiEnv } from '../types.js';
import { parseQuery, parseValue } from '../validation.js';

const uuid = z.uuid();

const syncQuery = z.object({
  after: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(250),
});

export function createContentRoutes(auth: AuthService, content: ContentService): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();

  routes.get('/snapshot', async (c) => {
    const snapshot = await content.getSnapshot();
    const etag = `"content-${snapshot.revision}"`;
    if (c.req.header('if-none-match') === etag) {
      return c.body(null, 304, { ETag: etag });
    }
    c.header('ETag', etag);
    c.header('Cache-Control', 'private, max-age=0, must-revalidate');
    return ok(c, snapshot);
  });

  routes.use('/audio/*', requireAuth(auth));

  routes.get('/audio/:assetId/download-ticket', async (c) => {
    const assetId = parseValue(c.req.param('assetId'), uuid, 'Audio asset ID');
    c.header('Cache-Control', 'private, no-store');
    return ok(c, await content.createAudioDownloadTicket(assetId));
  });

  routes.get('/changes', async (c) => {
    const query = parseQuery(c.req.query(), syncQuery);
    return ok(c, await content.getChanges(query.after, query.limit));
  });

  return routes;
}
