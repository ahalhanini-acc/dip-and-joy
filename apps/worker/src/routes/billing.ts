import type { Database } from '@dj/db';
import {
  cashBankAccounts,
  customers,
  events,
  invoiceLines,
  invoices,
  orders,
  paymentAllocations,
  paymentMethods,
  payments,
  quotationVersions,
  quotations,
  receivableFollowUps,
  receivableWriteOffs,
  supplierInvoices,
  supplierPaymentAllocations,
  supplierPayments,
  suppliers,
  taxRates,
  users,
} from '@dj/db';
import {
  allocateSchema,
  businessDate,
  creditNoteSchema,
  followUpSchema,
  hasPermission,
  issueInvoiceSchema,
  manualInvoiceSchema,
  mulRatio,
  paginationSchema,
  parseMoney,
  parseQty,
  paymentSchema,
  percentOf,
  reasonSchema,
  refundSchema,
  supplierPaymentSchema,
  toDecimalString,
  writeOffRequestSchema,
  type Fils,
  type OperationalStatus,
} from '@dj/shared';
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { registerApprovalExecutor, createApproval } from '../lib/approvals';
import { audit } from '../lib/audit';
import { ApiError, notFound, parseJson, parseValue, uuidParam } from '../lib/errors';
import { once } from '../lib/idempotency';
import { lockOrder } from '../lib/order-workflow';
import { depositBalance, journalFor, outstanding, postJournal, refreshInvoiceStatus, refreshOrderFinancialStatus, reverseJournal } from '../lib/posting';
import { perm, route } from '../lib/registry';
import { nextNumber } from '../lib/sequences';
import { getSettings } from '../lib/settings';
import type { Tx } from '../lib/stock';
import { alias } from 'drizzle-orm/pg-core';

const s = toDecimalString;
const m = parseMoney;
/** Revenue is recognised once the service obligation is fulfilled (spec §24). */
const SERVICE_DONE: OperationalStatus[] = ['service_completed', 'returning', 'returned', 'under_reconciliation', 'awaiting_manager_approval', 'operationally_closed'];
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function invoiceDto(db: Pick<Database, 'select'>, id: string) {
  const [row] = await db.select({ i: invoices, customerName: customers.fullName, orderRef: orders.reference }).from(invoices).innerJoin(customers, eq(customers.id, invoices.customerId)).leftJoin(orders, eq(orders.id, invoices.orderId)).where(eq(invoices.id, id));
  if (!row) throw notFound();
  const lines = await db.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, id)).orderBy(asc(invoiceLines.sortOrder));
  const allocs = await db.select({ a: paymentAllocations, number: payments.number, kind: payments.kind, status: payments.status }).from(paymentAllocations).innerJoin(payments, eq(payments.id, paymentAllocations.paymentId)).where(eq(paymentAllocations.invoiceId, id)).orderBy(asc(paymentAllocations.allocatedAt));
  const credits = await db.select().from(invoices).where(eq(invoices.originalInvoiceId, id));
  return { ...row.i, customerName: row.customerName, orderReference: row.orderRef, outstanding: s(outstanding(row.i)), lines, allocations: allocs.map((x) => ({ ...x.a, paymentNumber: x.number, paymentKind: x.kind, paymentStatus: x.status })), creditNotes: credits };
}

async function postInvoiceJournal(tx: Tx, inv: typeof invoices.$inferSelect, actorId: string) {
  const total = m(inv.total);
  const tax = m(inv.taxAmount);
  return postJournal(tx, {
    entryDate: inv.issueDate!,
    description: `Invoice ${inv.number}`,
    sourceType: 'invoice',
    sourceId: inv.id,
    idempotencyKey: `invoice:${inv.id}`,
    postedBy: actorId,
    lines: [
      { account: { key: 'accounts_receivable' }, debit: total, customerId: inv.customerId, orderId: inv.orderId },
      { account: { key: 'event_revenue' }, credit: total - tax, customerId: inv.customerId, orderId: inv.orderId },
      { account: { key: 'tax_payable' }, credit: tax, customerId: inv.customerId, orderId: inv.orderId },
    ],
  });
}

/** Apply `amount` of a payment to an invoice: allocation row + invoice paid amount + status. */
async function applyToInvoice(tx: Tx, paymentId: string, invoiceId: string, amount: Fils, actorId: string, customerId: string) {
  const [inv] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).for('update');
  if (!inv || inv.customerId !== customerId || inv.kind !== 'invoice') throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'invoiceId', code: 'invalid' }]);
  if (!['issued', 'partially_paid'].includes(inv.status)) throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { status: inv.status });
  if (amount > outstanding(inv)) throw new ApiError(409, 'OVERPAYMENT', { outstanding: s(outstanding(inv)), amount: s(amount) });
  const [a] = await tx.insert(paymentAllocations).values({ paymentId, invoiceId, amount: s(amount), createdBy: actorId }).returning();
  const [updated] = await tx.update(invoices).set({ amountPaid: s(m(inv.amountPaid) + amount), updatedAt: new Date() }).where(eq(invoices.id, invoiceId)).returning();
  const current = await refreshInvoiceStatus(tx, updated!);
  return Object.assign(a!, { invoice: current });
}

