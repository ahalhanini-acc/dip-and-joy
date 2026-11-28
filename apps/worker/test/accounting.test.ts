import { journalEntries, journalEntryLines } from '@dj/db';
import { businessDate } from '@dj/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, type Harness } from './helpers';

type Client = Awaited<ReturnType<Harness['as']>>;
let h: Harness;
let owner: Client;
let gm: Client;
let acct: Client;
let sales: Client;
let wh: Client;
let units: Record<string, string>;
let customerId: string;
let supplierId: string;
let cash: string;
let bank: string;
let n = 0;
const key = () => `acc-key-${Date.now()}-${n++}`;

async function balanceOf(systemKey: string) {
  const a = (await gm.call('GET', '/api/accounts')).json.items.find((x: { systemKey: string | null }) => x.systemKey === systemKey);
  return a.balance as string;
}
async function linesFor(idempotencyKey: string) {
  const [e] = await h.db.select().from(journalEntries).where(eq(journalEntries.idempotencyKey, idempotencyKey));
  if (!e) return [];
  return h.db.select({ debit: journalEntryLines.debit, credit: journalEntryLines.credit, accountId: journalEntryLines.accountId }).from(journalEntryLines).where(eq(journalEntryLines.journalEntryId, e.id));
}
async function manualInvoice(total: string) {
  const inv = await acct.call('POST', '/api/invoices', { customerId, lines: [{ descriptionAr: 'خدمة', descriptionEn: 'Service', quantity: '1', unitPrice: total }] });
  expect(inv.status, JSON.stringify(inv.json)).toBe(201);
  const issued = await acct.call('POST', `/api/invoices/${inv.json.invoice.id}/issue`, {});
  expect(issued.status, JSON.stringify(issued.json)).toBe(200);
  return issued.json.invoice;
}

beforeAll(async () => {
  h = await setup();
  owner = await h.as('owner');
  gm = await h.as('general_manager');
  acct = await h.as('accountant');
  sales = await h.as('sales_cs');
  wh = await h.as('warehouse_keeper');
  units = Object.fromEntries((await gm.call('GET', '/api/units')).json.units.map((x: { code: string; id: string }) => [x.code, x.id]));
  customerId = (await sales.call('POST', '/api/customers', { fullName: 'Finance Customer', phonePrimary: '0790005555' })).json.customer.id;
  supplierId = (await gm.call('POST', '/api/suppliers', { code: 'ACC-SUP', name: 'Finance Supplier' })).json.item.id;
  const pm = (await acct.call('GET', '/api/payment-methods')).json.methods;
  cash = pm.find((x: { code: string }) => x.code === 'cash').id;
  bank = pm.find((x: { code: string }) => x.code === 'bank_transfer').id;
});
afterAll(async () => h.close());

describe('chart of accounts & stock postings', () => {
  it('seeds a default chart with system keys; header accounts are not postable', async () => {
    const items = (await acct.call('GET', '/api/accounts')).json.items;
    for (const k of ['cash', 'bank', 'accounts_receivable', 'inventory', 'event_custody', 'accounts_payable', 'grni', 'customer_deposits', 'tax_payable', 'event_revenue', 'cogs', 'waste_expense', 'bad_debt_expense']) expect(items.some((a: { systemKey: string }) => a.systemKey === k), k).toBe(true);
    expect(items.find((a: { code: string }) => a.code === '1000').isPostable).toBe(false);
    expect((await sales.call('GET', '/api/accounts')).status).toBe(403);
    const sys = items.find((a: { systemKey: string }) => a.systemKey === 'cash');
    expect((await acct.call('PATCH', `/api/accounts/${sys.id}`, { isActive: false })).json.error.code).toBe('ACCOUNT_IN_USE');
  });

  it('goods receipt → Dr inventory / Cr GRNI; supplier invoice → Dr GRNI + tax / Cr AP; supplier payment clears AP', async () => {
    const cats = (await gm.call('GET', '/api/product-categories')).json.items;
    const p = (await gm.call('POST', '/api/products', { sku: 'ACC-CHOC', categoryId: cats[0].id, nameAr: 'شوكولاتة', nameEn: 'Choc', purchaseUnitId: units.kg, inventoryUnitId: units.kg, recipeUnitId: units.g })).json.item.id;
    const r = await wh.call('POST', '/api/goods-receipts', { supplierId, receivedAt: new Date().toISOString(), idempotencyKey: key(), lines: [{ productId: p, quantity: '10', unitId: units.kg, unitCost: '5', batchNumber: 'A1' }] });
    expect(r.status).toBe(201);
    expect(await balanceOf('inventory')).toBe('50.000');
    expect(await balanceOf('grni')).toBe('50.000');
    const si = await gm.call('POST', '/api/supplier-invoices', { supplierId, supplierInvoiceNumber: 'F-1', invoiceDate: businessDate(new Date()), dueDate: businessDate(new Date()), lines: [{ productId: p, description: 'Choc', quantity: '10', unitPrice: '5.000' }] });
    expect(si.status, JSON.stringify(si.json)).toBe(201);
    await gm.call('POST', `/api/supplier-invoices/${si.json.item.id}/post`);
    expect(await balanceOf('grni')).toBe('0.000');
    expect(await balanceOf('accounts_payable')).toBe('50.000');
    expect((await acct.call('GET', '/api/payables')).json.total).toBe('50.000');
    const pay = await acct.call('POST', '/api/supplier-payments', { idempotencyKey: key(), supplierId, paymentMethodId: bank, amount: '20.000', reference: 'TRX-1', allocations: [{ supplierInvoiceId: si.json.item.id, amount: '20.000' }] });
    expect(pay.status, JSON.stringify(pay.json)).toBe(201);
    expect(await balanceOf('accounts_payable')).toBe('30.000');
    expect(await balanceOf('bank')).toBe('-20.000');
    const over = await acct.call('POST', '/api/supplier-payments', { idempotencyKey: key(), supplierId, paymentMethodId: bank, amount: '40.000', allocations: [{ supplierInvoiceId: si.json.item.id, amount: '40.000' }] });
    expect(over.json.error.code).toBe('OVERPAYMENT');
  });
});

