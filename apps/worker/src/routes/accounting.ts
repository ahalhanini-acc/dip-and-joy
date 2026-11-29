import type { Database } from '@dj/db';
import { accountingPeriods, accounts, cashBankAccounts, journalEntries, journalEntryLines, stockMovements, supplierInvoices, transportationAssignments, users } from '@dj/db';
import {
  accountInputSchema,
  accountUpdateSchema,
  businessDate,
  dateRangeQuery,
  fiscalYearSchema,
  manualJournalSchema,
  paginationSchema,
  parseMoney,
  reasonSchema,
  toDecimalString,
  type Fils,
} from '@dj/shared';
import { and, asc, desc, eq, gte, inArray, lte, notInArray, sql } from 'drizzle-orm';
import type { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { audit } from '../lib/audit';
import { ApiError, forbidden, notFound, parseJson, parseValue, uuidParam } from '../lib/errors';
import { ensureOpenPeriod, postStockMovementJournal, postSupplierInvoiceJournal, reverseJournal, syncTransportCostJournal } from '../lib/posting';
import { perm, route } from '../lib/registry';
import { maybeCsv } from '../lib/csv';
import { nextNumber } from '../lib/sequences';
import { payablesAging, receivablesAging } from './billing';

const s = toDecimalString;
const m = parseMoney;
type Acc = typeof accounts.$inferSelect;
/** Natural balance sign: assets & expenses are debit-normal; liabilities, equity & revenue credit-normal. */
const natural = (a: Pick<Acc, 'accountType'>, dr: Fils, cr: Fils) => (a.accountType === 'asset' || a.accountType === 'expense' ? dr - cr : cr - dr);

async function accountTotals(db: Pick<Database, 'select'>, opts: { from?: string; to?: string }) {
  const rows = await db
    .select({ accountId: journalEntryLines.accountId, dr: sql<string>`coalesce(sum(${journalEntryLines.debit}), 0)`, cr: sql<string>`coalesce(sum(${journalEntryLines.credit}), 0)` })
    .from(journalEntryLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.journalEntryId))
    .where(and(eq(journalEntries.status, 'posted'), opts.from ? gte(journalEntries.entryDate, opts.from) : undefined, opts.to ? lte(journalEntries.entryDate, opts.to) : undefined))
    .groupBy(journalEntryLines.accountId);
  const all = await db.select().from(accounts).orderBy(asc(accounts.code));
  return all.map((a) => {
    const r = rows.find((x) => x.accountId === a.id);
    const dr = m(String(r?.dr ?? '0'));
    const cr = m(String(r?.cr ?? '0'));
    return { account: a, dr, cr, balance: natural(a, dr, cr) };
  });
}
const line = (x: { account: Acc; dr: Fils; cr: Fils; balance: Fils }) => ({ accountId: x.account.id, code: x.account.code, nameAr: x.account.nameAr, nameEn: x.account.nameEn, accountType: x.account.accountType, debit: s(x.dr), credit: s(x.cr), balance: s(x.balance) });

/** Profit & loss for a date range — the single implementation used by the report AND the dashboard (DJ-AUDIT-0017). */
export async function profitAndLoss(db: Pick<Database, 'select'>, q: { from?: string; to?: string }) {
  const t = (await accountTotals(db, q)).filter((x) => x.account.isPostable && (x.account.accountType === 'revenue' || x.account.accountType === 'expense') && (x.dr !== 0n || x.cr !== 0n));
  const revenue = t.filter((x) => x.account.accountType === 'revenue');
  const expenses = t.filter((x) => x.account.accountType === 'expense');
  const rev = revenue.reduce((a, x) => a + x.balance, 0n);
  const exp = expenses.reduce((a, x) => a + x.balance, 0n);
  return { revenue, expenses, rev, exp };
}

