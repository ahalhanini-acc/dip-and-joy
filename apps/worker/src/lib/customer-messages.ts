/**
 * Automatic customer WhatsApp messages (daily operations), run by the scheduled job every 15 minutes:
 *  - DAY-BEFORE REMINDER for every booked event whose Amman event date is tomorrow;
 *  - FEEDBACK REQUEST a few hours after the service ended (creates the expiring feedback link).
 *
 * Safety rules:
 *  - Both are OFF by default (settings `engagement.auto_*`, which need `notifications.auto_messages.configure`).
 *  - Nothing is sent without a configured WhatsApp provider, and never to a customer without recorded consent
 *    (checked here AND again by attemptDelivery at send time).
 *  - Each message is sent at most once per order: the delivery's idempotency key (`auto-reminder:<order>`,
 *    `auto-feedback:<order>`) is unique in the database, so re-running the job never sends twice.
 *  - Messages go out only between `engagement.auto_messages_send_hour` and 21:00 Amman time.
 *  - Delivery uses the existing path: attemptDelivery (claim, consent, audit) + the retry queue with backoff.
 */
import type { Database } from '@dj/db';
import { auditLogs, customers, events, feedbackRequests, notificationDeliveries, orders } from '@dj/db';
import { businessDate, DEFAULT_TIMEZONE, fillTemplate, randomToken, sha256Hex } from '@dj/shared';
import { and, eq, gt, inArray, isNull, lte } from 'drizzle-orm';
import { getSettings } from './settings';
import { toWhatsAppNumber, type WhatsAppProvider } from './whatsapp';
import { attemptDelivery, scheduleRetry, type RetryQueue } from './whatsapp-delivery';

const BOOKED = ['confirmed', 'scheduled', 'preparing', 'ready_for_departure'] as const;
/** Same list as the manual feedback link (routes/public.ts RATEABLE). */
const RATEABLE = ['service_completed', 'returning', 'returned', 'under_reconciliation', 'awaiting_manager_approval', 'operationally_closed'] as const;
const LAST_SEND_HOUR = 21;

function ammanHour(now: Date) {
  return Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: DEFAULT_TIMEZONE }).format(now));
}
const ammanTime = (d: Date) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: DEFAULT_TIMEZONE }).format(d);
const tomorrow = (now: Date) => {
  const d = new Date(`${businessDate(now)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};
const firstName = (full: string) => full.trim().split(/\s+/)[0] ?? '';

export interface AutoMessageResult {
  reminders: number;
  feedbackRequests: number;
  skipped: string | null;
}

async function queueAndSend(db: Database, provider: WhatsAppProvider, queue: RetryQueue | null, row: { customerId: string; recipient: string; body: string; key: string; kind: string; orderId: string }, now: Date) {
  const [d] = await db
    .insert(notificationDeliveries)
    .values({ channel: 'whatsapp', customerId: row.customerId, recipient: row.recipient, payload: { body: row.body, kind: row.kind, orderId: row.orderId }, status: 'queued', attempts: 0, nextAttemptAt: now, idempotencyKey: row.key })
    .onConflictDoNothing()
    .returning({ id: notificationDeliveries.id });
  if (!d) return false; // already sent (or being sent) for this order
  await db.insert(auditLogs).values({ actorUserId: null, action: `whatsapp.${row.kind}_queued`, entityType: 'order', entityId: row.orderId, metadata: { deliveryId: d.id } });
  const r = await attemptDelivery(db, provider, d.id, now);
  if (r.outcome === 'retry') await scheduleRetry(queue, d.id, r.delaySeconds);
  return true;
}

export async function sendAutomaticCustomerMessages(db: Database, now: Date, deps: { whatsapp: WhatsAppProvider | null; queue: RetryQueue | null }): Promise<AutoMessageResult> {
  const s = await getSettings(db);
  const out: AutoMessageResult = { reminders: 0, feedbackRequests: 0, skipped: null };
  if (!s['engagement.auto_reminder_enabled'] && !s['engagement.auto_feedback_enabled']) return { ...out, skipped: 'disabled' };
  if (!deps.whatsapp) return { ...out, skipped: 'provider_not_configured' };
  const hour = ammanHour(now);
  if (hour < s['engagement.auto_messages_send_hour'] || hour >= LAST_SEND_HOUR) return { ...out, skipped: 'outside_send_hours' };

  if (s['engagement.auto_reminder_enabled']) {
    const rows = await db
      .select({ orderId: orders.id, customerId: customers.id, name: customers.fullName, phone: customers.phonePrimary, start: events.plannedServiceStartAt, date: events.eventDate })
      .from(orders)
      .innerJoin(events, eq(events.orderId, orders.id))
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .where(and(inArray(orders.operationalStatus, [...BOOKED]), eq(events.eventDate, tomorrow(now)), eq(customers.whatsappConsent, true), isNull(customers.deletedAt)));
    for (const r of rows) {
      const to = toWhatsAppNumber(r.phone ?? '');
      if (!to) continue;
      const body = fillTemplate(s['engagement.auto_reminder_text'], { customer_name: firstName(r.name), event_date: String(r.date), event_time: ammanTime(r.start) });
      if (await queueAndSend(db, deps.whatsapp, deps.queue, { customerId: r.customerId, recipient: to, body, key: `auto-reminder:${r.orderId}`, kind: 'auto_reminder', orderId: r.orderId }, now)) out.reminders++;
    }
  }

  if (s['engagement.auto_feedback_enabled'] && s['engagement.public_app_url']) {
    const endedBefore = new Date(now.getTime() - s['engagement.auto_feedback_hours_after'] * 3_600_000);
    const notOlderThan = new Date(now.getTime() - 7 * 86_400_000);
    const rows = await db
      .select({ orderId: orders.id, customerId: customers.id, name: customers.fullName, phone: customers.phonePrimary })
      .from(orders)
      .innerJoin(events, eq(events.orderId, orders.id))
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .leftJoin(feedbackRequests, eq(feedbackRequests.orderId, orders.id))
      .where(and(inArray(orders.operationalStatus, [...RATEABLE]), lte(events.plannedServiceEndAt, endedBefore), gt(events.plannedServiceEndAt, notOlderThan), isNull(feedbackRequests.id), eq(customers.whatsappConsent, true), isNull(customers.deletedAt)));
    for (const r of rows) {
      const to = toWhatsAppNumber(r.phone ?? '');
      if (!to) continue;
      const [taken] = await db.select({ id: notificationDeliveries.id }).from(notificationDeliveries).where(eq(notificationDeliveries.idempotencyKey, `auto-feedback:${r.orderId}`));
      if (taken) continue;
      const token = randomToken(32);
      const [req] = await db
        .insert(feedbackRequests)
        .values({ orderId: r.orderId, tokenHash: await sha256Hex(token), expiresAt: new Date(now.getTime() + s['engagement.feedback_link_days'] * 86_400_000), sentAt: now })
        .onConflictDoNothing()
        .returning({ id: feedbackRequests.id });
      if (!req) continue; // staff created a link in the meantime: theirs wins
      const link = `${s['engagement.public_app_url'].replace(/\/+$/, '')}/f/${token}`;
      const body = fillTemplate(s['engagement.auto_feedback_text'], { customer_name: firstName(r.name), feedback_link: link });
      if (await queueAndSend(db, deps.whatsapp, deps.queue, { customerId: r.customerId, recipient: to, body, key: `auto-feedback:${r.orderId}`, kind: 'auto_feedback', orderId: r.orderId }, now)) out.feedbackRequests++;
    }
  }
  return out;
}
