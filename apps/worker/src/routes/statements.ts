/**
 * DJ-AUDIT-0018 — customer statements, supplier statements and payment receipts.
 * Statements are read from the GENERAL LEDGER (control account lines tagged with the party), so they always agree
 * with the books; the tests cross-check them against the invoice subledgers. Receipts are read from the payment.
 */
import { accounts, customers, invoices, journalEntries, journalEntryLines, paymentAllocations, paymentMethods, payments, supplierInvoices, supplierPayments, suppliers, users } from '@dj/db';
import { businessDate, dateRangeQuery, parseMoney, toDecimalString, type Fils } from '@dj/shared';
import { and, asc, eq, gte, lt, lte, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Hono } from 'hono';
import type { AppEnv } from '../env';
import { notFound, parseValue, uuidParam } from '../lib/errors';
import { accountIdByKey, depositBalance } from '../lib/posting';
import { perm, route } from '../lib/registry';
import { getSettings } from '../lib/settings';

const s = (v: Fils) => toDecimalString(v);
type Side = 'customer' | 'supplier';

/** Ledger lines of one control account for one party, with a running balance in the account's natural direction. */
async function ledgerStatement(db: AppEnv['Variables']['db'], side: Side, partyId: string, range: { from?: string; to?: string }) {
  const accountId = await accountIdByKey(db, side === 'customer' ? 'accounts_receivable' : 'accounts_payable');
  const party = side === 'customer' ? eq(journalEntryLines.customerId, partyId) : eq(journalEntryLines.supplierId, partyId);
  // Receivables are debit-normal (what the customer owes); payables credit-normal (what we owe the supplier).
  const natural = (dr: Fils, cr: Fils) => (side === 'customer' ? dr - cr : cr - dr);
  const base = and(eq(journalEntries.status, 'posted'), eq(journalEntryLines.accountId, accountId), party);
  let opening = 0n;
  if (range.from) {
    const [o] = await db
      .select({ dr: sql<string>`coalesce(sum(${journalEntryLines.debit}), 0)`, cr: sql<string>`coalesce(sum(${journalEntryLines.credit}), 0)` })
      .from(journalEntryLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.journalEntryId))
      .where(and(base, lt(journalEntries.entryDate, range.from)));
    opening = natural(parseMoney(String(o?.dr ?? '0')), parseMoney(String(o?.cr ?? '0')));
  }
  // The document behind each entry (invoice, payment, allocation → its payment, supplier invoice / payment).
  const inv = alias(invoices, 'st_inv');
  const pay = alias(payments, 'st_pay');
  const alloc = alias(paymentAllocations, 'st_alloc');
  const allocPay = alias(payments, 'st_alloc_pay');
  const sinv = alias(supplierInvoices, 'st_sinv');
  const spay = alias(supplierPayments, 'st_spay');
  const rows = await db
    .select({
      entryDate: journalEntries.entryDate,
      entryNumber: journalEntries.entryNumber,
      description: journalEntries.description,
      sourceType: journalEntries.sourceType,
      debit: journalEntryLines.debit,
      credit: journalEntryLines.credit,
      documentNumber: sql<string | null>`coalesce(${inv.number}, ${pay.number}, ${allocPay.number}, ${sinv.supplierInvoiceNumber}, ${spay.number})`,
    })
    .from(journalEntryLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.journalEntryId))
    .leftJoin(inv, eq(inv.id, journalEntries.sourceId))
    .leftJoin(pay, eq(pay.id, journalEntries.sourceId))
    .leftJoin(alloc, eq(alloc.id, journalEntries.sourceId))
    .leftJoin(allocPay, eq(allocPay.id, alloc.paymentId))
    .leftJoin(sinv, eq(sinv.id, journalEntries.sourceId))
    .leftJoin(spay, eq(spay.id, journalEntries.sourceId))
    .where(and(base, range.from ? gte(journalEntries.entryDate, range.from) : undefined, range.to ? lte(journalEntries.entryDate, range.to) : undefined))
    .orderBy(asc(journalEntries.entryDate), asc(journalEntries.createdAt), asc(journalEntries.entryNumber), asc(journalEntryLines.lineNumber));
  let running = opening;
  const lines = rows.map((r) => {
    running += natural(parseMoney(r.debit), parseMoney(r.credit));
    return { date: r.entryDate, entryNumber: r.entryNumber, documentNumber: r.documentNumber, description: r.description, sourceType: r.sourceType, debit: r.debit, credit: r.credit, balance: s(running) };
  });
  return { opening: s(opening), lines, closing: s(running), totalDebit: s(rows.reduce((a, r) => a + parseMoney(r.debit), 0n)), totalCredit: s(rows.reduce((a, r) => a + parseMoney(r.credit), 0n)) };
}

