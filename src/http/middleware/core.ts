import { randomUUID } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import { AppError } from '../../domain/errors.js';
import type { ApiEnv } from '../types.js';

export const assignRequestId: MiddlewareHandler<ApiEnv> = async (c, next) => {
  const requestId = c.req.header('x-request-id')?.slice(0, 128) || randomUUID();
  c.set('requestId', requestId);
  c.header('x-request-id', requestId);
  await next();
};

export function enforceBodyLimit(maxBytes: number): MiddlewareHandler<ApiEnv> {
  return async (c, next) => {
    const header = c.req.header('content-length');
    const parsedLength = header === undefined ? null : Number(header);
    const knownLength =
      parsedLength !== null && Number.isSafeInteger(parsedLength) && parsedLength >= 0
        ? parsedLength
        : null;

    if (knownLength !== null && knownLength > maxBytes) {
      throw payloadTooLarge(maxBytes);
    }

    if (hasRequestBody(c.req.method) && knownLength === null) {
      await assertStreamWithinLimit(c.req.raw.clone(), maxBytes);
    }
    await next();
  };
}

async function assertStreamWithinLimit(request: Request, maxBytes: number): Promise<void> {
  const reader = request.body?.getReader();
  if (!reader) return;

  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      total += value.byteLength;
      if (total > maxBytes) throw payloadTooLarge(maxBytes);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

function hasRequestBody(method: string): boolean {
  return !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
}

function payloadTooLarge(maxBytes: number): AppError {
  return new AppError({
    code: 'PAYLOAD_TOO_LARGE',
    message: 'Request body exceeds the configured limit.',
    status: 413,
    details: { maxBytes },
  });
}
