import {
  accountingPeriods,
  accounts,
  cashBankAccounts,
  customers,
  invoices,
  journalEntries,
  journalEntryLines,
  orders,
  payments,
  paymentAllocations,
  postingAccountMappings,
  products,
  stockMovements,
  supplierInvoiceLines,
  supplierInvoices,
  transportationAssignments,
} from '@dj/db';
import { businessDate, mulRatio, parseMoney, toDecimalString, type Fils } from '@dj/shared';
import { and, eq, isNull, lte, gte, ne, sql } from 'drizzle-orm';
import { ApiError } from './errors';
import { locationById } from './lookups';
import { memo } from './tx-cache';
import { nextNumber } from './sequences';
import type { Tx } from './stock';

/**
 * Double-entry posting service (docs/06-accounting-posting-matrix.md).
 * - Every business event posts at most once (unique idempotency key) → retries are safe.
 * - Entries must balance and land in an OPEN period (also enforced by DB triggers at commit).
 * - Posted entries are immutable; corrections are reversal entries only.
 */
export type AccountRef = { key: string } | { id: string };
export interface PostingLine {
  account: AccountRef;
  debit?: Fils;
  credit?: Fils;
  description?: string;
  customerId?: string | null;
  supplierId?: string | null;
  orderId?: string | null;
}
export interface PostingInput {
  entryDate?: string;
  description: string;
  sourceType: string;
  sourceId?: string | null;
  idempotencyKey: string;
  lines: PostingLine[];
  postedBy: string;
  reversalOfId?: string | null;
}

type AccountInfo = { id: string; code: string; postable: boolean };
const accountCaches = new WeakMap<object, Map<string, AccountInfo>>();

/**
 * Resolves posting-role keys (mapping first, then the account's own system key) and direct account ids to accounts
 * in ONE statement, with the flags needed to validate a journal. Remembered for the rest of the transaction (Step 2).
 */
async function resolveAccounts(tx: Tx, keys: readonly string[], ids: readonly string[]) {
  let cache = accountCaches.get(tx);
  if (!cache) accountCaches.set(tx, (cache = new Map()));
  const toLoad = keys.filter((k) => !cache.has(`k:${k}`));
  const idsToLoad = ids.filter((id) => !cache.has(`i:${id}`));
  if (toLoad.length || idsToLoad.length) {
    const res = await tx.execute(sql`
      with k(key) as (select unnest(${sql.param(toLoad)}::text[]))
      select k.key, a.id, a.code, (a.is_postable and a.is_active) as postable
        from k
        left join lateral (select coalesce(
          (select m.account_id from ${postingAccountMappings} m where m.scope = 'global' and m.scope_id is null and m.role = k.key),
          (select x.id from ${accounts} x where x.system_key = k.key)) as id) r on true
        left join ${accounts} a on a.id = r.id
      union all
      select null, a.id, a.code, (a.is_postable and a.is_active) from ${accounts} a where a.id = any(${sql.param(idsToLoad)}::uuid[])`);
    for (const r of (res as unknown as { rows: { key: string | null; id: string | null; code: string; postable: boolean }[] }).rows) {
      if (!r.id) {
        if (r.key) throw new ApiError(500, 'ACCOUNT_MAPPING_MISSING', { key: r.key });
        continue;
      }
      const a = { id: r.id, code: r.code, postable: r.postable };
      cache.set(`i:${r.id}`, a);
      if (r.key) cache.set(`k:${r.key}`, a);
    }
  }
  return {
    idOf: (key: string) => cache.get(`k:${key}`)!.id,
    info: (id: string) => cache.get(`i:${id}`),
  };
}

export async function accountIdByKey(tx: Pick<Tx, 'select'>, key: string): Promise<string> {
  const [m] = await tx.select({ id: postingAccountMappings.accountId }).from(postingAccountMappings).where(and(eq(postingAccountMappings.scope, 'global'), isNull(postingAccountMappings.scopeId), eq(postingAccountMappings.role, key)));
  if (m) return m.id;
  const [a] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.systemKey, key));
  if (!a) throw new ApiError(500, 'ACCOUNT_MAPPING_MISSING', { key });
  return a.id;
}

