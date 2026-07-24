import { Hono } from 'hono';
import { z } from 'zod';
import type { AuthService } from '../../application/auth-service.js';
import type { ProfileService } from '../../application/profile-service.js';
import type { SecurityService } from '../../application/security-service.js';
import { requireAuth } from '../middleware/auth.js';
import { ok } from '../respond.js';
import type { ApiEnv } from '../types.js';
import { parseJson } from '../validation.js';

const email = z
  .string()
  .trim()
  .email()
  .max(254)
  .transform((value: string) => value.toLowerCase());
const password = z.string().min(8).max(128);

const registerSchema = z.object({
  email,
  password,
  displayName: z.string().trim().min(2).max(80),
});

const loginSchema = z.object({ email, password });
const refreshSchema = z.object({ refreshToken: z.string().min(16).max(4096) });

export function createAuthRoutes(
  auth: AuthService,
  profiles: ProfileService,
  security: SecurityService,
): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();

  routes.post('/register', async (c) => {
    const input = await parseJson(c, registerSchema);
    await security.enforceRateLimit({
      scope: 'auth-register',
      subject: `${clientIp(c)}:${input.email}`,
      limit: 5,
      windowSeconds: 3_600,
    });
    const result = await auth.register(input);
    return ok(c, { ...result, profile: profiles.toResponse(result.profile) }, 201);
  });

  routes.post('/login', async (c) => {
    const input = await parseJson(c, loginSchema);
    await security.enforceRateLimit({
      scope: 'auth-login',
      subject: `${clientIp(c)}:${input.email}`,
      limit: 10,
      windowSeconds: 900,
    });
    const result = await auth.login(input.email, input.password);
    return ok(c, { ...result, profile: profiles.toResponse(result.profile) });
  });

  routes.post('/refresh', async (c) => {
    const input = await parseJson(c, refreshSchema);
    await security.enforceRateLimit({
      scope: 'auth-refresh',
      subject: clientIp(c),
      limit: 60,
      windowSeconds: 3_600,
    });
    const result = await auth.refresh(input.refreshToken);
    return ok(c, { ...result, profile: profiles.toResponse(result.profile) });
  });

  routes.use('/logout', requireAuth(auth));
  routes.post('/logout', async (c) => {
    await auth.logout(c.get('accessToken'));
    return ok(c, { loggedOut: true });
  });

  return routes;
}

function clientIp(c: { req: { header(name: string): string | undefined } }): string {
  const realIp = c.req.header('x-real-ip')?.trim();
  const forwarded = c.req
    .header('x-forwarded-for')
    ?.split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .at(-1);
  return realIp || forwarded || 'unknown';
}
