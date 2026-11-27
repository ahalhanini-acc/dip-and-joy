import type { Database } from '@dj/db';
import { idempotencyKeys } from '@dj/db';
import { eq } from 'drizzle-orm';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * Run `fn` once per (scope, key). A retried/duplicated request returns the stored result instead of posting again
 * (spec §24/§38: duplicate payments, returns, receipts). Concurrent duplicates wait on the key row and then replay.
 */
export async function once<T>(tx: Tx, scope: string, key: string, userId: string | null, fn: () => Promise<T>): Promise<{ result: T; replay: boolean }> {
  const fullKey = `${scope}:${key}`;
  const [row] = await tx
    .insert(idempotencyKeys)
    .values({ key: fullKey, scope, userId, requestHash: scope, expiresAt: new Date(Date.now() + 30 * 86_400_000) })
    .onConflictDoNothing()
    .returning({ key: idempotencyKeys.key });
  if (!row) {
    const [existing] = await tx.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, fullKey));
    return { result: existing!.responseBody as T, replay: true };
  }
  const result = await fn();
  await tx.update(idempotencyKeys).set({ responseStatus: 200, responseBody: result as never }).where(eq(idempotencyKeys.key, fullKey));
  return { result, replay: false };
}
