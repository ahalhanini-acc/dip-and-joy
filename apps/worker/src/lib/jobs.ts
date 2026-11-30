import type { Database } from '@dj/db';
import { eventAssignments, employees, events, invoices, orders, products, productValuations, rateLimitBuckets, recurringTaskDefinitions, tasks } from '@dj/db';
import { businessDate, nextOccurrence } from '@dj/shared';
import { and, eq, gt, inArray, isNotNull, isNull, lt, lte, notInArray, or, sql } from 'drizzle-orm';
import { sendAutomaticCustomerMessages } from './customer-messages';
import { notifyPermission, notifyUsers } from './notify';
import { refreshOrderFinancialStatus } from './posting';
import { expireHolds } from './reservations';
import { getSettings } from './settings';
import type { Tx } from './stock';
import type { WhatsAppProvider } from './whatsapp';
import { retryOverdueDeliveries, type RetryQueue } from './whatsapp-delivery';

/**
 * Scheduled maintenance (Cron trigger, every 15 minutes; also runnable by `system.jobs.run`).
 * Every step is idempotent: re-running never duplicates tasks or notifications (dedupe keys).
 */
export async function runScheduledJobs(db: Database, now = new Date(), deps: { whatsapp?: WhatsAppProvider | null; queue?: RetryQueue | null } = {}) {
  const settings = await getSettings(db);
  const out: Record<string, number> = {};

  await db.transaction(async (tx) => {
    await expireHolds(tx, now);
  });

  // Recurring tasks
  out.recurringTasks = await db.transaction(async (tx) => {
    let n = 0;
    const defs = await tx.select().from(recurringTaskDefinitions).where(eq(recurringTaskDefinitions.isActive, true));
    for (const d of defs) {
      let next = d.nextRunAt ?? nextOccurrence(d.rrule, new Date(now.getTime() - 60_000));
      while (next <= now) {
        const [t] = await tx.insert(tasks).values({ title: d.title, description: d.description, kind: d.kind, priority: d.priority, assignedUserId: d.assignedUserId, recurringDefinitionId: d.id, dueAt: new Date(next.getTime() + 8 * 3_600_000), dedupeKey: `rec:${d.id}:${next.toISOString()}`, createdBy: d.createdBy }).onConflictDoNothing().returning({ id: tasks.id });
        if (t) n++;
        next = nextOccurrence(d.rrule, next);
      }
      if (!d.nextRunAt || d.nextRunAt.getTime() !== next.getTime()) await tx.update(recurringTaskDefinitions).set({ nextRunAt: next, updatedAt: now }).where(eq(recurringTaskDefinitions.id, d.id));
    }
    return n;
  });

  out.notifications = await db.transaction(async (tx) => {
    let n = 0;
    // Tasks due within 24h / overdue → assignee
    const open = await tx.select().from(tasks).where(and(notInArray(tasks.status, ['completed', 'cancelled']), isNotNull(tasks.assignedUserId), isNotNull(tasks.dueAt), lte(tasks.dueAt, new Date(now.getTime() + 24 * 3_600_000))));
    for (const t of open) {
      const overdue = t.dueAt! < now;
      n += await notifyUsers(tx, [t.assignedUserId!], { type: overdue ? 'task.overdue' : 'task.due_soon', titleAr: overdue ? `مهمة متأخرة: ${t.title}` : `مهمة مستحقة قريباً: ${t.title}`, titleEn: overdue ? `Overdue task: ${t.title}` : `Task due soon: ${t.title}`, entityType: 'task', entityId: t.id, dedupeKey: `${overdue ? 'task-overdue' : 'task-due'}:${t.id}` });
    }
    // Events starting soon → schedulers + assigned crew with accounts
    const soon = await tx.select({ o: orders, start: events.plannedServiceStartAt }).from(orders).innerJoin(events, eq(events.orderId, orders.id)).where(and(inArray(orders.operationalStatus, ['confirmed', 'scheduled', 'preparing', 'ready_for_departure']), gt(events.plannedServiceStartAt, now), lte(events.plannedServiceStartAt, new Date(now.getTime() + settings['engagement.reminder_hours_before_event'] * 3_600_000))));
    for (const { o } of soon) {
      const msg = { type: 'event.upcoming', titleAr: `مناسبة قريبة: ${o.reference}`, titleEn: `Upcoming event: ${o.reference}`, entityType: 'order', entityId: o.id, dedupeKey: `event-soon:${o.id}` };
      n += await notifyPermission(tx, 'assignments.manage', msg);
      const crew = await tx.select({ userId: employees.userId }).from(eventAssignments).innerJoin(employees, eq(employees.id, eventAssignments.employeeId)).where(and(eq(eventAssignments.orderId, o.id), isNull(eventAssignments.cancelledAt), isNotNull(employees.userId)));
      n += await notifyUsers(tx, crew.map((c) => c.userId!), msg);
    }
    // Overdue invoices → collectors (and order financial status becomes "overdue")
    const today = businessDate(now);
    const overdue = await tx.select().from(invoices).where(and(eq(invoices.kind, 'invoice'), inArray(invoices.status, ['issued', 'partially_paid']), lt(invoices.dueDate, today)));
    for (const i of overdue) {
      if (i.orderId) await refreshOrderFinancialStatus(tx as Tx, i.orderId);
      n += await notifyPermission(tx, 'receivables.collect', { type: 'invoice.overdue', titleAr: `فاتورة متأخرة: ${i.number}`, titleEn: `Overdue invoice: ${i.number}`, entityType: 'invoice', entityId: i.id, dedupeKey: `invoice-overdue:${i.id}` });
    }
    // Low stock → once per product per day
    const low = await tx.select({ p: products, q: productValuations.quantityOnHand }).from(products).leftJoin(productValuations, eq(productValuations.productId, products.id)).where(and(eq(products.isStockTracked, true), eq(products.isActive, true), sql`${products.minStock} > 0`, or(isNull(productValuations.quantityOnHand), sql`${productValuations.quantityOnHand} < ${products.minStock}`)));
    for (const { p } of low) n += await notifyPermission(tx, 'inventory.view', { type: 'inventory.low_stock', titleAr: `مخزون منخفض: ${p.nameAr}`, titleEn: `Low stock: ${p.nameEn}`, entityType: 'product', entityId: p.id, dedupeKey: `low-stock:${p.id}:${today}` });
    return n;
  });

  // Automatic customer messages: day-before reminder + post-event feedback request (OFF by default, consent only).
  const auto = await sendAutomaticCustomerMessages(db, now, { whatsapp: deps.whatsapp ?? null, queue: deps.queue ?? null });
  out.customerReminders = auto.reminders;
  out.customerFeedbackRequests = auto.feedbackRequests;

  // WhatsApp safety net (DJ-AUDIT-0016): deliveries whose queued retry never arrived.
  out.whatsappRetried = await retryOverdueDeliveries(db, deps.whatsapp ?? null, deps.queue ?? null, now);

  // Housekeeping: rate-limit windows older than a day (technical data, not business records).
  await db.delete(rateLimitBuckets).where(lt(rateLimitBuckets.windowStart, new Date(now.getTime() - 86_400_000)));
  return out;
}
