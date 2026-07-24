import { timingSafeEqual } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import type { AuthService } from '../../application/auth-service.js';
import { forbidden, unauthenticated } from '../../domain/errors.js';
import type { ApiEnv } from '../types.js';

export function requireAuth(auth: AuthService): MiddlewareHandler<ApiEnv> {
  return async (c, next) => {
    const header = c.req.header('authorization');
    if (!header?.startsWith('Bearer ')) throw unauthenticated();
    const accessToken = header.slice('Bearer '.length).trim();
    if (!accessToken) throw unauthenticated();
    const actor = await auth.authenticate(accessToken);
    c.set('accessToken', accessToken);
    c.set('actor', actor);
    await next();
  };
}

export const requireAdmin: MiddlewareHandler<ApiEnv> = async (c, next) => {
  if (c.get('actor').role !== 'admin') {
    throw forbidden('Administrator role is required.');
  }
  await next();
};

export function requireBearerSecret(expectedSecret: string): MiddlewareHandler<ApiEnv> {
  return async (c, next) => {
    const header = c.req.header('authorization') ?? '';
    const actual = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!safeEqual(actual, expectedSecret)) {
      throw unauthenticated('Maintenance authentication failed.');
    }
    await next();
  };
}

function safeEqual(actual: string, expected: string): boolean {
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);
  if (actualBuffer.length !== expectedBuffer.length) return false;
  return timingSafeEqual(actualBuffer, expectedBuffer);
}
