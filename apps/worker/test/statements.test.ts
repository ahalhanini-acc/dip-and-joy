/**
 * DJ-AUDIT-0017 (dashboard figures from the ledger) and DJ-AUDIT-0018 (customer / supplier statements, payment
 * receipts). Every money figure is checked against an independent source: the financial reports for the dashboard,
 * the receivable / payable subledgers for statements, and the payment itself for receipts.
 */
import { businessDate } from '@dj/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, type Harness } from './helpers';

type Client = Awaited<ReturnType<Harness['as']>>;
let h: Harness;
let gm: Client;
let acct: Client;
let sales: Client;
let wh: Client;
let customerId: string;
let otherCustomerId: string;
let supplierId: string;
let cash: string;
let n = 0;
const key = () => `stmt-${Date.now()}-${n++}`;
// The business day in Asia/Amman (what the server books on) — not the UTC date, which differs from 00:00 to 03:00.
const today = businessDate(new Date());
let paymentId: string;
let invoiceA: { id: string; number: string };
let invoiceB: { id: string; number: string };

async function issueInvoice(customer: string, total: string) {
  const inv = await acct.call('POST', '/api/invoices', { customerId: customer, lines: [{ descriptionAr: 'خدمة', descriptionEn: 'Service', quantity: '1', unitPrice: total }] });
  expect(inv.status, JSON.stringify(inv.json)).toBe(201);
  const issued = await acct.call('POST', `/api/invoices/${inv.json.invoice.id}/issue`, {});
  expect(issued.status, JSON.stringify(issued.json)).toBe(200);
  return issued.json.invoice as { id: string; number: string };
}

beforeAll(async () => {
  h = await setup();
  gm = await h.as('general_manager');
  acct = await h.as('accountant');
  sales = await h.as('sales_cs');
  wh = await h.as('warehouse_keeper');
  customerId = (await sales.call('POST', '/api/customers', { fullName: 'Statement Customer', phonePrimary: '0790007777' })).json.customer.id;
  otherCustomerId = (await sales.call('POST', '/api/customers', { fullName: 'Other Customer', phonePrimary: '0790007778' })).json.customer.id;
  supplierId = (await gm.call('POST', '/api/suppliers', { code: 'STMT-SUP', name: 'Statement Supplier' })).json.item.id;
  cash = (await acct.call('GET', '/api/payment-methods')).json.methods.find((x: { code: string }) => x.code === 'cash').id;

  invoiceA = await issueInvoice(customerId, '120.000');
  invoiceB = await issueInvoice(customerId, '80.000');
  await issueInvoice(otherCustomerId, '999.000'); // must never appear on the first customer's statement
  const pay = await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'payment', customerId, paymentMethodId: cash, amount: '150.000', reference: 'RCPT-1', allocations: [{ invoiceId: invoiceA.id, amount: '120.000' }, { invoiceId: invoiceB.id, amount: '30.000' }] });
  expect(pay.status, JSON.stringify(pay.json)).toBe(201);
  paymentId = pay.json.paymentId;
  await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'deposit', customerId, paymentMethodId: cash, amount: '40.000' });

  // Supplier side: a supplier invoice (credit purchase of a non-stock expense) and a part payment.
  const si = await acct.call('POST', '/api/supplier-invoices', { supplierId, supplierInvoiceNumber: 'SUP-INV-1', invoiceDate: today, dueDate: today, lines: [{ description: 'Cleaning service', quantity: '1', unitPrice: '60.000' }] });
  expect(si.status, JSON.stringify(si.json)).toBe(201);
  const posted = await acct.call('POST', `/api/supplier-invoices/${si.json.item.id}/post`);
  expect(posted.status, JSON.stringify(posted.json)).toBe(200);
  const sp = await acct.call('POST', '/api/supplier-payments', { idempotencyKey: key(), supplierId, paymentMethodId: cash, amount: '25.000', allocations: [{ supplierInvoiceId: si.json.item.id, amount: '25.000' }] });
  expect(sp.status, JSON.stringify(sp.json)).toBe(201);
  void wh;
});
afterAll(async () => h.close());

