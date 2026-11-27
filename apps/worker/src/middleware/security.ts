import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../env';
import { ApiError } from '../lib/errors';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Security headers for every API response. Static asset headers live in apps/web/public/_headers. */
export const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  c.header('Cross-Origin-Resource-Policy', 'same-origin');
  if (new URL(c.req.url).protocol === 'https:') c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
};

/** Request metadata (IP from Cloudflare, truncated UA). */
export const requestMeta: MiddlewareHandler<AppEnv> = async (c, next) => {
  c.set('ip', c.req.header('cf-connecting-ip') ?? null);
  c.set('userAgent', (c.req.header('user-agent') ?? '').slice(0, 300) || null);
  await next();
};

/**
 * CSRF protection for state-changing requests (defence in depth on top of SameSite=Strict cookies):
 *  1. must carry the custom header `X-DJ-Request: 1` (cannot be sent cross-site without a CORS preflight, which we never allow);
 *  2. if an Origin header is present it must match the request host or ALLOWED_ORIGINS;
 *  3. bodies must be JSON.
 */
export const csrfGuard: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (SAFE_METHODS.has(c.req.method)) return next();
  if (c.req.header('x-dj-request') !== '1') throw new ApiError(403, 'CSRF_REJECTED');
  const origin = c.req.header('origin');
  if (origin) {
    const allowed = new Set((c.env?.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean));
    let originHost: string;
    try {
      originHost = new URL(origin).host;
    } catch {
      throw new ApiError(403, 'CSRF_REJECTED');
    }
    if (originHost !== new URL(c.req.url).host && !allowed.has(origin)) throw new ApiError(403, 'CSRF_REJECTED');
  }
  const ct = c.req.header('content-type');
  if (ct !== undefined && !ct.toLowerCase().startsWith('application/json')) throw new ApiError(415, 'VALIDATION_FAILED', [{ path: '', code: 'unsupported_media_type' }]);
  await next();
};