/** Monthly periods are created on first use; a closed or locked period rejects postings. */
export async function ensureOpenPeriod(tx: Tx, entryDate: string): Promise<typeof accountingPeriods.$inferSelect> {
  const [p] = await tx.select().from(accountingPeriods).where(and(lte(accountingPeriods.startDate, entryDate), gte(accountingPeriods.endDate, entryDate)));
  if (p) {
    if (p.status !== 'open') throw new ApiError(409, 'PERIOD_CLOSED', { period: `${p.fiscalYear}-${p.periodNumber}`, status: p.status });
    return p;
  }
  const [y, m] = entryDate.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  const [created] = await tx.insert(accountingPeriods).values({ fiscalYear: y, periodNumber: m, startDate: `${y}-${mm}-01`, endDate: `${y}-${mm}-${String(last).padStart(2, '0')}` }).onConflictDoNothing().returning();
  return created ?? ensureOpenPeriod(tx, entryDate); // a new period is open; only a concurrent insert needs the re-read
}

/** Posts a balanced journal entry. Returns null when every line is zero (nothing to post). */
export async function postJournal(tx: Tx, input: PostingInput, opts: { knownNew?: boolean } = {}): Promise<{ id: string; entryNumber: string; duplicate: boolean } | null> {
  // `knownNew`: the source document was created in this same transaction, so no entry can exist for its key yet
  // (the unique index on idempotency_key still guarantees it). Saves one round trip per stock movement.
  if (!opts.knownNew) {
    const [dupe] = await tx.select().from(journalEntries).where(eq(journalEntries.idempotencyKey, input.idempotencyKey));
    if (dupe) return { id: dupe.id, entryNumber: dupe.entryNumber, duplicate: true };
  }
  const lines = input.lines.filter((l) => (l.debit ?? 0n) > 0n || (l.credit ?? 0n) > 0n);
  if (!lines.length) return null;
  for (const l of lines) if ((l.debit ?? 0n) < 0n || (l.credit ?? 0n) < 0n || ((l.debit ?? 0n) > 0n && (l.credit ?? 0n) > 0n)) throw new ApiError(400, 'ENTRY_UNBALANCED', { reason: 'one_sided_lines' });
  const dr = lines.reduce((a, l) => a + (l.debit ?? 0n), 0n);
  const cr = lines.reduce((a, l) => a + (l.credit ?? 0n), 0n);
  if (dr !== cr || lines.length < 2) throw new ApiError(400, 'ENTRY_UNBALANCED', { debit: toDecimalString(dr), credit: toDecimalString(cr) });
  const entryDate = input.entryDate ?? businessDate(new Date());
  const period = await memo(tx, `open-period:${entryDate}`, () => ensureOpenPeriod(tx, entryDate));
  // All accounts of the entry in one statement (was 2 per line + 1).
  const keys = [...new Set(lines.flatMap((l) => ('key' in l.account ? [l.account.key] : [])))];
  const directIds = [...new Set(lines.flatMap((l) => ('id' in l.account ? [l.account.id] : [])))];
  const acc = await resolveAccounts(tx, keys, directIds);
  const ids = lines.map((l) => ('id' in l.account ? l.account.id : acc.idOf(l.account.key)));
  for (const id of new Set(ids)) {
    const a = acc.info(id);
    if (!a) throw new ApiError(400, 'ACCOUNT_NOT_POSTABLE');
    if (!a.postable) throw new ApiError(400, 'ACCOUNT_NOT_POSTABLE', { code: a.code });
  }
  const entryNumber = await nextNumber(tx, { key: 'journal_entry', prefix: 'JE', yearly: true, padding: 6 });
  const [e] = await tx.insert(journalEntries).values({ entryNumber, entryDate, periodId: period.id, description: input.description, status: 'draft', sourceType: input.sourceType, sourceId: input.sourceId ?? null, idempotencyKey: input.idempotencyKey, reversalOfId: input.reversalOfId ?? null, createdBy: input.postedBy }).returning();
  await tx.insert(journalEntryLines).values(lines.map((l, i) => ({ journalEntryId: e!.id, lineNumber: i + 1, accountId: ids[i]!, debit: toDecimalString(l.debit ?? 0n), credit: toDecimalString(l.credit ?? 0n), description: l.description ?? null, customerId: l.customerId ?? null, supplierId: l.supplierId ?? null, orderId: l.orderId ?? null })));
  await tx.update(journalEntries).set({ status: 'posted', postedAt: new Date(), postedBy: input.postedBy }).where(eq(journalEntries.id, e!.id));
  return { id: e!.id, entryNumber, duplicate: false };
}

