import { Hono } from 'hono';
import { z } from 'zod';
import type { ContentService } from '../../application/content-service.js';
import { ok } from '../respond.js';
import type { ApiEnv } from '../types.js';
import { parseQuery, parseValue } from '../validation.js';

const uuid = z.uuid();

const syncQuery = z.object({
  after: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(250),
});

export function createContentRoutes(content: ContentService): Hono<ApiEnv> {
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

  routes.get('/audio/:assetId', async (c) => {
    const assetId = parseValue(c.req.param('assetId'), uuid, 'Audio asset ID');
    const target = await content.getAudioRedirect(assetId);
    c.header('Cache-Control', 'public, max-age=300');
    return c.redirect(target, 302);
  });

  routes.get('/changes', async (c) => {
    const query = parseQuery(c.req.query(), syncQuery);
    return ok(c, await content.getChanges(query.after, query.limit));
  });

  return routes;
}