async function resolveCashBank(tx: Tx, methodId: string, cashBankAccountId?: string) {
  // ONE round trip (Step 2): the method and the cash/bank account it resolves to (explicit or the method's default).
  const [row] = await tx
    .select({ pm: paymentMethods, cb: cashBankAccounts })
    .from(paymentMethods)
    .leftJoin(cashBankAccounts, cashBankAccountId ? eq(cashBankAccounts.id, cashBankAccountId) : eq(cashBankAccounts.id, paymentMethods.defaultCashBankAccountId))
    .where(eq(paymentMethods.id, methodId));
  if (!row || !row.pm.isActive) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'paymentMethodId', code: 'invalid' }]);
  if (!cashBankAccountId && !row.pm.defaultCashBankAccountId) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'cashBankAccountId', code: 'required' }]);
  if (!row.cb || !row.cb.isActive) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'cashBankAccountId', code: 'invalid' }]);
  return row.cb;
}

async function rejectDuplicateReference(tx: Tx, methodId: string, reference: string | undefined, table: 'payments' | 'supplier_payments') {
  if (!reference) return;
  const rows = table === 'payments'
    ? await tx.select({ id: payments.id }).from(payments).where(and(eq(payments.paymentMethodId, methodId), eq(payments.reference, reference), eq(payments.status, 'posted')))
    : await tx.select({ id: supplierPayments.id }).from(supplierPayments).where(and(eq(supplierPayments.paymentMethodId, methodId), eq(supplierPayments.reference, reference), eq(supplierPayments.status, 'posted')));
  if (rows.length) throw new ApiError(409, 'DUPLICATE_PAYMENT_REFERENCE', { reference });
}

const AGING = (days: number) => (days <= 0 ? 'current' : days <= 30 ? 'd1_30' : days <= 60 ? 'd31_60' : days <= 90 ? 'd61_90' : 'd90_plus');
const daysPast = (due: string | null, today: string) => (due ? Math.floor((Date.parse(today) - Date.parse(due)) / 86_400_000) : 0);

export async function receivablesAging(db: Pick<Database, 'select'>, asOf = businessDate(new Date())) {
  const rows = await db.select({ i: invoices, name: customers.fullName }).from(invoices).innerJoin(customers, eq(customers.id, invoices.customerId)).where(and(eq(invoices.kind, 'invoice'), inArray(invoices.status, ['issued', 'partially_paid']))).orderBy(asc(invoices.dueDate));
  const buckets = { current: 0n, d1_30: 0n, d31_60: 0n, d61_90: 0n, d90_plus: 0n };
  const items = rows.map(({ i, name }) => {
    const days = daysPast(i.dueDate, asOf);
    const b = AGING(days);
    buckets[b] += outstanding(i);
    return { invoiceId: i.id, number: i.number, customerId: i.customerId, customerName: name, orderId: i.orderId, dueDate: i.dueDate, total: i.total, outstanding: s(outstanding(i)), daysOverdue: Math.max(0, days), bucket: b };
  });
  return { asOf, items, buckets: Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, s(v)])), total: s(Object.values(buckets).reduce((a, b) => a + b, 0n)) };
}

export async function payablesAging(db: Pick<Database, 'select'>, asOf = businessDate(new Date())) {
  const rows = await db.select({ i: supplierInvoices, name: suppliers.name }).from(supplierInvoices).innerJoin(suppliers, eq(suppliers.id, supplierInvoices.supplierId)).where(inArray(supplierInvoices.status, ['posted', 'partially_paid'])).orderBy(asc(supplierInvoices.dueDate));
  const buckets = { current: 0n, d1_30: 0n, d31_60: 0n, d61_90: 0n, d90_plus: 0n };
  const items = rows.map(({ i, name }) => {
    const left = m(i.total) - m(i.amountPaid) - m(i.amountCredited);
    const days = daysPast(i.dueDate, asOf);
    buckets[AGING(days)] += left;
    return { supplierInvoiceId: i.id, number: i.number, supplierInvoiceNumber: i.supplierInvoiceNumber, supplierId: i.supplierId, supplierName: name, dueDate: i.dueDate, total: i.total, outstanding: s(left), daysOverdue: Math.max(0, days), bucket: AGING(days) };
  });
  return { asOf, items, buckets: Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, s(v)])), total: s(Object.values(buckets).reduce((a, b) => a + b, 0n)) };
}

// Write-off executes only when a DIFFERENT person with receivables.write_off.approve grants it.
registerApprovalExecutor('receivable_write_off', async (c, tx, approval) => {
  const [wo] = await tx.select().from(receivableWriteOffs).where(eq(receivableWriteOffs.approvalRequestId, approval.id)).for('update');
  if (!wo || wo.postedAt) return;
  const [inv] = await tx.select().from(invoices).where(eq(invoices.id, wo.invoiceId)).for('update');
  if (!inv) throw notFound();
  const amount = m(wo.amount);
  if (amount > outstanding(inv)) throw new ApiError(409, 'OVER_ALLOCATION', { outstanding: s(outstanding(inv)) });
  await postJournal(tx, { description: `Write-off ${inv.number}: ${wo.reason}`, sourceType: 'receivable_write_off', sourceId: wo.id, idempotencyKey: `write_off:${wo.id}`, postedBy: c.get('auth').user.id, lines: [{ account: { key: 'bad_debt_expense' }, debit: amount, customerId: inv.customerId, orderId: inv.orderId }, { account: { key: 'accounts_receivable' }, credit: amount, customerId: inv.customerId, orderId: inv.orderId }] });
  await tx.update(invoices).set({ amountWrittenOff: s(m(inv.amountWrittenOff) + amount), updatedAt: new Date() }).where(eq(invoices.id, inv.id));
  await tx.update(receivableWriteOffs).set({ postedAt: new Date(), postedBy: c.get('auth').user.id }).where(eq(receivableWriteOffs.id, wo.id));
  await refreshInvoiceStatus(tx, inv.id);
  await audit(c, { action: 'receivable.written_off', entityType: 'invoice', entityId: inv.id, summary: wo.reason, metadata: { amount: wo.amount, number: inv.number } }, tx);
});

