import { numberSequences } from '@dj/db';
import { businessDate } from '@dj/shared';
import { sql } from 'drizzle-orm';
import type { Database } from '@dj/db';

type Tx = Pick<Database, 'insert'>;

/**
 * Gap-free document numbers. Increments inside the caller's transaction (the row is locked by the upsert,
 * and a rollback also rolls back the increment), e.g. DJ-2026-000001, INQ-2026-000042, CUS-000007.
 */
export async function nextNumber(tx: Tx, opts: { key: string; prefix: string; yearly: boolean; padding?: number; now?: Date }): Promise<string> {
  const period = opts.yearly ? businessDate(opts.now ?? new Date()).slice(0, 4) : '';
  const padding = opts.padding ?? 6;
  const [row] = await tx
    .insert(numberSequences)
    .values({ sequenceKey: opts.key, period, prefix: opts.prefix, padding, nextValue: 2n })
    .onConflictDoUpdate({ target: [numberSequences.sequenceKey, numberSequences.period], set: { nextValue: sql`${numberSequences.nextValue} + 1`, updatedAt: new Date() } })
    .returning({ next: numberSequences.nextValue });
  const value = (row!.next - 1n).toString().padStart(padding, '0');
  return period ? `${opts.prefix}-${period}-${value}` : `${opts.prefix}-${value}`;
}