describe('invoices & payments', () => {
  it('invoice → deposit applied → partial payment → final payment → paid; every posting balanced', async () => {
    const dep = await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'deposit', customerId, paymentMethodId: cash, amount: '30.000' });
    expect(dep.status, JSON.stringify(dep.json)).toBe(201);
    expect(await balanceOf('customer_deposits')).toBe('30.000');
    const inv = await manualInvoice('100.000');
    expect(inv.number).toMatch(/^INV-/);
    expect(inv.dueDate).toBeTruthy();
    expect(await balanceOf('accounts_receivable')).toBe('100.000');
    expect(await balanceOf('event_revenue')).toBe('100.000');
    const ap = await acct.call('POST', `/api/payments/${dep.json.paymentId}/allocate`, { invoiceId: inv.id, amount: '30.000' });
    expect(ap.json.invoice).toMatchObject({ status: 'partially_paid', outstanding: '70.000' });
    expect(await balanceOf('customer_deposits')).toBe('0.000');
    const k = key();
    const partial = await acct.call('POST', '/api/payments', { idempotencyKey: k, kind: 'payment', customerId, paymentMethodId: cash, amount: '50.000', reference: 'R-1', allocations: [{ invoiceId: inv.id, amount: '50.000' }] });
    expect(partial.status).toBe(201);
    // retried request: replayed, not posted twice
    const replay = await acct.call('POST', '/api/payments', { idempotencyKey: k, kind: 'payment', customerId, paymentMethodId: cash, amount: '50.000', reference: 'R-1', allocations: [{ invoiceId: inv.id, amount: '50.000' }] });
    expect(replay.json).toMatchObject({ replay: true, paymentId: partial.json.paymentId });
    // a second payment with the same bank/cash reference is a duplicate
    expect((await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'payment', customerId, paymentMethodId: cash, amount: '5.000', reference: 'R-1', allocations: [{ invoiceId: inv.id, amount: '5.000' }] })).json.error.code).toBe('DUPLICATE_PAYMENT_REFERENCE');
    expect((await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'payment', customerId, paymentMethodId: cash, amount: '25.000', allocations: [{ invoiceId: inv.id, amount: '25.000' }] })).json.error.code).toBe('OVERPAYMENT');
    await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'payment', customerId, paymentMethodId: cash, amount: '20.000', allocations: [{ invoiceId: inv.id, amount: '20.000' }] });
    const done = (await acct.call('GET', `/api/invoices/${inv.id}`)).json.invoice;
    expect(done).toMatchObject({ status: 'paid', outstanding: '0.000', amountPaid: '100.000' });
    expect(await balanceOf('accounts_receivable')).toBe('0.000');
    expect(await balanceOf('cash')).toBe('100.000');
    // every posted entry balances
    const unbalanced = await h.db.execute(sql`select e.entry_number from journal_entries e join journal_entry_lines l on l.journal_entry_id = e.id where e.status = 'posted' group by e.id having sum(l.debit) <> sum(l.credit)`);
    expect(unbalanced.rows).toHaveLength(0);
  });

  it('issued invoices cannot be cancelled; credit note reduces receivable and revenue', async () => {
    const inv = await manualInvoice('40.000');
    expect((await acct.call('POST', `/api/invoices/${inv.id}/cancel`, { reason: 'oops' })).json.error.code).toBe('DOCUMENT_NOT_EDITABLE');
    const before = await balanceOf('event_revenue');
    const cn = await acct.call('POST', `/api/invoices/${inv.id}/credit-note`, { amount: '10.000', reason: 'late arrival discount' });
    expect(cn.status).toBe(201);
    expect(cn.json.invoice).toMatchObject({ outstanding: '30.000', amountCredited: '10.000' });
    expect(Number(await balanceOf('event_revenue'))).toBe(Number(before) - 10);
    expect((await acct.call('POST', `/api/invoices/${inv.id}/credit-note`, { amount: '31.000', reason: 'too much' })).json.error.code).toBe('OVER_ALLOCATION');
  });

  it('write-off needs approval by someone else with the approve key (owner by default); unpaid stays in receivables until then', async () => {
    const inv = await manualInvoice('15.000');
    const req = await acct.call('POST', '/api/receivables/write-offs', { invoiceId: inv.id, amount: '15.000', reason: 'customer unreachable' });
    expect(req.status).toBe(202);
    const ar = (await acct.call('GET', '/api/receivables')).json;
    expect(ar.items.some((i: { invoiceId: string }) => i.invoiceId === inv.id)).toBe(true);
    expect((await gm.call('POST', `/api/approvals/${req.json.approval.id}/decide`, { decision: 'approve' })).status).toBe(403); // B2: GM lacks the key
    expect((await owner.call('POST', `/api/approvals/${req.json.approval.id}/decide`, { decision: 'approve' })).status).toBe(200);
    expect((await acct.call('GET', `/api/invoices/${inv.id}`)).json.invoice.status).toBe('written_off');
    expect(await balanceOf('bad_debt_expense')).toBe('15.000');
  });

  it('refund only up to unapplied deposits; payment reversal restores the invoice', async () => {
    const dep = await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'deposit', customerId, paymentMethodId: cash, amount: '10.000' });
    expect((await acct.call('POST', '/api/refunds', { idempotencyKey: key(), customerId, paymentMethodId: cash, amount: '11.000', reason: 'event cancelled' })).json.error.code).toBe('INSUFFICIENT_DEPOSIT');
    expect((await sales.call('POST', '/api/refunds', { idempotencyKey: key(), customerId, paymentMethodId: cash, amount: '1.000', reason: 'event cancelled' })).status).toBe(403);
    expect((await acct.call('POST', '/api/refunds', { idempotencyKey: key(), customerId, paymentMethodId: cash, amount: '4.000', reason: 'partial refund' })).status).toBe(201);
    expect(await balanceOf('customer_deposits')).toBe('6.000');
    // reversing the deposit would make advances negative (4 of 10 already refunded)
    expect((await acct.call('POST', `/api/payments/${dep.json.paymentId}/reverse`, { reason: 'typo' })).json.error.code).toBe('INSUFFICIENT_DEPOSIT');
    const inv = await manualInvoice('12.000');
    const p = await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'payment', customerId, paymentMethodId: cash, amount: '12.000', allocations: [{ invoiceId: inv.id, amount: '12.000' }] });
    expect((await acct.call('GET', `/api/invoices/${inv.id}`)).json.invoice.status).toBe('paid');
    expect((await acct.call('POST', `/api/payments/${p.json.paymentId}/reverse`, { reason: 'bounced transfer' })).status).toBe(200);
    expect((await acct.call('GET', `/api/invoices/${inv.id}`)).json.invoice).toMatchObject({ status: 'issued', outstanding: '12.000' });
    expect((await acct.call('POST', `/api/payments/${p.json.paymentId}/reverse`, { reason: 'again' })).json.error.code).toBe('ALREADY_REVERSED');
  });
});