/** Correction = mirror entry linked by reversal_of_id (one reversal per entry, enforced by a unique index). */
export async function reverseJournal(tx: Tx, entryId: string, reason: string, actorId: string, entryDate?: string) {
  const [e] = await tx.select().from(journalEntries).where(eq(journalEntries.id, entryId));
  if (!e) throw new ApiError(404, 'NOT_FOUND');
  if (e.status !== 'posted') throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { status: e.status });
  if (e.reversalOfId) throw new ApiError(409, 'ALREADY_REVERSED', { reason: 'is_reversal' });
  const [already] = await tx.select({ id: journalEntries.id }).from(journalEntries).where(eq(journalEntries.reversalOfId, entryId));
  if (already) throw new ApiError(409, 'ALREADY_REVERSED');
  const lines = await tx.select().from(journalEntryLines).where(eq(journalEntryLines.journalEntryId, entryId));
  return postJournal(tx, {
    entryDate,
    description: `Reversal of ${e.entryNumber}: ${reason}`,
    sourceType: e.sourceType,
    sourceId: e.sourceId,
    idempotencyKey: `reversal:${e.id}`,
    reversalOfId: e.id,
    postedBy: actorId,
    lines: lines.map((l) => ({ account: { id: l.accountId }, debit: parseMoney(l.credit), credit: parseMoney(l.debit), description: l.description ?? undefined, customerId: l.customerId, supplierId: l.supplierId, orderId: l.orderId })),
  })!;
}

export async function journalFor(tx: Pick<Tx, 'select'>, idempotencyKey: string) {
  const [e] = await tx.select().from(journalEntries).where(eq(journalEntries.idempotencyKey, idempotencyKey));
  return e ?? null;
}

// ───────────── Stock movements → inventory accounting ─────────────
const locationAccount = (type: string) => (type === 'event_custody' ? 'event_custody' : 'inventory');
const INFLOW_CONTRA: Record<string, string> = { purchase_receipt: 'grni', opening_balance: 'opening_balance_equity', stock_adjustment: 'inventory_adjustment', stock_count_correction: 'inventory_adjustment', event_return: 'inventory_adjustment' };
const OUTFLOW_CONTRA: Record<string, string> = { consumption: 'cogs', waste: 'waste_expense', damage: 'waste_expense', supplier_return: 'grni', stock_adjustment: 'inventory_adjustment', stock_count_correction: 'inventory_adjustment', event_issuance: 'cogs' };

export async function postStockMovementJournal(tx: Tx, movement: string | typeof stockMovements.$inferSelect, postedBy: string, entryDate?: string) {
  const knownNew = typeof movement !== 'string'; // passed in by postMovement right after inserting it
  const m = typeof movement === 'string' ? (await tx.select().from(stockMovements).where(eq(stockMovements.id, movement)))[0] : movement;
  if (!m) return null;
  const amount = parseMoney(m.totalCost);
  if (amount === 0n) return null;
  const from = m.fromLocationId ? await locationById(tx, m.fromLocationId) : undefined;
  const to = m.toLocationId ? await locationById(tx, m.toLocationId) : undefined;
  const orderId = to?.orderId ?? from?.orderId ?? null;
  let debit: string;
  let credit: string;
  if (!from && to) { debit = locationAccount(to.locationType); credit = INFLOW_CONTRA[m.movementType] ?? 'inventory_adjustment'; }
  else if (from && !to) { debit = OUTFLOW_CONTRA[m.movementType] ?? 'inventory_adjustment'; credit = locationAccount(from.locationType); }
  else if (from && to) { debit = locationAccount(to.locationType); credit = locationAccount(from.locationType); }
  else return null;
  if (debit === credit) return null; // e.g. warehouse ↔ quarantine: same account, no value change
  return postJournal(tx, {
    entryDate: entryDate ?? businessDate(m.postedAt),
    description: `${m.movementType} ${m.movementNumber}`,
    sourceType: 'stock_movement',
    sourceId: m.id,
    idempotencyKey: `stock_movement:${m.id}`,
    postedBy,
    lines: [
      { account: { key: debit }, debit: amount, orderId },
      { account: { key: credit }, credit: amount, orderId },
    ],
  }, { knownNew });
}