async function company(db: AppEnv['Variables']['db']) {
  const st = await getSettings(db);
  return { nameAr: st['company.name_ar'], nameEn: st['company.name_en'], phone: st['company.phone'], email: st['company.email'] };
}

export function registerStatementRoutes(app: Hono<AppEnv>) {
  route(app, 'GET', '/api/customers/:id/statement', perm('receivables.statements.view'), async (c) => {
    const id = uuidParam(c, 'id');
    const q = parseValue(dateRangeQuery, c.req.query());
    const db = c.get('db');
    const [cu] = await db.select({ id: customers.id, code: customers.code, fullName: customers.fullName, companyName: customers.companyName }).from(customers).where(eq(customers.id, id));
    if (!cu) throw notFound();
    const st = await ledgerStatement(db, 'customer', id, q);
    return c.json({ statement: { company: await company(db), customer: cu, from: q.from ?? null, to: q.to ?? businessDate(new Date()), ...st, unappliedDeposits: s(await depositBalance(db, id)) } });
  });

  route(app, 'GET', '/api/suppliers/:id/statement', perm('payables.statements.view'), async (c) => {
    const id = uuidParam(c, 'id');
    const q = parseValue(dateRangeQuery, c.req.query());
    const db = c.get('db');
    const [sup] = await db.select({ id: suppliers.id, code: suppliers.code, name: suppliers.name }).from(suppliers).where(eq(suppliers.id, id));
    if (!sup) throw notFound();
    const st = await ledgerStatement(db, 'supplier', id, q);
    return c.json({ statement: { company: await company(db), supplier: sup, from: q.from ?? null, to: q.to ?? businessDate(new Date()), ...st } });
  });

  route(app, 'GET', '/api/payments/:id/receipt', perm('payments.receipts.view'), async (c) => {
    const id = uuidParam(c, 'id');
    const db = c.get('db');
    const [row] = await db
      .select({ p: payments, cu: { id: customers.id, code: customers.code, fullName: customers.fullName, companyName: customers.companyName }, methodNameAr: paymentMethods.nameAr, methodNameEn: paymentMethods.nameEn, receivedByName: users.fullName })
      .from(payments)
      .innerJoin(customers, eq(customers.id, payments.customerId))
      .innerJoin(paymentMethods, eq(paymentMethods.id, payments.paymentMethodId))
      .leftJoin(users, eq(users.id, payments.createdBy))
      .where(eq(payments.id, id));
    if (!row) throw notFound();
    const allocs = await db
      .select({ invoiceNumber: invoices.number, amount: paymentAllocations.amount })
      .from(paymentAllocations)
      .innerJoin(invoices, eq(invoices.id, paymentAllocations.invoiceId))
      .where(eq(paymentAllocations.paymentId, id))
      .orderBy(asc(paymentAllocations.allocatedAt), asc(invoices.number));
    const allocated = allocs.reduce((a, x) => a + parseMoney(x.amount), 0n);
    return c.json({
      receipt: {
        company: await company(db),
        payment: { id: row.p.id, number: row.p.number, kind: row.p.kind, status: row.p.status, amount: row.p.amount, reference: row.p.reference, receivedAt: row.p.receivedAt, currency: 'JOD' },
        customer: row.cu,
        methodNameAr: row.methodNameAr,
        methodNameEn: row.methodNameEn,
        receivedByName: row.receivedByName,
        allocations: allocs,
        unallocated: s(row.p.kind === 'refund' ? 0n : parseMoney(row.p.amount) - allocated),
      },
    });
  });
}

/** Ledger balance of one account up to a date (natural direction) — used by the dashboard. */
export async function accountBalance(db: AppEnv['Variables']['db'], accountIds: string[], to: string, debitNormal: boolean) {
  if (!accountIds.length) return 0n;
  const [r] = await db
    .select({ dr: sql<string>`coalesce(sum(${journalEntryLines.debit}), 0)`, cr: sql<string>`coalesce(sum(${journalEntryLines.credit}), 0)` })
    .from(journalEntryLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalEntryLines.journalEntryId))
    .innerJoin(accounts, eq(accounts.id, journalEntryLines.accountId))
    .where(and(eq(journalEntries.status, 'posted'), lte(journalEntries.entryDate, to), sql`${journalEntryLines.accountId} = any(${sql.param(accountIds)}::uuid[])`));
  const dr = parseMoney(String(r?.dr ?? '0'));
  const cr = parseMoney(String(r?.cr ?? '0'));
  return debitNormal ? dr - cr : cr - dr;
}
