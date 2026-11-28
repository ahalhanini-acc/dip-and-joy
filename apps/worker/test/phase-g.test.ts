/**
 * Repair Phase G — tests for the mutations that survived the audit (MUTATION_TEST_REPORT.md):
 *  - M07: the posting service itself rejects an unbalanced entry (friendly 400 with totals), before the DB trigger.
 *  - M17: the posting service itself rejects a closed period (409 with the period), before the DB trigger.
 * Each assertion checks the APP-layer error (status + details), which the DB trigger alone cannot produce.
 */
import { accountingPeriods } from '@dj/db';
import { parseMoney } from '@dj/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postJournal } from '../src/lib/posting';
import { setup, type Harness } from './helpers';

let h: Harness;
let userId: string;
beforeAll(async () => {
  h = await setup();
  userId = (await h.createUser('accountant')).id;
});
afterAll(async () => h.close());

/** Runs `fn` in a transaction that is always rolled back; returns what `fn` threw. */
async function thrownBy(fn: (tx: Parameters<Parameters<Harness['db']['transaction']>[0]>[0]) => Promise<unknown>) {
  let caught: unknown = null;
  await h.db
    .transaction(async (tx) => {
      try {
        await fn(tx);
      } catch (e) {
        caught = e;
      }
      throw new Error('ROLLBACK');
    })
    .catch(() => {});
  return caught as { status?: number; code?: string; details?: Record<string, string> } | null;
}

describe('posting service guards (app layer)', () => {
  it('M07: an unbalanced entry is refused by the posting service with its totals', async () => {
    const e = await thrownBy((tx) =>
      postJournal(tx, {
        entryDate: '2027-03-10',
        description: 'unbalanced',
        sourceType: 'test',
        idempotencyKey: 'phase-g:unbalanced',
        postedBy: userId,
        lines: [
          { account: { key: 'cash' }, debit: parseMoney('10.000') },
          { account: { key: 'general_expense' }, credit: parseMoney('9.999') },
        ],
      }),
    );
    expect(e).toMatchObject({ status: 400, code: 'ENTRY_UNBALANCED', details: { debit: '10.000', credit: '9.999' } });
  });

  it('M17: a closed period is refused by the posting service, naming the period', async () => {
    await h.db.insert(accountingPeriods).values({ fiscalYear: 2027, periodNumber: 4, startDate: '2027-04-01', endDate: '2027-04-30', status: 'closed' });
    const e = await thrownBy((tx) =>
      postJournal(tx, {
        entryDate: '2027-04-15',
        description: 'into closed period',
        sourceType: 'test',
        idempotencyKey: 'phase-g:closed',
        postedBy: userId,
        lines: [
          { account: { key: 'general_expense' }, debit: parseMoney('1.000') },
          { account: { key: 'cash' }, credit: parseMoney('1.000') },
        ],
      }),
    );
    expect(e).toMatchObject({ status: 409, code: 'PERIOD_CLOSED', details: { period: '2027-4', status: 'closed' } });
    await h.db.delete(accountingPeriods).where(eq(accountingPeriods.fiscalYear, 2027));
  });
});