// ───────────── Supplier invoices (credit purchases) ─────────────
export async function postSupplierInvoiceJournal(tx: Tx, supplierInvoiceId: string, postedBy: string) {
  const [si] = await tx.select().from(supplierInvoices).where(eq(supplierInvoices.id, supplierInvoiceId));
  if (!si) return null;
  const lines = await tx.select({ l: supplierInvoiceLines, tracked: products.isStockTracked }).from(supplierInvoiceLines).leftJoin(products, eq(products.id, supplierInvoiceLines.productId)).where(eq(supplierInvoiceLines.supplierInvoiceId, si.id));
  const subtotal = parseMoney(si.subtotal);
  const discount = parseMoney(si.discountAmount);
  // Lines without a product, or with a non-stock product, are expenses; stock lines clear GRNI (goods already received).
  const stockGross = lines.filter((x) => x.l.productId && x.tracked).reduce((a, x) => a + parseMoney(x.l.lineTotal), 0n);
  const net = subtotal - discount;
  const stockNet = subtotal > 0n ? mulRatio(net, stockGross, subtotal) : 0n;
  const expenseNet = net - stockNet;
  const total = parseMoney(si.total);
  const tax = parseMoney(si.taxAmount);
  const landed = parseMoney(si.landedCosts);
  return postJournal(tx, {
    entryDate: si.invoiceDate,
    description: `Supplier invoice ${si.number} (${si.supplierInvoiceNumber})`,
    sourceType: 'supplier_invoice',
    sourceId: si.id,
    idempotencyKey: `supplier_invoice:${si.id}`,
    postedBy,
    lines: [
      { account: { key: 'grni' }, debit: stockNet, supplierId: si.supplierId },
      { account: { key: 'general_expense' }, debit: expenseNet, supplierId: si.supplierId },
      { account: { key: 'purchase_expenses' }, debit: landed, supplierId: si.supplierId },
      { account: { key: 'input_tax' }, debit: tax, supplierId: si.supplierId },
      { account: { key: 'accounts_payable' }, credit: total, supplierId: si.supplierId },
    ],
  });
}

// ───────────── Customer side ─────────────
export async function cashAccountFor(tx: Pick<Tx, 'select'>, cashBankAccountId: string) {
  const [cb] = await tx.select().from(cashBankAccounts).where(eq(cashBankAccounts.id, cashBankAccountId));
  if (!cb || !cb.isActive) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'cashBankAccountId', code: 'invalid' }]);
  return cb;
}

export const outstanding = (inv: typeof invoices.$inferSelect) => parseMoney(inv.total) - parseMoney(inv.amountPaid) - parseMoney(inv.amountCredited) - parseMoney(inv.amountWrittenOff);

/** Recomputes the invoice status after a settlement change. */
/**
 * Re-derives an invoice's status from its amounts. Pass the row just returned by an UPDATE … RETURNING to save the
 * re-read (Step 2). Returns the current row.
 */
export async function refreshInvoiceStatus(tx: Tx, invoice: string | typeof invoices.$inferSelect) {
  const inv = typeof invoice === 'string' ? (await tx.select().from(invoices).where(eq(invoices.id, invoice)))[0] : invoice;
  if (!inv || inv.kind !== 'invoice' || inv.status === 'draft' || inv.status === 'cancelled') return inv;
  const left = outstanding(inv);
  const paid = parseMoney(inv.amountPaid);
  const status = left === 0n ? (parseMoney(inv.amountWrittenOff) > 0n && paid === 0n ? 'written_off' : 'paid') : paid > 0n || parseMoney(inv.amountCredited) > 0n ? 'partially_paid' : 'issued';
  let current = inv;
  if (status !== inv.status) [current] = (await tx.update(invoices).set({ status, updatedAt: new Date() }).where(eq(invoices.id, inv.id)).returning()) as [typeof inv];
  if (inv.orderId) await refreshOrderFinancialStatus(tx, inv.orderId);
  return current;
}

/** Unapplied customer advances = deposits − applied − refunded (posted payments only). */
export async function depositBalance(tx: Pick<Tx, 'select'>, customerId: string): Promise<Fils> {
  const rows = await tx.select({ kind: payments.kind, total: sql<string>`coalesce(sum(${payments.amount}), 0)` }).from(payments).where(and(eq(payments.customerId, customerId), eq(payments.status, 'posted'), isNull(payments.reversalOfId))).groupBy(payments.kind);
  const get = (k: string) => parseMoney(String(rows.find((r) => r.kind === k)?.total ?? '0'));
  const [applied] = await tx.select({ total: sql<string>`coalesce(sum(${paymentAllocations.amount}), 0)` }).from(paymentAllocations).innerJoin(payments, eq(payments.id, paymentAllocations.paymentId)).where(and(eq(payments.customerId, customerId), eq(payments.kind, 'deposit'), eq(payments.status, 'posted')));
  return get('deposit') - parseMoney(String(applied?.total ?? '0')) - get('refund');
}

