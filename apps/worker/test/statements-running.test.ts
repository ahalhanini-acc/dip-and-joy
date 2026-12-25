/**
 * DJ-AUDIT-0018 — running balances on a customer statement for a period in the middle of the history.
 * Own database so these back-dated entries never touch the figures other tests assert.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, type Harness } from './helpers';

type Client = Awaited<ReturnType<Harness['as']>>;
let h: Harness;
let acct: Client;
let customerId: string;
let cash: string;
let n = 0;
const key = () => `run-${Date.now()}-${n++}`;
let nov: { id: string; number: string };
let creditNoteNumber: string;

async function issueOn(total: string, issueDate: string) {
  const inv = await acct.call('POST', '/api/invoices', { customerId, lines: [{ descriptionAr: 'خدمة', descriptionEn: 'Service', quantity: '1', unitPrice: total }] });
  const r = await acct.call('POST', `/api/invoices/${inv.json.invoice.id}/issue`, { issueDate });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json.invoice as { id: string; number: string };
}
async function payOn(invoiceId: string, amount: string, receivedAt: string) {
  const r = await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'payment', customerId, paymentMethodId: cash, amount, receivedAt, allocations: [{ invoiceId, amount }] });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
}

beforeAll(async () => {
  h = await setup();
  acct = await h.as('accountant');
  customerId = (await (await h.as('sales_cs')).call('POST', '/api/customers', { fullName: 'Running Balance Customer', phonePrimary: '0790007779' })).json.customer.id;
  cash = (await acct.call('GET', '/api/payment-methods')).json.methods.find((x: { code: string }) => x.code === 'cash').id;
  const oct = await issueOn('100.000', '2026-10-10');
  await payOn(oct.id, '30.000', '2026-10-20T09:00:00+03:00');
  nov = await issueOn('50.250', '2026-11-05');
  await payOn(nov.id, '20.000', '2026-11-25T09:00:00+03:00');
  const cn = await acct.call('POST', `/api/invoices/${nov.id}/credit-note`, { amount: '5.125', reason: 'one item missing', issueDate: '2026-11-26' });
  expect(cn.status, JSON.stringify(cn.json)).toBe(201);
  creditNoteNumber = cn.json.creditNote.number;
  await issueOn('7.000', '2026-12-01'); // after the period: must not appear in it
});
afterAll(async () => h.close());

describe('statement running balance (DJ-AUDIT-0018)', () => {
  it('a period in the middle: opening = everything before it; the running balance continues from it; credit notes reduce it', async () => {
    const s = (await acct.call('GET', `/api/customers/${customerId}/statement?from=2026-11-01&to=2026-11-30`)).json.statement;
    expect(s.opening).toBe('70.000'); // 100 − 30 before 1 November
    expect(s.lines.map((l: { date: string; debit: string; credit: string; balance: string }) => [l.date, l.debit, l.credit, l.balance])).toEqual([
      ['2026-11-05', '50.250', '0.000', '120.250'],
      ['2026-11-25', '0.000', '20.000', '100.250'],
      ['2026-11-26', '0.000', '5.125', '95.125'],
    ]);
    expect(s.lines.map((l: { documentNumber: string | null }) => l.documentNumber)).toEqual([nov.number, expect.stringMatching(/^RCP-/), creditNoteNumber]);
    expect(s.totalDebit).toBe('50.250');
    expect(s.totalCredit).toBe('25.125');
    expect(s.closing).toBe('95.125'); // opening + debits − credits
  });

  it('the next period opens exactly where the previous one closed', async () => {
    const dec = (await acct.call('GET', `/api/customers/${customerId}/statement?from=2026-12-01&to=2026-12-31`)).json.statement;
    expect(dec.opening).toBe('95.125');
    expect(dec.lines.map((l: { balance: string }) => l.balance)).toEqual(['102.125']);
    expect(dec.closing).toBe('102.125');
    const all = (await acct.call('GET', `/api/customers/${customerId}/statement`)).json.statement;
    expect(all.opening).toBe('0.000');
    expect(all.closing).toBe('102.125');
  });
});
