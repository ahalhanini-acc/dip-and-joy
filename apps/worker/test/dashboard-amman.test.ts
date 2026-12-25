/**
 * DJ-AUDIT-0017 — dashboard money figures follow the ledger on Asia/Amman business days (UTC+3), not UTC days,
 * and are always JOD with 3 decimals. The clock is frozen at 2026-11-30 22:30 UTC = 2026-12-01 01:30 in Amman:
 * by UTC it is still November, by the business calendar it is already December.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { setup, type Harness } from './helpers';

type Client = Awaited<ReturnType<Harness['as']>>;
let h: Harness;
let acct: Client;
let customerId: string;
let cash: string;
const JOD = /^-?\d+\.\d{3}$/;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-30T22:30:00Z') });
  h = await setup();
  acct = await h.as('accountant');
  const sales = await h.as('sales_cs');
  customerId = (await sales.call('POST', '/api/customers', { fullName: 'Midnight Customer', phonePrimary: '0790006666' })).json.customer.id;
  cash = (await acct.call('GET', '/api/payment-methods')).json.methods.find((x: { code: string }) => x.code === 'cash').id;

  // 23:59 on 30 November in Amman (20:59 UTC): a deposit that belongs to November.
  const dep = await acct.call('POST', '/api/payments', { idempotencyKey: 'amman-dep-1', kind: 'deposit', customerId, paymentMethodId: cash, amount: '40.000', receivedAt: '2026-11-30T20:59:00Z' });
  expect(dep.status, JSON.stringify(dep.json)).toBe(201);
  // "Now" (01:30 on 1 December in Amman): an invoice and a receipt that belong to December.
  const inv = await acct.call('POST', '/api/invoices', { customerId, lines: [{ descriptionAr: 'خدمة', descriptionEn: 'Service', quantity: '1', unitPrice: '100.125' }] });
  const issued = await acct.call('POST', `/api/invoices/${inv.json.invoice.id}/issue`, {});
  expect(issued.status, JSON.stringify(issued.json)).toBe(200);
  expect(issued.json.invoice.issueDate).toBe('2026-12-01');
  const pay = await acct.call('POST', '/api/payments', { idempotencyKey: 'amman-pay-1', kind: 'payment', customerId, paymentMethodId: cash, amount: '60.000', allocations: [{ invoiceId: inv.json.invoice.id, amount: '60.000' }] });
  expect(pay.status, JSON.stringify(pay.json)).toBe(201);
});
afterAll(async () => {
  vi.useRealTimers();
  await h.close();
});

describe('dashboard on Asia/Amman business days (DJ-AUDIT-0017)', () => {
  it('the default range is the Amman month-to-date, so a 01:30 sale counts in December', async () => {
    const d = (await acct.call('GET', '/api/dashboard')).json;
    expect(d.range).toEqual({ from: '2026-12-01', to: '2026-12-01' });
    expect(d.finance).toMatchObject({ revenue: '100.125', netProfit: '100.125', receivables: '40.125', cashAndBank: '100.000' });
    for (const v of Object.values(d.finance)) expect(v).toMatch(JOD);
  });

  it('November (by the Amman calendar) holds only the 23:59 deposit, not the 01:30 sale', async () => {
    const d = (await acct.call('GET', '/api/dashboard?from=2026-11-01&to=2026-11-30')).json;
    expect(d.finance).toMatchObject({ revenue: '0.000', netProfit: '0.000', receivables: '0.000', cashAndBank: '40.000' });
    for (const v of Object.values(d.finance)) expect(v).toMatch(JOD);
  });

  it('every figure equals the ledger reports for the same Amman dates', async () => {
    for (const [from, to] of [['2026-11-01', '2026-11-30'], ['2026-12-01', '2026-12-01']] as const) {
      const d = (await acct.call('GET', `/api/dashboard?from=${from}&to=${to}`)).json;
      const pnl = (await acct.call('GET', `/api/reports/profit-and-loss?from=${from}&to=${to}`)).json;
      expect(d.finance).toMatchObject({ revenue: pnl.totalRevenue, expenses: pnl.totalExpenses, netProfit: pnl.netProfit });
    }
  });
});
