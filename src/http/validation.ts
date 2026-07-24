import type { Context } from 'hono';
import type { z } from 'zod';
import { badRequest } from '../domain/errors.js';

export async function parseJson<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> {
  let value: unknown;
  try {
    value = await c.req.json();
  } catch {
    throw badRequest('Request body must contain valid JSON.');
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw badRequest('Request validation failed.', {
      issues: parsed.error.issues.map((issue: { path: PropertyKey[]; message: string }) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }
  return parsed.data;
}

export function parseQuery<T extends z.ZodType>(value: unknown, schema: T): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw badRequest('Query validation failed.', {
      issues: parsed.error.issues.map((issue: { path: PropertyKey[]; message: string }) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }
  return parsed.data;
}

export function parseValue<T extends z.ZodType>(
  value: unknown,
  schema: T,
  label = 'Path parameter',
): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw badRequest(`${label} validation failed.`, {
      issues: parsed.error.issues.map((issue: { path: PropertyKey[]; message: string }) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }
  return parsed.data;
}