export function registerBillingRoutes(app: Hono<AppEnv>) {
  route(app, 'GET', '/api/payment-methods', perm('payments.view'), async (c) => {
    const db = c.get('db');
    return c.json({ methods: await db.select().from(paymentMethods).orderBy(asc(paymentMethods.sortOrder)), cashBankAccounts: await db.select().from(cashBankAccounts).orderBy(asc(cashBankAccounts.code)) });
  });

  // ───────────── Invoices ─────────────
  route(app, 'GET', '/api/invoices', perm('invoices.view'), async (c) => {
    const q = parseValue(paginationSchema.extend({ status: z.string().max(30).optional(), customerId: z.uuid().optional(), orderId: z.uuid().optional() }), c.req.query());
    const db = c.get('db');
    const where = and(q.status ? eq(invoices.status, q.status as never) : undefined, q.customerId ? eq(invoices.customerId, q.customerId) : undefined, q.orderId ? eq(invoices.orderId, q.orderId) : undefined);
    const rows = await db.select({ i: invoices, customerName: customers.fullName, orderRef: orders.reference }).from(invoices).innerJoin(customers, eq(customers.id, invoices.customerId)).leftJoin(orders, eq(orders.id, invoices.orderId)).where(where).orderBy(desc(invoices.createdAt)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);
    const [{ total }] = (await db.select({ total: sql<number>`count(*)::int` }).from(invoices).where(where)) as [{ total: number }];
    return c.json({ items: rows.map((r) => ({ ...r.i, customerName: r.customerName, orderReference: r.orderRef, outstanding: s(outstanding(r.i)) })), page: q.page, pageSize: q.pageSize, total });
  });
  route(app, 'GET', '/api/invoices/:id', perm('invoices.view'), async (c) => c.json({ invoice: await invoiceDto(c.get('db'), uuidParam(c, 'id')) }));

  /**
   * Printable invoice / credit note (same style as the quotation). Figures are exactly the stored document.
   * E-invoicing (JoFotara) fields are returned as explicit placeholders until the accountant specifies them —
   * the system never invents a tax number, UUID or QR code.
   */
  route(app, 'GET', '/api/invoices/:id/document', perm('invoices.print'), async (c) => {
    const id = uuidParam(c, 'id');
    const db = c.get('db');
    const original = alias(invoices, 'original_invoice');
    const [row] = await db
      .select({ i: invoices, cu: { code: customers.code, fullName: customers.fullName, companyName: customers.companyName, city: customers.city }, orderRef: orders.reference, eventDate: events.eventDate, originalNumber: original.number })
      .from(invoices)
      .innerJoin(customers, eq(customers.id, invoices.customerId))
      .leftJoin(orders, eq(orders.id, invoices.orderId))
      .leftJoin(events, eq(events.orderId, invoices.orderId))
      .leftJoin(original, eq(original.id, invoices.originalInvoiceId))
      .where(eq(invoices.id, id));
    if (!row) throw notFound();
    const lines = await db.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, id)).orderBy(asc(invoiceLines.sortOrder));
    const st = await getSettings(db);
    const i = row.i;
    return c.json({
      document: {
        id: i.id,
        kind: i.kind,
        status: i.status,
        isDraft: i.status === 'draft',
        number: i.number,
        issueDate: i.issueDate,
        dueDate: i.dueDate,
        currency: i.currency,
        pricesIncludeTax: i.pricesIncludeTax,
        subtotal: i.subtotal,
        discountAmount: i.discountAmount,
        taxAmount: i.taxAmount,
        total: i.total,
        amountPaid: i.amountPaid,
        amountCredited: i.amountCredited,
        amountWrittenOff: i.amountWrittenOff,
        outstanding: s(outstanding(i)),
        notes: i.notes,
        orderReference: row.orderRef,
        eventDate: row.eventDate,
        originalInvoiceNumber: row.originalNumber,
        customer: row.cu,
        company: { nameAr: st['company.name_ar'], nameEn: st['company.name_en'], phone: st['company.phone'], email: st['company.email'], addressAr: st['company.address_ar'], addressEn: st['company.address_en'] },
        lines: lines.map((l) => ({ descriptionAr: l.descriptionAr, descriptionEn: l.descriptionEn, quantity: l.quantity, unitPrice: l.unitPrice, discountAmount: l.discountAmount, taxAmount: l.taxAmount, lineTotal: l.lineTotal })),
        eInvoicing: { status: 'not_configured', sellerTaxNumber: null, jofotaraUuid: null, qrPayload: null },
      },
    });
  });

  route(app, 'POST', '/api/orders/:id/invoice', perm('invoices.create'), async (c) => {
    const orderId = uuidParam(c, 'id');
    const id = await c.get('db').transaction(async (tx) => {
      const order = await lockOrder(tx, orderId);
      const existing = await tx.select({ id: invoices.id }).from(invoices).where(and(eq(invoices.orderId, orderId), eq(invoices.kind, 'invoice'), ne(invoices.status, 'cancelled')));
      if (existing.length) throw new ApiError(409, 'INVOICE_EXISTS', { invoiceId: existing[0]!.id });
      const [qv] = await tx.select({ v: quotationVersions }).from(quotationVersions).innerJoin(quotations, eq(quotations.id, quotationVersions.quotationId)).where(and(eq(quotations.orderId, orderId), eq(quotationVersions.status, 'accepted'))).orderBy(desc(quotationVersions.acceptedAt)).limit(1);
      if (!qv) throw new ApiError(409, 'NO_ACCEPTED_QUOTATION');
      const content = qv.v.contentSnapshot as { lines: { labelAr: string; labelEn: string; quantity: string | number; unitPrice: string; total: string }[] };
      const number = await nextNumber(tx, { key: 'invoice_draft', prefix: 'DRF', yearly: true });
      const [inv] = await tx.insert(invoices).values({ number, orderId, customerId: order.customerId, status: 'draft', pricesIncludeTax: qv.v.pricesIncludeTax, subtotal: qv.v.subtotal, discountAmount: qv.v.discountAmount, taxAmount: qv.v.taxAmount, total: qv.v.total, createdBy: c.get('auth').user.id, notes: `Quotation version ${qv.v.version}` }).returning();
      if (content.lines?.length) await tx.insert(invoiceLines).values(content.lines.map((l, i) => ({ invoiceId: inv!.id, sortOrder: i, descriptionAr: l.labelAr, descriptionEn: l.labelEn, quantity: String(l.quantity), unitPrice: l.unitPrice, lineTotal: l.total })));
      await audit(c, { action: 'invoice.created', entityType: 'invoice', entityId: inv!.id, metadata: { orderId, total: inv!.total, fromQuotationVersion: qv.v.id } }, tx);
      return inv!.id;
    });
    return c.json({ invoice: await invoiceDto(c.get('db'), id) }, 201);
  });

  route(app, 'POST', '/api/invoices', perm('invoices.create'), async (c) => {
    const input = await parseJson(c, manualInvoiceSchema);
    const id = await c.get('db').transaction(async (tx) => {
      const rateIds = [...new Set(input.lines.map((l) => l.taxRateId).filter((x): x is string => !!x))];
      const rates = rateIds.length ? await tx.select().from(taxRates).where(inArray(taxRates.id, rateIds)) : [];
      let subtotal = 0n;
      let tax = 0n;
      const lines = input.lines.map((l, i) => {
        const lineTotal = (m(l.unitPrice) * parseQty(l.quantity) + 5000n) / 10000n; // qty has 4 dp
        const rate = rates.find((r) => r.id === l.taxRateId);
        const t = rate ? percentOf(lineTotal, rate.ratePercent) : 0n;
        subtotal += lineTotal;
        tax += t;
        return { sortOrder: i, descriptionAr: l.descriptionAr, descriptionEn: l.descriptionEn, quantity: l.quantity, unitPrice: l.unitPrice, taxRateId: l.taxRateId ?? null, taxAmount: s(t), lineTotal: s(lineTotal) };
      });
      const number = await nextNumber(tx, { key: 'invoice_draft', prefix: 'DRF', yearly: true });
      const [inv] = await tx.insert(invoices).values({ number, orderId: input.orderId ?? null, customerId: input.customerId, status: 'draft', subtotal: s(subtotal), taxAmount: s(tax), total: s(subtotal + tax), notes: input.notes ?? null, createdBy: c.get('auth').user.id }).returning();
      await tx.insert(invoiceLines).values(lines.map((l) => ({ ...l, invoiceId: inv!.id })));
      await audit(c, { action: 'invoice.created', entityType: 'invoice', entityId: inv!.id, metadata: { total: inv!.total, manual: true } }, tx);
      return inv!.id;
    });
    return c.json({ invoice: await invoiceDto(c.get('db'), id) }, 201);
  });

  route(app, 'POST', '/api/invoices/:id/issue', perm('invoices.issue'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, issueInvoiceSchema);
    const settings = await getSettings(c.get('db'));
    await c.get('db').transaction(async (tx) => {
      const [inv] = await tx.select().from(invoices).where(eq(invoices.id, id)).for('update');
      if (!inv) throw notFound();
      if (inv.status !== 'draft' || inv.kind !== 'invoice') throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { status: inv.status });
      if (inv.orderId) {
        const [o] = await tx.select({ s: orders.operationalStatus }).from(orders).where(eq(orders.id, inv.orderId));
        if (!o || !SERVICE_DONE.includes(o.s)) throw new ApiError(409, 'SERVICE_NOT_COMPLETED', { status: o?.s });
      }
      const issueDate = input.issueDate ?? businessDate(new Date());
      const number = await nextNumber(tx, { key: 'invoice', prefix: settings['finance.invoice_prefix'], yearly: true });
      const [updated] = await tx.update(invoices).set({ number, status: 'issued', issueDate, dueDate: input.dueDate ?? addDays(issueDate, settings['finance.invoice_due_days']), issuedAt: new Date(), issuedBy: c.get('auth').user.id, updatedAt: new Date() }).where(eq(invoices.id, id)).returning();
      await postInvoiceJournal(tx, updated!, c.get('auth').user.id);
      if (updated!.orderId) await refreshOrderFinancialStatus(tx, updated!.orderId);
      await audit(c, { action: 'invoice.issued', entityType: 'invoice', entityId: id, metadata: { number, total: updated!.total } }, tx);
    });
    return c.json({ invoice: await invoiceDto(c.get('db'), id) });
  });

  route(app, 'POST', '/api/invoices/:id/cancel', perm('invoices.create'), async (c) => {
    const id = uuidParam(c, 'id');
    const { reason } = await parseJson(c, reasonSchema);
    await c.get('db').transaction(async (tx) => {
      const [inv] = await tx.select().from(invoices).where(eq(invoices.id, id)).for('update');
      if (!inv) throw notFound();
      // Issued invoices are never cancelled — they are corrected with a credit note.
      if (inv.status !== 'draft') throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { status: inv.status });
      await tx.update(invoices).set({ status: 'cancelled', updatedAt: new Date() }).where(eq(invoices.id, id));
      await audit(c, { action: 'invoice.cancelled', entityType: 'invoice', entityId: id, summary: reason }, tx);
    });
    return c.json({ invoice: await invoiceDto(c.get('db'), id) });
  });

  route(app, 'POST', '/api/invoices/:id/credit-note', perm('invoices.credit_note'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, creditNoteSchema);
    const cnId = await c.get('db').transaction(async (tx) => {
      const [inv] = await tx.select().from(invoices).where(eq(invoices.id, id)).for('update');
      if (!inv) throw notFound();
      if (inv.kind !== 'invoice' || !['issued', 'partially_paid'].includes(inv.status)) throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { status: inv.status });
      const amount = m(input.amount);
      if (amount <= 0n || amount > outstanding(inv)) throw new ApiError(409, 'OVER_ALLOCATION', { outstanding: s(outstanding(inv)) });
      const tax = m(inv.total) > 0n ? mulRatio(amount, m(inv.taxAmount), m(inv.total)) : 0n;
      const issueDate = input.issueDate ?? businessDate(new Date());
      const number = await nextNumber(tx, { key: 'credit_note', prefix: 'CN', yearly: true });
      const [cn] = await tx.insert(invoices).values({ number, kind: 'credit_note', originalInvoiceId: inv.id, orderId: inv.orderId, customerId: inv.customerId, status: 'issued', issueDate, subtotal: s(amount - tax), taxAmount: s(tax), total: s(amount), notes: input.reason, issuedAt: new Date(), issuedBy: c.get('auth').user.id, createdBy: c.get('auth').user.id }).returning();
      await tx.insert(invoiceLines).values({ invoiceId: cn!.id, descriptionAr: input.reason, descriptionEn: input.reason, quantity: '1', unitPrice: s(amount - tax), taxAmount: s(tax), lineTotal: s(amount - tax) });
      await postJournal(tx, { entryDate: issueDate, description: `Credit note ${number} for ${inv.number}: ${input.reason}`, sourceType: 'credit_note', sourceId: cn!.id, idempotencyKey: `credit_note:${cn!.id}`, postedBy: c.get('auth').user.id, lines: [
        { account: { key: 'event_revenue' }, debit: amount - tax, customerId: inv.customerId, orderId: inv.orderId },
        { account: { key: 'tax_payable' }, debit: tax, customerId: inv.customerId, orderId: inv.orderId },
        { account: { key: 'accounts_receivable' }, credit: amount, customerId: inv.customerId, orderId: inv.orderId },
      ] }, { knownNew: true });
      await tx.update(invoices).set({ amountCredited: s(m(inv.amountCredited) + amount), updatedAt: new Date() }).where(eq(invoices.id, inv.id));
      await refreshInvoiceStatus(tx, inv.id);
      await audit(c, { action: 'invoice.credit_note', entityType: 'invoice', entityId: inv.id, summary: input.reason, metadata: { creditNote: number, amount: s(amount) } }, tx);
      return cn!.id;
    });
    return c.json({ creditNote: await invoiceDto(c.get('db'), cnId), invoice: await invoiceDto(c.get('db'), id) }, 201);
  });

  // ───────────── Payments, deposits, allocations, refunds ─────────────
  route(app, 'GET', '/api/payments', perm('payments.view'), async (c) => {
    const q = parseValue(paginationSchema.extend({ customerId: z.uuid().optional(), orderId: z.uuid().optional() }), c.req.query());
    const db = c.get('db');
    const where = and(q.customerId ? eq(payments.customerId, q.customerId) : undefined, q.orderId ? eq(payments.orderId, q.orderId) : undefined);
    const rows = await db.select({ p: payments, customerName: customers.fullName, methodAr: paymentMethods.nameAr, methodEn: paymentMethods.nameEn, by: users.fullName }).from(payments).innerJoin(customers, eq(customers.id, payments.customerId)).innerJoin(paymentMethods, eq(paymentMethods.id, payments.paymentMethodId)).leftJoin(users, eq(users.id, payments.createdBy)).where(where).orderBy(desc(payments.createdAt)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);
    const [{ total }] = (await db.select({ total: sql<number>`count(*)::int` }).from(payments).where(where)) as [{ total: number }];
    return c.json({ items: rows.map((r) => ({ ...r.p, customerName: r.customerName, methodAr: r.methodAr, methodEn: r.methodEn, createdByName: r.by })), page: q.page, pageSize: q.pageSize, total });
  });

  route(app, 'POST', '/api/payments', perm('payments.record'), async (c) => {
    const input = await parseJson(c, paymentSchema);
    const actorId = c.get('auth').user.id;
    const out = await c.get('db').transaction((tx) =>
      once(tx, 'payment', input.idempotencyKey, actorId, { path: c.req.path, body: input }, async () => {
        const amount = m(input.amount);
        if (amount <= 0n) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'amount', code: 'positive' }]);
        const allocTotal = input.allocations.reduce((a, x) => a + m(x.amount), 0n);
        if (input.kind === 'payment' && allocTotal !== amount) throw new ApiError(400, 'OVER_ALLOCATION', { amount: s(amount), allocated: s(allocTotal) });
        if (input.kind === 'deposit' && input.allocations.length) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'allocations', code: 'deposits_are_unapplied' }]);
        await rejectDuplicateReference(tx, input.paymentMethodId, input.reference, 'payments');
        const cb = await resolveCashBank(tx, input.paymentMethodId, input.cashBankAccountId);
        const number = await nextNumber(tx, { key: 'payment', prefix: input.kind === 'deposit' ? 'DEP' : 'RCP', yearly: true });
        const receivedAt = input.receivedAt ? new Date(input.receivedAt) : new Date();
        const [p] = await tx.insert(payments).values({ number, kind: input.kind, customerId: input.customerId, orderId: input.orderId ?? null, paymentMethodId: input.paymentMethodId, cashBankAccountId: cb.id, amount: s(amount), receivedAt, reference: input.reference ?? null, notes: input.notes ?? null, idempotencyKey: `payment:${input.idempotencyKey}`, createdBy: actorId }).returning();
        await postJournal(tx, { entryDate: businessDate(receivedAt), description: `${input.kind === 'deposit' ? 'Deposit' : 'Receipt'} ${number}`, sourceType: `payment:${input.kind}`, sourceId: p!.id, idempotencyKey: `payment:${p!.id}`, postedBy: actorId, lines: [
          { account: { id: cb.accountId }, debit: amount, customerId: input.customerId, orderId: input.orderId ?? null },
          { account: { key: input.kind === 'deposit' ? 'customer_deposits' : 'accounts_receivable' }, credit: amount, customerId: input.customerId, orderId: input.orderId ?? null },
        ] }, { knownNew: true });
        for (const a of input.allocations) await applyToInvoice(tx, p!.id, a.invoiceId, m(a.amount), actorId, input.customerId);
        if (input.orderId) await refreshOrderFinancialStatus(tx, input.orderId);
        await audit(c, { action: `payment.${input.kind}_recorded`, entityType: 'payment', entityId: p!.id, metadata: { number, amount: s(amount), method: input.paymentMethodId, allocations: input.allocations.length } }, tx);
        return { paymentId: p!.id, number };
      }),
    );
    return c.json({ ...out.result, replay: out.replay }, out.replay ? 200 : 201);
  });

  /** Apply an unapplied deposit to an issued invoice: Dr customer advances / Cr receivables. */
  route(app, 'POST', '/api/payments/:id/allocate', perm('payments.record'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, allocateSchema);
    await c.get('db').transaction(async (tx) => {
      const [p] = await tx.select().from(payments).where(eq(payments.id, id)).for('update');
      if (!p) throw notFound();
      if (p.kind !== 'deposit' || p.status !== 'posted') throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { kind: p.kind, status: p.status });
      const [used] = await tx.select({ t: sql<string>`coalesce(sum(${paymentAllocations.amount}), 0)` }).from(paymentAllocations).where(eq(paymentAllocations.paymentId, id));
      const amount = m(input.amount);
      const free = m(p.amount) - m(String(used?.t ?? '0'));
      if (amount <= 0n || amount > free) throw new ApiError(409, 'INSUFFICIENT_DEPOSIT', { available: s(free) });
      if (amount > (await depositBalance(tx, p.customerId))) throw new ApiError(409, 'INSUFFICIENT_DEPOSIT');
      const a = await applyToInvoice(tx, id, input.invoiceId, amount, c.get('auth').user.id, p.customerId);
      const inv = a.invoice;
      await postJournal(tx, { description: `Deposit ${p.number} applied to ${inv!.number}`, sourceType: 'payment_allocation', sourceId: a.id, idempotencyKey: `allocation:${a.id}`, postedBy: c.get('auth').user.id, lines: [
        { account: { key: 'customer_deposits' }, debit: amount, customerId: p.customerId, orderId: inv!.orderId },
        { account: { key: 'accounts_receivable' }, credit: amount, customerId: p.customerId, orderId: inv!.orderId },
      ] }, { knownNew: true });
      await audit(c, { action: 'payment.deposit_applied', entityType: 'payment', entityId: id, metadata: { invoice: inv!.number, amount: s(amount) } }, tx);
    });
    return c.json({ invoice: await invoiceDto(c.get('db'), input.invoiceId) });
  });

  route(app, 'POST', '/api/refunds', perm('payments.refund'), async (c) => {
    const input = await parseJson(c, refundSchema);
    const actorId = c.get('auth').user.id;
    const out = await c.get('db').transaction((tx) =>
      once(tx, 'refund', input.idempotencyKey, actorId, { path: c.req.path, body: input }, async () => {
        const amount = m(input.amount);
        const [cust] = await tx.select().from(customers).where(eq(customers.id, input.customerId)).for('update');
        if (!cust) throw notFound();
        const available = await depositBalance(tx, input.customerId);
        if (amount <= 0n || amount > available) throw new ApiError(409, 'INSUFFICIENT_DEPOSIT', { available: s(available) });
        const cb = await resolveCashBank(tx, input.paymentMethodId, input.cashBankAccountId);
        const number = await nextNumber(tx, { key: 'refund', prefix: 'RFD', yearly: true });
        const [p] = await tx.insert(payments).values({ number, kind: 'refund', customerId: input.customerId, orderId: input.orderId ?? null, paymentMethodId: input.paymentMethodId, cashBankAccountId: cb.id, amount: s(amount), receivedAt: new Date(), reference: input.reference ?? null, notes: input.reason, idempotencyKey: `refund:${input.idempotencyKey}`, createdBy: actorId }).returning();
        await postJournal(tx, { description: `Refund ${number}: ${input.reason}`, sourceType: 'payment:refund', sourceId: p!.id, idempotencyKey: `payment:${p!.id}`, postedBy: actorId, lines: [
          { account: { key: 'customer_deposits' }, debit: amount, customerId: input.customerId, orderId: input.orderId ?? null },
          { account: { id: cb.accountId }, credit: amount, customerId: input.customerId, orderId: input.orderId ?? null },
        ] }, { knownNew: true });
        if (input.orderId) await refreshOrderFinancialStatus(tx, input.orderId);
        await audit(c, { action: 'payment.refunded', entityType: 'payment', entityId: p!.id, summary: input.reason, metadata: { number, amount: s(amount) } }, tx);
        return { paymentId: p!.id, number };
      }),
    );
    return c.json({ ...out.result, replay: out.replay }, out.replay ? 200 : 201);
  });

  /** Correction of a wrongly recorded payment: reverses its journal (and its allocations) — never deletes. */
  route(app, 'POST', '/api/payments/:id/reverse', perm('accounting.journal.reverse'), async (c) => {
    const id = uuidParam(c, 'id');
    const { reason } = await parseJson(c, reasonSchema);
    const actorId = c.get('auth').user.id;
    await c.get('db').transaction(async (tx) => {
      const [p] = await tx.select().from(payments).where(eq(payments.id, id)).for('update');
      if (!p) throw notFound();
      if (p.status !== 'posted') throw new ApiError(409, 'ALREADY_REVERSED');
      const allocs = await tx.select().from(paymentAllocations).where(eq(paymentAllocations.paymentId, id));
      if (p.kind === 'deposit') {
        // Part of this deposit may already have been refunded: reversing must not leave negative advances.
        const unapplied = m(p.amount) - allocs.reduce((a, x) => a + m(x.amount), 0n);
        if (unapplied > (await depositBalance(tx, p.customerId))) throw new ApiError(409, 'INSUFFICIENT_DEPOSIT');
      }
      for (const a of allocs) {
        const [inv] = await tx.select().from(invoices).where(eq(invoices.id, a.invoiceId)).for('update');
        await tx.update(invoices).set({ amountPaid: s(m(inv!.amountPaid) - m(a.amount)), updatedAt: new Date() }).where(eq(invoices.id, a.invoiceId));
        const je = await journalFor(tx, `allocation:${a.id}`);
        if (je) await reverseJournal(tx, je.id, reason, actorId);
        await refreshInvoiceStatus(tx, a.invoiceId);
      }
      const je = await journalFor(tx, `payment:${p.id}`);
      if (je) await reverseJournal(tx, je.id, reason, actorId);
      await tx.update(payments).set({ status: 'reversed' }).where(eq(payments.id, id));
      if (p.orderId) await refreshOrderFinancialStatus(tx, p.orderId);
      await audit(c, { action: 'payment.reversed', entityType: 'payment', entityId: id, summary: reason, metadata: { number: p.number, amount: p.amount } }, tx);
    });
    return c.json({ ok: true });
  });

  // ───────────── Receivables & collections ─────────────
  route(app, 'GET', '/api/receivables', perm('receivables.view'), async (c) => c.json(await receivablesAging(c.get('db'))));
  route(app, 'GET', '/api/customers/:id/balance', perm('receivables.view'), async (c) => {
    const id = uuidParam(c, 'id');
    const db = c.get('db');
    const invs = await db.select().from(invoices).where(and(eq(invoices.customerId, id), eq(invoices.kind, 'invoice'), inArray(invoices.status, ['issued', 'partially_paid'])));
    const followUps = await db.select({ f: receivableFollowUps, by: users.fullName }).from(receivableFollowUps).leftJoin(users, eq(users.id, receivableFollowUps.userId)).where(eq(receivableFollowUps.customerId, id)).orderBy(desc(receivableFollowUps.createdAt)).limit(50);
    return c.json({ outstanding: s(invs.reduce((a, i) => a + outstanding(i), 0n)), deposits: s(await depositBalance(db as unknown as Tx, id)), followUps: followUps.map((f) => ({ ...f.f, userName: f.by })) });
  });
  route(app, 'POST', '/api/receivables/follow-ups', perm('receivables.collect'), async (c) => {
    const input = await parseJson(c, followUpSchema);
    const [row] = await c.get('db').insert(receivableFollowUps).values({ customerId: input.customerId, invoiceId: input.invoiceId ?? null, note: input.note, promisedAmount: input.promisedAmount ?? null, nextFollowUpAt: input.nextFollowUpAt ? new Date(input.nextFollowUpAt) : null, userId: c.get('auth').user.id }).returning();
    await audit(c, { action: 'receivable.follow_up', entityType: 'customer', entityId: input.customerId, metadata: { invoiceId: input.invoiceId ?? null } });
    return c.json({ item: row }, 201);
  });
  route(app, 'POST', '/api/receivables/write-offs', perm('receivables.write_off.request'), async (c) => {
    const input = await parseJson(c, writeOffRequestSchema);
    const approval = await c.get('db').transaction(async (tx) => {
      const [inv] = await tx.select().from(invoices).where(eq(invoices.id, input.invoiceId)).for('update');
      if (!inv) throw notFound();
      if (inv.kind !== 'invoice' || !['issued', 'partially_paid'].includes(inv.status)) throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { status: inv.status });
      if (m(input.amount) <= 0n || m(input.amount) > outstanding(inv)) throw new ApiError(409, 'OVER_ALLOCATION', { outstanding: s(outstanding(inv)) });
      const a = await createApproval(c, tx, { requestType: 'receivable_write_off', entityType: 'invoice', entityId: inv.id, requiredPermission: 'receivables.write_off.approve', reason: input.reason, payload: { invoice: inv.number, amount: input.amount } });
      await tx.insert(receivableWriteOffs).values({ invoiceId: inv.id, amount: input.amount, reason: input.reason, approvalRequestId: a.id });
      return a;
    });
    return c.json({ approval }, 202);
  });

  // ───────────── Payables & supplier payments ─────────────
  route(app, 'GET', '/api/payables', perm('payables.view'), async (c) => c.json(await payablesAging(c.get('db'))));
  route(app, 'GET', '/api/supplier-payments', perm('payables.view'), async (c) => {
    const rows = await c.get('db').select({ p: supplierPayments, supplierName: suppliers.name }).from(supplierPayments).innerJoin(suppliers, eq(suppliers.id, supplierPayments.supplierId)).orderBy(desc(supplierPayments.createdAt)).limit(200);
    return c.json({ items: rows.map((r) => ({ ...r.p, supplierName: r.supplierName })) });
  });
  route(app, 'POST', '/api/supplier-payments', perm('payables.pay'), async (c) => {
    const input = await parseJson(c, supplierPaymentSchema);
    const actorId = c.get('auth').user.id;
    const out = await c.get('db').transaction((tx) =>
      once(tx, 'supplier_payment', input.idempotencyKey, actorId, { path: c.req.path, body: input }, async () => {
        const amount = m(input.amount);
        const allocTotal = input.allocations.reduce((a, x) => a + m(x.amount), 0n);
        if (amount <= 0n || allocTotal !== amount) throw new ApiError(400, 'OVER_ALLOCATION', { amount: s(amount), allocated: s(allocTotal) });
        await rejectDuplicateReference(tx, input.paymentMethodId, input.reference, 'supplier_payments');
        const cb = await resolveCashBank(tx, input.paymentMethodId, input.cashBankAccountId);
        const number = await nextNumber(tx, { key: 'supplier_payment', prefix: 'SPY', yearly: true });
        const paidOn = input.paidOn ?? businessDate(new Date());
        const [p] = await tx.insert(supplierPayments).values({ number, supplierId: input.supplierId, paymentMethodId: input.paymentMethodId, cashBankAccountId: cb.id, amount: s(amount), paidOn, reference: input.reference ?? null, idempotencyKey: `supplier_payment:${input.idempotencyKey}`, createdBy: actorId }).returning();
        for (const a of input.allocations) {
          const [si] = await tx.select().from(supplierInvoices).where(eq(supplierInvoices.id, a.supplierInvoiceId)).for('update');
          if (!si || si.supplierId !== input.supplierId || !['posted', 'partially_paid'].includes(si.status)) throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { supplierInvoiceId: a.supplierInvoiceId });
          const left = m(si.total) - m(si.amountPaid) - m(si.amountCredited);
          if (m(a.amount) > left) throw new ApiError(409, 'OVERPAYMENT', { outstanding: s(left) });
          await tx.insert(supplierPaymentAllocations).values({ supplierPaymentId: p!.id, supplierInvoiceId: si.id, amount: a.amount });
          const paid = m(si.amountPaid) + m(a.amount);
          await tx.update(supplierInvoices).set({ amountPaid: s(paid), status: paid + m(si.amountCredited) >= m(si.total) ? 'paid' : 'partially_paid' }).where(eq(supplierInvoices.id, si.id));
        }
        await postJournal(tx, { entryDate: paidOn, description: `Supplier payment ${number}`, sourceType: 'supplier_payment', sourceId: p!.id, idempotencyKey: `supplier_payment:${p!.id}`, postedBy: actorId, lines: [
          { account: { key: 'accounts_payable' }, debit: amount, supplierId: input.supplierId },
          { account: { id: cb.accountId }, credit: amount, supplierId: input.supplierId },
        ] }, { knownNew: true });
        await audit(c, { action: 'supplier_payment.recorded', entityType: 'supplier_payment', entityId: p!.id, metadata: { number, amount: s(amount) } }, tx);
        return { supplierPaymentId: p!.id, number };
      }),
    );
    return c.json({ ...out.result, replay: out.replay }, out.replay ? 200 : 201);
  });

  /** Order finance panel: invoices, payments, deposit balance for one order. */
  route(app, 'GET', '/api/orders/:id/finance', perm('invoices.view'), async (c) => {
    const orderId = uuidParam(c, 'id');
    const db = c.get('db');
    const [o] = await db.select().from(orders).where(eq(orders.id, orderId));
    if (!o) throw notFound();
    const invs = await db.select().from(invoices).where(eq(invoices.orderId, orderId)).orderBy(asc(invoices.createdAt));
    const pays = hasPermission(c.get('auth').actor, 'payments.view') ? await db.select().from(payments).where(eq(payments.orderId, orderId)).orderBy(asc(payments.createdAt)) : [];
    return c.json({ financialStatus: o.financialStatus, invoices: invs.map((i) => ({ ...i, outstanding: s(outstanding(i)) })), payments: pays, depositBalance: s(await depositBalance(db as unknown as Tx, o.customerId)) });
  });

}
