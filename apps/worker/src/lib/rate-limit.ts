import { rateLimitBuckets } from '@dj/db';
import { sql } from 'drizzle-orm';
import type { Context } from 'hono';
import type { AppEnv } from '../env';
import { ApiError } from './errors';

/** Fixed-window rate limit for public endpoints (per IP + scope), stored in the database. */
export async function rateLimit(c: Context<AppEnv>, scope: string, maxHits: number, windowSeconds: number) {
  const ip = c.get('ip') ?? 'unknown';
  const now = Date.now();
  const windowStart = new Date(now - (now % (windowSeconds * 1000)));
  const [row] = await c
    .get('db')
    .insert(rateLimitBuckets)
    .values({ bucketKey: `${scope}:${ip}`, windowStart, count: 1 })
    .onConflictDoUpdate({ target: [rateLimitBuckets.bucketKey, rateLimitBuckets.windowStart], set: { count: sql`${rateLimitBuckets.count} + 1` } })
    .returning({ count: rateLimitBuckets.count });
  if (row!.count > maxHits) throw new ApiError(429, 'RATE_LIMITED');
}
