import type { ErrorCode } from '@dj/shared';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { z } from 'zod';

export class ApiError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: ErrorCode,
    readonly details?: unknown,
  ) {
    super(code);
  }
}

export const unauthenticated = () => new ApiError(401, 'UNAUTHENTICATED');
export const forbidden = (code: ErrorCode = 'FORBIDDEN', details?: unknown) => new ApiError(403, code, details);
export const notFound = () => new ApiError(404, 'NOT_FOUND');

/** Validate JSON body with zod; returns only paths + codes (never echoes values). */
export async function parseJson<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new ApiError(400, 'VALIDATION_FAILED', [{ path: '', code: 'invalid_json' }]);
  }
  return parseValue(schema, body);
}

export function parseValue<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const r = schema.safeParse(value);
  if (!r.success) {
    throw new ApiError(
      400,
      r.error.issues.some((i) => i.message === 'WEAK_PASSWORD') ? 'WEAK_PASSWORD' : 'VALIDATION_FAILED',
      r.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })),
    );
  }
  return r.data;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function uuidParam(c: Context, name: string): string {
  const v = c.req.param(name);
  if (!v || !UUID_RE.test(v)) throw notFound();
  return v;
}

/** Remove anything that looks like a credential before logging. */
export function redact(message: string): string {
  return message.replace(/postgres(ql)?:\/\/[^\s'"]+/gi, 'postgresql://[REDACTED]').replace(/npg_[A-Za-z0-9]+/g, '[REDACTED]');
}
