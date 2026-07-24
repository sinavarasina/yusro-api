import { Hono } from 'hono';
import type { MaintenanceService } from '../../application/maintenance-service.js';
import { requireBearerSecret } from '../middleware/auth.js';
import { ok } from '../respond.js';
import type { ApiEnv } from '../types.js';

export function createMaintenanceRoutes(
  maintenance: MaintenanceService,
  cronSecret: string,
): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();
  routes.use('*', requireBearerSecret(cronSecret));
  routes.get('/', async (c) => ok(c, await maintenance.run('vercel-cron')));
  routes.post('/', async (c) => ok(c, await maintenance.run('manual-cron')));
  return routes;
}