describe('customer statement (DJ-AUDIT-0018)', () => {
  it('lists the customer\'s receivable movements with a running balance that equals the open invoices', async () => {
    const r = await acct.call('GET', `/api/customers/${customerId}/statement`);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const s = r.json.statement;
    expect(s.customer).toMatchObject({ id: customerId, fullName: 'Statement Customer' });
    expect(s.opening).toBe('0.000');
    expect(s.lines.map((l: { documentNumber: string | null; debit: string; credit: string }) => [l.debit, l.credit])).toEqual([
      ['120.000', '0.000'],
      ['80.000', '0.000'],
      ['0.000', '150.000'],
    ]);
    expect(s.lines.map((l: { balance: string }) => l.balance)).toEqual(['120.000', '200.000', '50.000']);
    expect(s.closing).toBe('50.000');
    // independent source: the receivable subledger (open invoices) and the unapplied deposit
    const open = (await acct.call('GET', `/api/invoices?customerId=${customerId}`)).json.items.filter((i: { kind: string }) => i.kind === 'invoice').reduce((a: number, i: { outstanding: string }) => a + Number(i.outstanding), 0);
    expect(Number(s.closing)).toBeCloseTo(open, 3);
    expect(s.unappliedDeposits).toBe('40.000');
    expect(JSON.stringify(s)).not.toContain('999.000');
  });

  it('a date range gives an opening balance and only the movements inside it', async () => {
    const tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const s = (await acct.call('GET', `/api/customers/${customerId}/statement?from=${tomorrow}`)).json.statement;
    expect(s.opening).toBe('50.000');
    expect(s.lines).toEqual([]);
    expect(s.closing).toBe('50.000');
  });

  it('needs its own permission key', async () => {
    expect((await sales.call('GET', `/api/customers/${customerId}/statement`)).status).toBe(403);
    expect((await acct.call('GET', '/api/customers/00000000-0000-4000-8000-000000000000/statement')).status).toBe(404);
  });
});

describe('supplier statement (DJ-AUDIT-0018)', () => {
  it('lists the payable movements; the closing balance equals the unpaid supplier invoices', async () => {
    const r = await acct.call('GET', `/api/suppliers/${supplierId}/statement`);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const s = r.json.statement;
    expect(s.supplier).toMatchObject({ id: supplierId, name: 'Statement Supplier' });
    expect(s.lines.map((l: { debit: string; credit: string; balance: string }) => [l.debit, l.credit, l.balance])).toEqual([
      ['0.000', '60.000', '60.000'],
      ['25.000', '0.000', '35.000'],
    ]);
    expect(s.closing).toBe('35.000');
    expect((await sales.call('GET', `/api/suppliers/${supplierId}/statement`)).status).toBe(403);
  });
});

describe('payment receipt (DJ-AUDIT-0018)', () => {
  it('shows the payment, the customer and every invoice it paid', async () => {
    const r = await acct.call('GET', `/api/payments/${paymentId}/receipt`);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const rc = r.json.receipt;
    expect(rc.payment).toMatchObject({ amount: '150.000', kind: 'payment', reference: 'RCPT-1', status: 'posted' });
    expect(rc.payment.number).toMatch(/^[A-Z]+-/);
    expect(rc.customer).toMatchObject({ fullName: 'Statement Customer' });
    expect(rc.allocations).toEqual([
      { invoiceNumber: invoiceA.number, amount: '120.000' },
      { invoiceNumber: invoiceB.number, amount: '30.000' },
    ]);
    expect(rc.unallocated).toBe('0.000');
    expect(rc.methodNameAr).toBeTruthy();
    expect((await sales.call('GET', `/api/payments/${paymentId}/receipt`)).status).toBe(403);
  });
});

describe('dashboard figures match the ledger (DJ-AUDIT-0017)', () => {
  it('finance figures equal the profit & loss and balance sheet for the same dates', async () => {
    const from = `${today.slice(0, 7)}-01`;
    const d = (await acct.call('GET', `/api/dashboard?from=${from}&to=${today}`)).json;
    const pnl = (await acct.call('GET', `/api/reports/profit-and-loss?from=${from}&to=${today}`)).json;
    const bs = (await acct.call('GET', `/api/reports/balance-sheet?to=${today}`)).json;
    const bal = (k: string) => [...bs.assets, ...bs.liabilities].find((x: { accountId: string }) => x.accountId === k)?.balance ?? '0.000';
    const accounts = (await acct.call('GET', '/api/accounts')).json.items as { id: string; systemKey: string | null }[];
    const id = (k: string) => accounts.find((a) => a.systemKey === k)!.id;
    expect(d.finance).toMatchObject({
      revenue: pnl.totalRevenue,
      expenses: pnl.totalExpenses,
      netProfit: pnl.netProfit,
      receivables: bal(id('accounts_receivable')),
      payables: bal(id('accounts_payable')),
    });
    expect(d.finance.revenue).toBe('1199.000'); // 120 + 80 + 999 invoiced this month
    expect(d.finance.receivables).toBe('1049.000'); // 1199 − 150 paid
    expect(Number(d.finance.cashAndBank)).toBeCloseTo(150 + 40 - 25, 3);
  });

  it('operations figures count real records', async () => {
    const d = (await gm.call('GET', '/api/dashboard')).json;
    expect(d.operations).toEqual(expect.objectContaining({ newInquiries: expect.any(Number), confirmedBookings: expect.any(Number), eventsToday: expect.any(Number), overdueTasks: expect.any(Number), pendingApprovals: expect.any(Number), lowStock: expect.any(Number) }));
  });

  it('each figure needs both the dashboard key and the key of its data', async () => {
    const s = (await sales.call('GET', '/api/dashboard')).json;
    expect(s.finance).toBeUndefined();
    expect(s.operations?.lowStock).toBeUndefined(); // no inventory.view
    const w = (await wh.call('GET', '/api/dashboard')).json;
    expect(w.finance).toBeUndefined();
  });
});
