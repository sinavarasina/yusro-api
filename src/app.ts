import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { secureHeaders } from 'hono/secure-headers';
import type { AppServices } from './composition.js';
import type { AppConfig } from './config/types.js';
import { AppError } from './domain/errors.js';
import { assignRequestId, enforceBodyLimit } from './http/middleware/core.js';
import { createAdminRoutes } from './http/routes/admin-routes.js';
import { createAssessmentRoutes } from './http/routes/assessment-routes.js';
import { createAuthRoutes } from './http/routes/auth-routes.js';
import { createContentRoutes } from './http/routes/content-routes.js';
import { createMaintenanceRoutes } from './http/routes/maintenance-routes.js';
import { createMeRoutes } from './http/routes/me-routes.js';
import { createProgressRoutes } from './http/routes/progress-routes.js';
import type { ApiEnv } from './http/types.js';

export function createApp(config: AppConfig, services: AppServices): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();

  app.use('*', assignRequestId);
  app.use('*', secureHeaders());
  app.use('*', enforceBodyLimit(config.maxJsonBodyBytes));
  app.use(
    '*',
    cors({
      origin: (origin: string) => {
        if (!origin) return config.appOrigin;
        return config.corsOrigins.includes(origin) ? origin : config.appOrigin;
      },
      allowHeaders: [
        'authorization',
        'content-type',
        'idempotency-key',
        'if-none-match',
        'x-request-id',
      ],
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      exposeHeaders: ['etag', 'x-request-id'],
      maxAge: 600,
      credentials: false,
    }),
  );
  if (config.nodeEnv !== 'test') app.use('*', logger());

  app.get('/', (c) =>
    c.json({
      name: 'YUSRO API',
      version: '0.4.2',
      status: 'ok',
      requestId: c.get('requestId'),
    }),
  );
  app.get('/health', (c) => c.json({ status: 'ok', time: new Date().toISOString() }));

  app.route('/v1/auth', createAuthRoutes(services.auth, services.profiles, services.security));
  app.route(
    '/v1/me',
    createMeRoutes(services.auth, services.profiles, services.progress, services.assessments),
  );
  app.route('/v1/progress', createProgressRoutes(services.auth, services.progress));
  app.route('/v1/content', createContentRoutes(services.auth, services.content));
  app.route('/v1/assessments', createAssessmentRoutes(services.auth, services.assessments));
  app.route(
    '/v1/admin',
    createAdminRoutes(services.auth, services.profiles, services.content, services.assessments),
  );
  app.route(
    '/internal/maintenance',
    createMaintenanceRoutes(services.maintenance, config.cronSecret),
  );

  app.notFound((c) =>
    c.json(
      {
        error: {
          code: 'NOT_FOUND',
          message: 'Route was not found.',
          requestId: c.get('requestId'),
        },
      },
      404,
    ),
  );

  app.onError((error, c) => {
    const appError =
      error instanceof AppError
        ? error
        : new AppError({
            code: 'INTERNAL_ERROR',
            message: 'An unexpected error occurred.',
            status: 500,
            expose: false,
            cause: error,
          });

    if (config.nodeEnv !== 'test') {
      console.error({
        requestId: c.get('requestId'),
        code: appError.code,
        status: appError.status,
        error: appError.cause ?? error,
      });
    }

    const headers = new Headers({ 'content-type': 'application/json; charset=UTF-8' });
    if (appError.code === 'RATE_LIMITED') {
      const retryAfter = appError.details?.retryAfterSeconds;
      if (typeof retryAfter === 'number') headers.set('retry-after', String(retryAfter));
    }

    return new Response(
      JSON.stringify({
        error: {
          code: appError.code,
          message: appError.expose ? appError.message : 'An unexpected error occurred.',
          ...(appError.expose && appError.details ? { details: appError.details } : {}),
          requestId: c.get('requestId'),
        },
      }),
      { status: appError.status, headers },
    );
  });

  return app;
}