export async function refreshOrderFinancialStatus(tx: Tx, orderId: string) {
  const invs = await tx.select().from(invoices).where(and(eq(invoices.orderId, orderId), eq(invoices.kind, 'invoice'), ne(invoices.status, 'draft'), ne(invoices.status, 'cancelled')));
  let status: (typeof orders.$inferSelect)['financialStatus'];
  if (!invs.length) {
    const pays = await tx.select({ kind: payments.kind, total: sql<string>`coalesce(sum(${payments.amount}), 0)` }).from(payments).where(and(eq(payments.orderId, orderId), eq(payments.status, 'posted'))).groupBy(payments.kind);
    const dep = parseMoney(String(pays.find((p) => p.kind === 'deposit')?.total ?? '0'));
    const ref = parseMoney(String(pays.find((p) => p.kind === 'refund')?.total ?? '0'));
    status = dep === 0n ? 'not_invoiced' : ref >= dep ? 'refunded' : 'deposit_received';
  } else {
    const left = invs.reduce((a, i) => a + outstanding(i), 0n);
    const paid = invs.reduce((a, i) => a + parseMoney(i.amountPaid), 0n);
    const wo = invs.reduce((a, i) => a + parseMoney(i.amountWrittenOff), 0n);
    const today = businessDate(new Date());
    if (left === 0n) status = wo > 0n ? 'written_off' : 'fully_paid';
    else if (invs.some((i) => outstanding(i) > 0n && i.dueDate && i.dueDate < today)) status = 'overdue';
    else status = paid > 0n ? 'partially_paid' : 'unpaid';
  }
  await tx.update(orders).set({ financialStatus: status }).where(eq(orders.id, orderId));
}

export async function customerName(tx: Pick<Tx, 'select'>, id: string) {
  const [c] = await tx.select({ n: customers.fullName }).from(customers).where(eq(customers.id, id));
  return c?.n ?? '';
}

// ───────────── Transport costs (DJ-AUDIT-0007) ─────────────
/**
 * Keeps the ledger equal to the transport costs recorded on an assignment: Dr transport_expense / Cr accrued_expenses,
 * tagged with the order (event profitability reads it from the ledger). Only the DIFFERENCE from what is already posted
 * is posted, as a new entry (posted entries are never edited); unchanged costs post nothing. Call inside the
 * transaction that changed the costs, after locking the assignment row.
 */
export async function syncTransportCostJournal(tx: Tx, assignmentId: string, postedBy: string) {
  const [t] = await tx.select().from(transportationAssignments).where(eq(transportationAssignments.id, assignmentId));
  if (!t) return null;
  const target = parseMoney(t.fuelCost) + parseMoney(t.deliveryCost) + parseMoney(t.otherCost);
  const expenseId = await accountIdByKey(tx, 'transport_expense');
  const [posted] = await tx
    .select({ dr: sql<string>`coalesce(sum(${journalEntryLines.debit}), 0)::text`, cr: sql<string>`coalesce(sum(${journalEntryLines.credit}), 0)::text`, n: sql<string>`count(distinct ${journalEntries.id})::text` })
    .from(journalEntryLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.journalEntryId))
    .where(and(eq(journalEntries.sourceType, 'transport_assignment'), eq(journalEntries.sourceId, assignmentId), eq(journalEntries.status, 'posted'), eq(journalEntryLines.accountId, expenseId)));
  const current = parseMoney(posted?.dr ?? '0') - parseMoney(posted?.cr ?? '0');
  const delta = target - current;
  if (delta === 0n) return null;
  const amount = delta > 0n ? delta : -delta;
  const [expense, accrual] = delta > 0n ? [{ debit: amount }, { credit: amount }] : [{ credit: amount }, { debit: amount }];
  return postJournal(tx, {
    description: `Transport cost ${delta > 0n ? 'recorded' : 'reduced'} (${toDecimalString(target)} JOD total)`,
    sourceType: 'transport_assignment',
    sourceId: assignmentId,
    idempotencyKey: `transport_cost:${assignmentId}:${Number(posted?.n ?? '0') + 1}`,
    postedBy,
    lines: [
      { account: { id: expenseId }, ...expense, orderId: t.orderId, description: 'transport' },
      { account: { key: 'accrued_expenses' }, ...accrual, orderId: t.orderId, description: 'transport' },
    ],
  });
}
