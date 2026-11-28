import type { Database } from '@dj/db';
import { idempotencyKeys } from '@dj/db';
import { sha256Hex } from '@dj/shared';
import { eq } from 'drizzle-orm';
import { ApiError } from './errors';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Canonical JSON (object keys sorted, `idempotencyKey` dropped) so the same request always hashes the same. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([k, v]) => k !== 'idempotencyKey' && v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * Run `fn` once per (scope, key). A retried request with the SAME content by the SAME user returns the stored result
 * instead of posting again (spec §24/§38: duplicate payments, returns, receipts). Concurrent duplicates wait on the
 * key row and then replay.
 *
 * DJ-AUDIT-0004: the key is bound to a hash of the request (path + body) and to the user. Reusing a key for a
 * DIFFERENT request, or by another user, is refused with 409 IDEMPOTENCY_KEY_REUSED — never silently "replayed".
 * Rows written before this change stored the scope as their hash; they still replay for their original user only.
 */
export async function once<T>(tx: Tx, scope: string, key: string, userId: string | null, request: unknown, fn: () => Promise<T>): Promise<{ result: T; replay: boolean }> {
  const fullKey = `${scope}:${key}`;
  const requestHash = await sha256Hex(`${scope}\n${canonical(request)}`);
  const [row] = await tx
    .insert(idempotencyKeys)
    .values({ key: fullKey, scope, userId, requestHash, expiresAt: new Date(Date.now() + 30 * 86_400_000) })
    .onConflictDoNothing()
    .returning({ key: idempotencyKeys.key });
  if (!row) {
    const [existing] = await tx.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, fullKey));
    const legacy = existing!.requestHash === scope;
    if (existing!.userId !== userId || (!legacy && existing!.requestHash !== requestHash)) {
      throw new ApiError(409, 'IDEMPOTENCY_KEY_REUSED');
    }
    return { result: existing!.responseBody as T, replay: true };
  }
  const result = await fn();
  await tx.update(idempotencyKeys).set({ responseStatus: 200, responseBody: result as never }).where(eq(idempotencyKeys.key, fullKey));
  return { result, replay: false };
}
