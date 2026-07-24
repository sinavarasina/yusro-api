import type { Context } from 'hono';
import type { ApiEnv } from './types.js';

export function ok<T>(c: Context<ApiEnv>, data: T, status: 200 | 201 = 200) {
  return c.json(
    {
      data,
      meta: { requestId: c.get('requestId') },
    },
    status,
  );
}