export function registerAccountingRoutes(app: Hono<AppEnv>) {
  // ───────────── Chart of accounts ─────────────
  route(app, 'GET', '/api/accounts', perm('accounting.accounts.view'), async (c) => {
    const totals = await accountTotals(c.get('db'), {});
    return c.json({ items: totals.map((t) => ({ ...t.account, balance: s(t.balance) })) });
  });
  route(app, 'POST', '/api/accounts', perm('accounting.accounts.manage'), async (c) => {
    const input = await parseJson(c, accountInputSchema);
    const [row] = await c.get('db').insert(accounts).values({ ...input, parentId: input.parentId ?? null }).returning();
    await audit(c, { action: 'account.created', entityType: 'account', entityId: row!.id, metadata: { code: input.code, type: input.accountType } });
    return c.json({ item: row }, 201);
  });
  route(app, 'PATCH', '/api/accounts/:id', perm('accounting.accounts.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, accountUpdateSchema);
    const row = await c.get('db').transaction(async (tx) => {
      const [a] = await tx.select().from(accounts).where(eq(accounts.id, id)).for('update');
      if (!a) throw notFound();
      // Accounts used by posting rules cannot be deactivated (postings would fail).
      if (input.isActive === false && a.systemKey) throw new ApiError(409, 'ACCOUNT_IN_USE', { systemKey: a.systemKey });
      const [u] = await tx.update(accounts).set({ ...input, updatedAt: new Date() }).where(eq(accounts.id, id)).returning();
      await audit(c, { action: 'account.updated', entityType: 'account', entityId: id, before: { nameAr: a.nameAr, nameEn: a.nameEn, isActive: a.isActive }, after: input }, tx);
      return u!;
    });
    return c.json({ item: row });
  });

  // ───────────── Periods ─────────────
  route(app, 'GET', '/api/accounting-periods', perm('accounting.journal.view'), async (c) => c.json({ items: await c.get('db').select().from(accountingPeriods).orderBy(desc(accountingPeriods.startDate)) }));
  route(app, 'POST', '/api/accounting-periods/year', perm('accounting.periods.manage'), async (c) => {
    const { fiscalYear } = await parseJson(c, fiscalYearSchema);
    await c.get('db').transaction(async (tx) => {
      for (let mth = 1; mth <= 12; mth++) await ensureOpenPeriod(tx, `${fiscalYear}-${String(mth).padStart(2, '0')}-01`).catch((e) => { if (!(e instanceof ApiError && e.code === 'PERIOD_CLOSED')) throw e; });
      await audit(c, { action: 'period.year_created', entityType: 'accounting_period', metadata: { fiscalYear } }, tx);
    });
    return c.json({ items: await c.get('db').select().from(accountingPeriods).where(eq(accountingPeriods.fiscalYear, fiscalYear)).orderBy(asc(accountingPeriods.periodNumber)) }, 201);
  });
  for (const action of ['close', 'reopen', 'lock'] as const) {
    route(app, 'POST', `/api/accounting-periods/:id/${action}`, perm('accounting.periods.manage'), async (c) => {
      const id = uuidParam(c, 'id');
      const { reason } = await parseJson(c, reasonSchema);
      const row = await c.get('db').transaction(async (tx) => {
        const [p] = await tx.select().from(accountingPeriods).where(eq(accountingPeriods.id, id)).for('update');
        if (!p) throw notFound();
        if (p.status === 'locked') throw new ApiError(409, 'PERIOD_LOCKED');
        const to = action === 'close' ? 'closed' : action === 'lock' ? 'locked' : 'open';
        if ((action === 'close' && p.status !== 'open') || (action === 'reopen' && p.status !== 'closed')) throw new ApiError(409, 'INVALID_TRANSITION', { from: p.status, to });
        const [u] = await tx.update(accountingPeriods).set({ status: to, closedAt: to === 'open' ? null : new Date(), closedBy: to === 'open' ? null : c.get('auth').user.id }).where(eq(accountingPeriods.id, id)).returning();
        await audit(c, { action: `period.${action}`, entityType: 'accounting_period', entityId: id, summary: reason, before: { status: p.status }, after: { status: to } }, tx);
        return u!;
      });
      return c.json({ item: row });
    });
  }

  // ───────────── Journal ─────────────
  route(app, 'GET', '/api/journal-entries', perm('accounting.journal.view'), async (c) => {
    const q = parseValue(paginationSchema.extend({ sourceType: z.string().max(60).optional(), from: z.iso.date().optional(), to: z.iso.date().optional() }), c.req.query());
    const db = c.get('db');
    const where = and(q.sourceType ? eq(journalEntries.sourceType, q.sourceType) : undefined, q.from ? gte(journalEntries.entryDate, q.from) : undefined, q.to ? lte(journalEntries.entryDate, q.to) : undefined);
    const rows = await db
      .select({ e: journalEntries, by: users.fullName, total: sql<string>`(select coalesce(sum(debit),0) from journal_entry_lines l where l.journal_entry_id = ${journalEntries.id})` })
      .from(journalEntries)
      .leftJoin(users, eq(users.id, journalEntries.postedBy))
      .where(where)
      .orderBy(desc(journalEntries.createdAt))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize);
    const [{ total }] = (await db.select({ total: sql<number>`count(*)::int` }).from(journalEntries).where(where)) as [{ total: number }];
    return c.json({ items: rows.map((r) => ({ ...r.e, postedByName: r.by, amount: s(m(String(r.total))) })), page: q.page, pageSize: q.pageSize, total });
  });
  route(app, 'GET', '/api/journal-entries/:id', perm('accounting.journal.view'), async (c) => {
    const id = uuidParam(c, 'id');
    const db = c.get('db');
    const [e] = await db.select().from(journalEntries).where(eq(journalEntries.id, id));
    if (!e) throw notFound();
    const lines = await db.select({ l: journalEntryLines, code: accounts.code, nameAr: accounts.nameAr, nameEn: accounts.nameEn }).from(journalEntryLines).innerJoin(accounts, eq(accounts.id, journalEntryLines.accountId)).where(eq(journalEntryLines.journalEntryId, id)).orderBy(asc(journalEntryLines.lineNumber));
    const [rev] = await db.select({ id: journalEntries.id, entryNumber: journalEntries.entryNumber }).from(journalEntries).where(eq(journalEntries.reversalOfId, id));
    return c.json({ entry: e, reversedBy: rev ?? null, lines: lines.map((x) => ({ ...x.l, code: x.code, nameAr: x.nameAr, nameEn: x.nameEn })) });
  });
  /** Manual entries are created as drafts and must be posted by a DIFFERENT person (four-eyes). */
  route(app, 'POST', '/api/journal-entries', perm('accounting.journal.create'), async (c) => {
    const input = await parseJson(c, manualJournalSchema);
    const dr = input.lines.reduce((a, l) => a + m(l.debit), 0n);
    const cr = input.lines.reduce((a, l) => a + m(l.credit), 0n);
    if (dr !== cr || dr === 0n || input.lines.some((l) => (m(l.debit) > 0n) === (m(l.credit) > 0n))) throw new ApiError(400, 'ENTRY_UNBALANCED', { debit: s(dr), credit: s(cr) });
    const e = await c.get('db').transaction(async (tx) => {
      const period = await ensureOpenPeriod(tx, input.entryDate);
      const accs = await tx.select().from(accounts).where(inArray(accounts.id, [...new Set(input.lines.map((l) => l.accountId))]));
      if (accs.length !== new Set(input.lines.map((l) => l.accountId)).size || accs.some((a) => !a.isPostable || !a.isActive)) throw new ApiError(400, 'ACCOUNT_NOT_POSTABLE');
      const entryNumber = await nextNumber(tx, { key: 'journal_entry', prefix: 'JE', yearly: true, padding: 6 });
      const [row] = await tx.insert(journalEntries).values({ entryNumber, entryDate: input.entryDate, periodId: period.id, description: input.description, status: 'draft', sourceType: 'manual', idempotencyKey: `manual:${crypto.randomUUID()}`, createdBy: c.get('auth').user.id }).returning();
      await tx.insert(journalEntryLines).values(input.lines.map((l, i) => ({ journalEntryId: row!.id, lineNumber: i + 1, accountId: l.accountId, debit: l.debit, credit: l.credit, description: l.description ?? null, customerId: l.customerId ?? null, supplierId: l.supplierId ?? null, orderId: l.orderId ?? null })));
      await audit(c, { action: 'journal.created', entityType: 'journal_entry', entityId: row!.id, summary: input.description, metadata: { entryNumber, amount: s(dr) } }, tx);
      return row!;
    });
    return c.json({ entry: e }, 201);
  });
  route(app, 'POST', '/api/journal-entries/:id/post', perm('accounting.journal.post'), async (c) => {
    const id = uuidParam(c, 'id');
    await c.get('db').transaction(async (tx) => {
      const [e] = await tx.select().from(journalEntries).where(eq(journalEntries.id, id)).for('update');
      if (!e) throw notFound();
      if (e.status !== 'draft') throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { status: e.status });
      if (e.createdBy === c.get('auth').user.id) throw forbidden('SELF_APPROVAL_FORBIDDEN');
      await ensureOpenPeriod(tx, e.entryDate);
      await tx.update(journalEntries).set({ status: 'posted', postedAt: new Date(), postedBy: c.get('auth').user.id }).where(eq(journalEntries.id, id));
      await audit(c, { action: 'journal.posted', entityType: 'journal_entry', entityId: id, metadata: { entryNumber: e.entryNumber } }, tx);
    });
    return c.json({ ok: true });
  });
  route(app, 'POST', '/api/journal-entries/:id/reverse', perm('accounting.journal.reverse'), async (c) => {
    const id = uuidParam(c, 'id');
    const { reason } = await parseJson(c, reasonSchema);
    const out = await c.get('db').transaction(async (tx) => {
      const r = await reverseJournal(tx, id, reason, c.get('auth').user.id);
      await audit(c, { action: 'journal.reversed', entityType: 'journal_entry', entityId: id, summary: reason, metadata: { reversal: r?.entryNumber } }, tx);
      return r;
    });
    return c.json({ reversal: out }, 201);
  });

  /** Idempotent back-fill: posts journals for stock movements & supplier invoices recorded before accounting existed. */
  route(app, 'POST', '/api/accounting/backfill', perm('accounting.journal.post'), async (c) => {
    const actorId = c.get('auth').user.id;
    const out = await c.get('db').transaction(async (tx) => {
      const postedKeys = tx.select({ k: journalEntries.idempotencyKey }).from(journalEntries).where(inArray(journalEntries.sourceType, ['stock_movement', 'supplier_invoice']));
      const mv = await tx.select({ id: stockMovements.id }).from(stockMovements).where(notInArray(sql`'stock_movement:' || ${stockMovements.id}::text`, postedKeys)).orderBy(asc(stockMovements.postedAt));
      let movements = 0;
      for (const x of mv) if ((await postStockMovementJournal(tx, x.id, actorId))?.duplicate === false) movements++;
      const sis = await tx.select({ id: supplierInvoices.id }).from(supplierInvoices).where(and(inArray(supplierInvoices.status, ['posted', 'partially_paid', 'paid']), notInArray(sql`'supplier_invoice:' || ${supplierInvoices.id}::text`, postedKeys)));
      let invoicesPosted = 0;
      for (const x of sis) if ((await postSupplierInvoiceJournal(tx, x.id, actorId))?.duplicate === false) invoicesPosted++;
      // DJ-AUDIT-0007: transport costs recorded before they were posted to the ledger (idempotent: posts only differences).
      const trs = await tx.select({ id: transportationAssignments.id }).from(transportationAssignments).where(sql`${transportationAssignments.fuelCost} + ${transportationAssignments.deliveryCost} + ${transportationAssignments.otherCost} > 0`);
      let transport = 0;
      for (const x of trs) if (await syncTransportCostJournal(tx, x.id, actorId)) transport++;
      await audit(c, { action: 'accounting.backfill', entityType: 'journal_entry', metadata: { movements, supplierInvoices: invoicesPosted, transport } }, tx);
      return { movements, supplierInvoices: invoicesPosted, transport };
    });
    return c.json(out);
  });

  // ───────────── Financial reports (each with its own key) ─────────────
  route(app, 'GET', '/api/reports/trial-balance', perm('reports.financial.trial_balance'), async (c) => {
    const q = parseValue(dateRangeQuery, c.req.query());
    const t = (await accountTotals(c.get('db'), q)).filter((x) => x.dr !== 0n || x.cr !== 0n);
    const dr = t.reduce((a, x) => a + x.dr, 0n);
    const cr = t.reduce((a, x) => a + x.cr, 0n);
    // Trial balance per account as net debit / net credit columns.
    const rows = t.map((x) => ({ ...line(x), netDebit: s(x.dr > x.cr ? x.dr - x.cr : 0n), netCredit: s(x.cr > x.dr ? x.cr - x.dr : 0n) }));
    const csv = await maybeCsv(c, 'trial-balance', ['code', 'name_ar', 'name_en', 'debit', 'credit'], () => rows.map((x) => [x.code, x.nameAr, x.nameEn, x.netDebit, x.netCredit]));
    if (csv) return csv;
    return c.json({ ...q, rows, totalDebit: s(dr), totalCredit: s(cr), balanced: dr === cr });
  });
  route(app, 'GET', '/api/reports/profit-and-loss', perm('reports.financial.pnl'), async (c) => {
    const q = parseValue(dateRangeQuery, c.req.query());
    const { revenue, expenses, rev, exp } = await profitAndLoss(c.get('db'), q);
    const csv = await maybeCsv(c, 'profit-and-loss', ['section', 'code', 'name_ar', 'name_en', 'amount'], () => [...revenue.map((x) => ['revenue', x.account.code, x.account.nameAr, x.account.nameEn, s(x.balance)]), ...expenses.map((x) => ['expense', x.account.code, x.account.nameAr, x.account.nameEn, s(x.balance)]), ['net_profit', '', '', '', s(rev - exp)]]);
    if (csv) return csv;
    return c.json({ ...q, revenue: revenue.map(line), expenses: expenses.map(line), totalRevenue: s(rev), totalExpenses: s(exp), netProfit: s(rev - exp) });
  });
  route(app, 'GET', '/api/reports/balance-sheet', perm('reports.financial.balance_sheet'), async (c) => {
    const q = parseValue(z.object({ to: z.iso.date().optional() }), c.req.query());
    const to = q.to ?? businessDate(new Date());
    const t = (await accountTotals(c.get('db'), { to })).filter((x) => x.account.isPostable && (x.dr !== 0n || x.cr !== 0n));
    const sum = (type: string) => t.filter((x) => x.account.accountType === type).reduce((a, x) => a + x.balance, 0n);
    const earnings = sum('revenue') - sum('expense');
    const assets = sum('asset');
    const liabilities = sum('liability');
    const equity = sum('equity') + earnings;
    return c.json({ to, assets: t.filter((x) => x.account.accountType === 'asset').map(line), liabilities: t.filter((x) => x.account.accountType === 'liability').map(line), equity: t.filter((x) => x.account.accountType === 'equity').map(line), currentEarnings: s(earnings), totalAssets: s(assets), totalLiabilities: s(liabilities), totalEquity: s(equity), balanced: assets === liabilities + equity });
  });
  route(app, 'GET', '/api/reports/general-ledger', perm('reports.financial.general_ledger'), async (c) => {
    const q = parseValue(dateRangeQuery.extend({ accountId: z.uuid() }), c.req.query());
    const db = c.get('db');
    const [a] = await db.select().from(accounts).where(eq(accounts.id, q.accountId));
    if (!a) throw notFound();
    const base = and(eq(journalEntries.status, 'posted'), eq(journalEntryLines.accountId, a.id));
    let opening = 0n;
    if (q.from) {
      const [o] = await db.select({ dr: sql<string>`coalesce(sum(${journalEntryLines.debit}),0)`, cr: sql<string>`coalesce(sum(${journalEntryLines.credit}),0)` }).from(journalEntryLines).innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.journalEntryId)).where(and(base, sql`${journalEntries.entryDate} < ${q.from}`));
      opening = natural(a, m(String(o?.dr ?? '0')), m(String(o?.cr ?? '0')));
    }
    const rows = await db.select({ l: journalEntryLines, e: journalEntries }).from(journalEntryLines).innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.journalEntryId)).where(and(base, q.from ? gte(journalEntries.entryDate, q.from) : undefined, q.to ? lte(journalEntries.entryDate, q.to) : undefined)).orderBy(asc(journalEntries.entryDate), asc(journalEntries.entryNumber), asc(journalEntryLines.lineNumber)).limit(2000);
    let running = opening;
    const lines = rows.map((r) => {
      running += natural(a, m(r.l.debit), m(r.l.credit));
      return { entryId: r.e.id, entryNumber: r.e.entryNumber, entryDate: r.e.entryDate, description: r.l.description ?? r.e.description, sourceType: r.e.sourceType, debit: r.l.debit, credit: r.l.credit, balance: s(running) };
    });
    const csv = await maybeCsv(c, `general-ledger-${a.code}`, ['date', 'entry', 'description', 'source', 'debit', 'credit', 'balance'], () => lines.map((x) => [x.entryDate, x.entryNumber, x.description, x.sourceType, x.debit, x.credit, x.balance]));
    if (csv) return csv;
    return c.json({ account: a, ...q, opening: s(opening), closing: s(running), lines });
  });
  route(app, 'GET', '/api/reports/aging', perm('reports.financial.aging'), async (c) => {
    const ar = await receivablesAging(c.get('db'));
    const ap = await payablesAging(c.get('db'));
    const csv = await maybeCsv(c, 'aging', ['side', 'number', 'party', 'due_date', 'outstanding', 'days_overdue', 'bucket'], () => [...ar.items.map((x) => ['receivable', x.number, x.customerName, x.dueDate, x.outstanding, x.daysOverdue, x.bucket]), ...ap.items.map((x) => ['payable', x.number, x.supplierName, x.dueDate, x.outstanding, x.daysOverdue, x.bucket])]);
    if (csv) return csv;
    return c.json({ receivables: ar, payables: ap });
  });
  route(app, 'GET', '/api/reports/tax', perm('reports.financial.tax'), async (c) => {
    const q = parseValue(dateRangeQuery, c.req.query());
    const t = await accountTotals(c.get('db'), q);
    const out = t.find((x) => x.account.systemKey === 'tax_payable');
    const inp = t.find((x) => x.account.systemKey === 'input_tax');
    const output = out ? out.cr - out.dr : 0n;
    const input = inp ? inp.dr - inp.cr : 0n;
    return c.json({ ...q, outputTax: s(output), inputTax: s(input), netPayable: s(output - input) });
  });
  route(app, 'GET', '/api/reports/cash-flow', perm('reports.financial.cash_flow'), async (c) => {
    const q = parseValue(dateRangeQuery, c.req.query());
    const db = c.get('db');
    const cbs = await db.select({ cb: cashBankAccounts, a: accounts }).from(cashBankAccounts).innerJoin(accounts, eq(accounts.id, cashBankAccounts.accountId)).orderBy(asc(cashBankAccounts.code));
    const rows = [];
    for (const { cb, a } of cbs) {
      const sumWhere = (extra: ReturnType<typeof and>) => db.select({ dr: sql<string>`coalesce(sum(${journalEntryLines.debit}),0)`, cr: sql<string>`coalesce(sum(${journalEntryLines.credit}),0)` }).from(journalEntryLines).innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.journalEntryId)).where(and(eq(journalEntries.status, 'posted'), eq(journalEntryLines.accountId, a.id), extra));
      const [o] = q.from ? await sumWhere(sql`${journalEntries.entryDate} < ${q.from}`) : [{ dr: '0', cr: '0' }];
      const [p] = await sumWhere(and(q.from ? gte(journalEntries.entryDate, q.from) : undefined, q.to ? lte(journalEntries.entryDate, q.to) : undefined));
      const opening = m(String(o!.dr)) - m(String(o!.cr));
      const inflow = m(String(p!.dr));
      const outflow = m(String(p!.cr));
      rows.push({ cashBankAccountId: cb.id, code: cb.code, nameAr: cb.nameAr, nameEn: cb.nameEn, opening: s(opening), inflow: s(inflow), outflow: s(outflow), closing: s(opening + inflow - outflow) });
    }
    return c.json({ ...q, accounts: rows });
  });
}
