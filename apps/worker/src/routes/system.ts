import { approvalRequests, cartUnits, cashBankAccounts, events, inquiries, loginEvents, orders, sessions, tasks, users } from '@dj/db';
import { businessDate, dateRangeQuery, hasPermission, toDecimalString } from '@dj/shared';
import { and, count, eq, gt, gte, inArray, isNull, lt, lte, notInArray } from 'drizzle-orm';
import type { Hono } from 'hono';
import type { AppEnv } from '../env';
import { parseValue } from '../lib/errors';
import { accountIdByKey } from '../lib/posting';
import { PUBLIC, perm, route } from '../lib/registry';
import { profitAndLoss } from './accounting';
import { stockAlerts } from './inventory';
import { accountBalance } from './statements';

export function registerSystemRoutes(app: Hono<AppEnv>) {
  /** Liveness only — no database call, no version details that help an attacker. */
  // `mfaConfigured` lets the release smoke check catch a deployment without the MFA secret (DJ-AUDIT-0015). It reveals
  // nothing exploitable: without the secret a production build refuses Owner/Manager logins (fail closed).
  route(app, 'GET', '/api/health', PUBLIC, async (c) => c.json({ ok: true, mfaConfigured: !!c.get('mfaKey') }));

  /**
   * Dashboard (DJ-AUDIT-0017). Every figure comes from real records; money figures come from the GENERAL LEDGER through
   * the same functions as the financial reports, so they always match them. A figure is included only when the caller
   * holds the dashboard key for its group AND the key of the underlying data. Optional ?from=&to= (default: this month).
   */
  route(app, 'GET', '/api/dashboard', perm('dashboard.view'), async (c) => {
    const db = c.get('db');
    const actor = c.get('auth').actor;
    const can = (k: string) => hasPermission(actor, k);
    const q = parseValue(dateRangeQuery, c.req.query());
    const now = new Date();
    const today = businessDate(now);
    const range = { from: q.from ?? `${today.slice(0, 7)}-01`, to: q.to ?? today };
    const widgets: Record<string, number> = {};
    if (can('users.view')) widgets.activeUsers = await countOf(db.select({ n: count() }).from(users).where(and(eq(users.isActive, true), isNull(users.deletedAt))));
    if (can('sessions.view')) widgets.activeSessions = await countOf(db.select({ n: count() }).from(sessions).where(and(isNull(sessions.revokedAt), gt(sessions.expiresAt, now), gt(sessions.idleExpiresAt, now))));
    if (can('login_history.view')) widgets.failedLogins24h = await countOf(db.select({ n: count() }).from(loginEvents).where(and(eq(loginEvents.success, false), gt(loginEvents.createdAt, new Date(now.getTime() - 86_400_000)))));

    let operations: Record<string, number> | undefined;
    if (can('dashboard.kpis.operations.view')) {
      const o: Record<string, number> = {};
      if (can('inquiries.view')) o.newInquiries = await countOf(db.select({ n: count() }).from(inquiries).where(eq(inquiries.status, 'new')));
      if (can('quotations.view')) o.pendingQuotations = await countOf(db.select({ n: count() }).from(orders).where(eq(orders.operationalStatus, 'awaiting_customer_approval')));
      if (can('orders.view')) o.confirmedBookings = await countOf(db.select({ n: count() }).from(orders).innerJoin(events, eq(events.orderId, orders.id)).where(and(inArray(orders.operationalStatus, ['confirmed', 'scheduled']), gte(events.eventDate, today))));
      if (can('events.view')) {
        const week = businessDate(new Date(now.getTime() + 7 * 86_400_000));
        const active = notInArray(orders.operationalStatus, ['cancelled', 'draft', 'new_request', 'quotation_prepared', 'awaiting_customer_approval']);
        o.eventsToday = await countOf(db.select({ n: count() }).from(events).innerJoin(orders, eq(orders.id, events.orderId)).where(and(eq(events.eventDate, today), active)));
        o.eventsNext7Days = await countOf(db.select({ n: count() }).from(events).innerJoin(orders, eq(orders.id, events.orderId)).where(and(gt(events.eventDate, today), lte(events.eventDate, week), active)));
      }
      if (can('tasks.view_all') || can('tasks.view_own')) {
        const open = and(notInArray(tasks.status, ['completed', 'cancelled']), lt(tasks.dueAt, now));
        o.overdueTasks = await countOf(db.select({ n: count() }).from(tasks).where(can('tasks.view_all') ? open : and(open, eq(tasks.assignedUserId, actor.userId))));
      }
      if (can('carts.units.view')) {
        const rows = await db.select({ status: cartUnits.status, n: count() }).from(cartUnits).groupBy(cartUnits.status);
        const by = (st: string) => Number(rows.find((r) => r.status === st)?.n ?? 0);
        o.cartsAvailable = by('available');
        o.cartsDeployed = by('deployed') + by('preparing') + by('reserved');
        o.cartsUnderMaintenance = by('under_maintenance') + by('out_of_service');
      }
      if (can('inventory.view')) {
        const al = await stockAlerts(db);
        o.lowStock = al.lowStock.length;
        o.expiringSoon = al.expiring.length;
        o.expired = al.expired.length;
      }
      if (can('approvals.view')) {
        const pend = await db.select({ requiredPermission: approvalRequests.requiredPermission, requestedBy: approvalRequests.requestedBy }).from(approvalRequests).where(eq(approvalRequests.status, 'pending'));
        o.pendingApprovals = pend.filter((a) => a.requestedBy !== actor.userId && can(a.requiredPermission)).length;
      }
      operations = o;
    }

    let finance: Record<string, string> | undefined;
    if (can('dashboard.kpis.financial.view') && (can('reports.financial.pnl') || can('reports.financial.balance_sheet'))) {
      const f: Record<string, string> = {};
      if (can('reports.financial.pnl')) {
        const p = await profitAndLoss(db, range);
        f.revenue = toDecimalString(p.rev);
        f.expenses = toDecimalString(p.exp);
        f.netProfit = toDecimalString(p.rev - p.exp);
      }
      if (can('reports.financial.balance_sheet')) {
        const ar = await accountIdByKey(db, 'accounts_receivable');
        const ap = await accountIdByKey(db, 'accounts_payable');
        const cash = (await db.select({ id: cashBankAccounts.accountId }).from(cashBankAccounts)).map((x) => x.id);
        f.receivables = toDecimalString(await accountBalance(db, [ar], range.to, true));
        f.payables = toDecimalString(await accountBalance(db, [ap], range.to, false));
        f.cashAndBank = toDecimalString(await accountBalance(db, [...new Set(cash)], range.to, true));
      }
      finance = f;
    }
    return c.json({ widgets, ...(operations ? { operations } : {}), ...(finance ? { finance } : {}), range, generatedAt: now.toISOString() });
  });
}

async function countOf(query: Promise<{ n: number }[]>) {
  const [r] = await query;
  return Number(r?.n ?? 0);
}