describe('journal & periods', () => {
  it('manual entries: balanced only, posted by a second person; reversal nets to zero and only once', async () => {
    const accs = (await acct.call('GET', '/api/accounts')).json.items;
    const id = (k: string) => accs.find((a: { systemKey: string }) => a.systemKey === k).id;
    const today = businessDate(new Date());
    expect((await acct.call('POST', '/api/journal-entries', { entryDate: today, description: 'bad entry', lines: [{ accountId: id('cash'), debit: '5.000' }, { accountId: id('owner_capital'), credit: '4.000' }] })).json.error.code).toBe('ENTRY_UNBALANCED');
    const header = accs.find((a: { code: string }) => a.code === '1000').id;
    expect((await acct.call('POST', '/api/journal-entries', { entryDate: today, description: 'header', lines: [{ accountId: header, debit: '5.000' }, { accountId: id('owner_capital'), credit: '5.000' }] })).json.error.code).toBe('ACCOUNT_NOT_POSTABLE');
    const e = await acct.call('POST', '/api/journal-entries', { entryDate: today, description: 'Owner capital injection', lines: [{ accountId: id('cash'), debit: '500.000' }, { accountId: id('owner_capital'), credit: '500.000' }] });
    expect(e.status).toBe(201);
    expect((await acct.call('POST', `/api/journal-entries/${e.json.entry.id}/post`)).json.error.code).toBe('SELF_APPROVAL_FORBIDDEN');
    const cashBefore = await balanceOf('cash');
    expect((await gm.call('POST', `/api/journal-entries/${e.json.entry.id}/post`)).status).toBe(200);
    expect(Number(await balanceOf('cash'))).toBe(Number(cashBefore) + 500);
    const rev = await gm.call('POST', `/api/journal-entries/${e.json.entry.id}/reverse`, { reason: 'entered in wrong year' });
    expect(rev.status).toBe(201);
    expect(await balanceOf('cash')).toBe(cashBefore);
    expect((await gm.call('POST', `/api/journal-entries/${e.json.entry.id}/reverse`, { reason: 'twice' })).json.error.code).toBe('ALREADY_REVERSED');
    // posted entries are immutable in the database itself
    await expect(h.db.update(journalEntries).set({ description: 'tampered' }).where(eq(journalEntries.id, e.json.entry.id))).rejects.toThrow();
  });

  it('trial balance balances; balance sheet balances; P&L and tax reports respond with their own keys', async () => {
    const tb = (await acct.call('GET', '/api/reports/trial-balance')).json;
    expect(tb.balanced).toBe(true);
    expect(tb.totalDebit).toBe(tb.totalCredit);
    const bs = (await acct.call('GET', '/api/reports/balance-sheet')).json;
    expect(bs.balanced).toBe(true);
    const pnl = (await acct.call('GET', '/api/reports/profit-and-loss')).json;
    expect(Number(pnl.netProfit)).toBe(Number(pnl.totalRevenue) - Number(pnl.totalExpenses));
    const gl = (await acct.call('GET', `/api/reports/general-ledger?accountId=${(await acct.call('GET', '/api/accounts')).json.items.find((a: { systemKey: string }) => a.systemKey === 'cash').id}`)).json;
    expect(gl.closing).toBe(await balanceOf('cash'));
    expect((await acct.call('GET', '/api/reports/tax')).status).toBe(200);
    expect((await acct.call('GET', '/api/reports/cash-flow')).json.accounts.length).toBeGreaterThanOrEqual(2);
    for (const r of ['trial-balance', 'profit-and-loss', 'balance-sheet', 'aging', 'tax', 'cash-flow']) expect((await sales.call('GET', `/api/reports/${r}`)).status, r).toBe(403);
  });

  it('a closed period rejects postings (only the owner manages periods by default); reopening needs a reason', async () => {
    const periods = (await owner.call('GET', '/api/accounting-periods')).json.items;
    const today = businessDate(new Date());
    const current = periods.find((p: { startDate: string; endDate: string }) => p.startDate <= today && p.endDate >= today);
    expect((await gm.call('POST', `/api/accounting-periods/${current.id}/close`, { reason: 'month end' })).status).toBe(403);
    expect((await owner.call('POST', `/api/accounting-periods/${current.id}/close`, { reason: 'month end' })).status).toBe(200);
    const blocked = await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'deposit', customerId, paymentMethodId: cash, amount: '1.000' });
    expect(blocked.json.error.code).toBe('PERIOD_CLOSED');
    expect((await owner.call('POST', `/api/accounting-periods/${current.id}/reopen`, {})).status).toBe(400);
    expect((await owner.call('POST', `/api/accounting-periods/${current.id}/reopen`, { reason: 'late receipt' })).status).toBe(200);
    expect((await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'deposit', customerId, paymentMethodId: cash, amount: '1.000' })).status).toBe(201);
  });

  it('back-fill is idempotent (nothing left to post twice)', async () => {
    const a = await acct.call('POST', '/api/accounting/backfill');
    expect(a.status).toBe(200);
    expect(a.json).toEqual({ movements: 0, supplierInvoices: 0, transport: 0 }); // transport: DJ-AUDIT-0007 back-fill
    expect(await linesFor('nope')).toEqual([]);
  });
});
