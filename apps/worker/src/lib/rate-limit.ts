import { rateLimitBuckets } from '@dj/db';
import { and, eq, sql } from 'drizzle-orm';
import type { Context } from 'hono';
import type { AppEnv } from '../env';
import { ApiError, notFound } from './errors';

function bucket(c: Context<AppEnv>, scope: string, windowSeconds: number) {
  const ip = c.get('ip') ?? 'unknown';
  const now = Date.now();
  return { bucketKey: `${scope}:${ip}`, windowStart: new Date(now - (now % (windowSeconds * 1000))) };
}

async function hit(c: Context<AppEnv>, scope: string, windowSeconds: number): Promise<number> {
  const [row] = await c
    .get('db')
    .insert(rateLimitBuckets)
    .values({ ...bucket(c, scope, windowSeconds), count: 1 })
    .onConflictDoUpdate({ target: [rateLimitBuckets.bucketKey, rateLimitBuckets.windowStart], set: { count: sql`${rateLimitBuckets.count} + 1` } })
    .returning({ count: rateLimitBuckets.count });
  return row!.count;
}

/** Fixed-window rate limit for public endpoints (per IP + scope), stored in the database. */
export async function rateLimit(c: Context<AppEnv>, scope: string, maxHits: number, windowSeconds: number) {
  if ((await hit(c, scope, windowSeconds)) > maxHits) throw new ApiError(429, 'RATE_LIMITED');
}

/**
 * DJ-AUDIT-0030: failed lookups of public links (quotation and feedback tokens, any method) share one small per-IP
 * budget, so token guessing is cut off quickly while customers opening a real link are never counted.
 */
export const TOKEN_MISS_LIMIT = { scope: 'public-token-miss', maxMisses: 10, windowSeconds: 600 } as const;

export async function lookupPublicToken<T>(c: Context<AppEnv>, find: () => Promise<T | null | undefined>): Promise<T> {
  const { scope, maxMisses, windowSeconds } = TOKEN_MISS_LIMIT;
  const b = bucket(c, scope, windowSeconds);
  const [row] = await c
    .get('db')
    .select({ count: rateLimitBuckets.count })
    .from(rateLimitBuckets)
    .where(and(eq(rateLimitBuckets.bucketKey, b.bucketKey), eq(rateLimitBuckets.windowStart, b.windowStart)));
  if ((row?.count ?? 0) >= maxMisses) throw new ApiError(429, 'RATE_LIMITED');
  const found = await find();
  if (!found) {
    await hit(c, scope, windowSeconds);
    throw notFound();
  }
  return found;
}
