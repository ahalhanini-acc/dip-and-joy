/**
 * DJ-AUDIT-0016 — WhatsApp delivery with consent, retries and a dead letter.
 *
 * - Every attempt (first and retries) re-checks the customer's stored consent; withdrawn consent cancels the delivery.
 * - A failed attempt schedules exactly ONE next attempt (status `failed`, `next_attempt_at` set) and enqueues one
 *   queue message with that delay (Cloudflare Queues). Backoff: 1 min, 5 min, 25 min, ~2 h; after
 *   WHATSAPP_MAX_ATTEMPTS the delivery is DEAD-LETTERED: status `failed` with no next attempt, plus an audit record.
 * - Messages the consumer cannot process at all (e.g. the database is unreachable) are retried by the queue itself and
 *   finally land on the dead-letter queue, whose consumer dead-letters the delivery the same way.
 * - An attempt CLAIMS the delivery with one conditional UPDATE (due + still pending) and holds a short lease, so two
 *   consumers, or the queue and the scheduled safety net, can never send the same message twice.
 * - A message is marked `submitted` only with the provider's message id (the database enforces this as well).
 */
import { auditLogs, customers, notificationDeliveries } from '@dj/db';
import { and, asc, eq, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import type { AppEnv } from '../env';
import type { WhatsAppProvider } from './whatsapp';

type Db = AppEnv['Variables']['db'];

export const WHATSAPP_MAX_ATTEMPTS = 5;
/** Delay before attempt n+1 after attempt n failed: 60 s × 5^(n−1), capped at 12 h (the Queues maximum delay). */
export const backoffSeconds = (attempt: number) => Math.min(60 * 5 ** Math.max(0, attempt - 1), 43_200);
/** An attempt in flight holds the delivery for this long; a crashed attempt becomes due again afterwards. */
const LEASE_MS = 5 * 60_000;
/** The scheduled safety net only takes deliveries overdue by this much (the queue normally handles them first). */
export const SWEEP_GRACE_MS = 15 * 60_000;

export interface DeliveryMessage {
  deliveryId: string;
}
/** The producer side of a queue (Cloudflare `Queue<DeliveryMessage>` satisfies it). */
export interface RetryQueue {
  send(body: DeliveryMessage, options?: { delaySeconds?: number }): Promise<unknown>;
}
/** The consumer side: what a Cloudflare `MessageBatch` provides. */
export interface DeliveryBatch {
  queue: string;
  messages: readonly { body: unknown; ack(): void; retry(options?: { delaySeconds?: number }): void }[];
}

export type AttemptOutcome =
  | { outcome: 'submitted'; providerMessageId: string }
  | { outcome: 'retry'; delaySeconds: number; nextAttemptAt: Date; error: string }
  | { outcome: 'dead_lettered'; error: string }
  | { outcome: 'cancelled' }
  | { outcome: 'not_due' }
  | { outcome: 'gone' };

async function record(db: Db, action: string, deliveryId: string, actorUserId: string | null, metadata?: unknown) {
  await db.insert(auditLogs).values({ actorUserId, action, entityType: 'notification_delivery', entityId: deliveryId, metadata: metadata ?? null });
}

/** One attempt to deliver a pending WhatsApp message. Safe to call concurrently and repeatedly. */
export async function attemptDelivery(db: Db, provider: WhatsAppProvider | null, deliveryId: string, now = new Date(), opts: { actorUserId?: string | null } = {}): Promise<AttemptOutcome> {
  const actor = opts.actorUserId ?? null;
  const [d] = await db
    .update(notificationDeliveries)
    .set({ attempts: sql`${notificationDeliveries.attempts} + 1`, nextAttemptAt: new Date(now.getTime() + LEASE_MS), updatedAt: now })
    .where(and(eq(notificationDeliveries.id, deliveryId), eq(notificationDeliveries.channel, 'whatsapp'), inArray(notificationDeliveries.status, ['queued', 'failed']), isNotNull(notificationDeliveries.nextAttemptAt), lte(notificationDeliveries.nextAttemptAt, now)))
    .returning();
  if (!d) {
    const [cur] = await db.select({ status: notificationDeliveries.status, next: notificationDeliveries.nextAttemptAt }).from(notificationDeliveries).where(eq(notificationDeliveries.id, deliveryId));
    return cur && (cur.status === 'queued' || cur.status === 'failed') && cur.next ? { outcome: 'not_due' } : { outcome: 'gone' };
  }

  const [cu] = d.customerId ? await db.select({ consent: customers.whatsappConsent }).from(customers).where(eq(customers.id, d.customerId)) : [];
  if (!cu?.consent) {
    await db.update(notificationDeliveries).set({ status: 'cancelled', nextAttemptAt: null, lastError: 'consent_withdrawn', updatedAt: now }).where(eq(notificationDeliveries.id, d.id));
    await record(db, 'whatsapp.cancelled_no_consent', d.id, actor, { customerId: d.customerId, attempts: d.attempts });
    return { outcome: 'cancelled' };
  }

  const body = String((d.payload as { body?: unknown } | null)?.body ?? '');
  try {
    if (!provider) throw new Error('provider_not_configured');
    const r = await provider.sendText(d.recipient, body);
    await db.update(notificationDeliveries).set({ status: 'submitted', providerMessageId: r.providerMessageId, nextAttemptAt: null, lastError: null, updatedAt: now }).where(eq(notificationDeliveries.id, d.id));
    await record(db, 'whatsapp.sent', d.id, actor, { customerId: d.customerId, attempts: d.attempts });
    return { outcome: 'submitted', providerMessageId: r.providerMessageId };
  } catch (e) {
    const error = String((e as Error)?.message ?? e).slice(0, 200);
    if (d.attempts >= WHATSAPP_MAX_ATTEMPTS) {
      await db.update(notificationDeliveries).set({ status: 'failed', nextAttemptAt: null, lastError: error, updatedAt: now }).where(eq(notificationDeliveries.id, d.id));
      await record(db, 'whatsapp.dead_lettered', d.id, actor, { customerId: d.customerId, attempts: d.attempts, error });
      return { outcome: 'dead_lettered', error };
    }
    const delaySeconds = backoffSeconds(d.attempts);
    const nextAttemptAt = new Date(now.getTime() + delaySeconds * 1000);
    await db.update(notificationDeliveries).set({ status: 'failed', nextAttemptAt, lastError: error, updatedAt: now }).where(eq(notificationDeliveries.id, d.id));
    await record(db, 'whatsapp.retry_scheduled', d.id, actor, { customerId: d.customerId, attempts: d.attempts, delaySeconds, error });
    return { outcome: 'retry', delaySeconds, nextAttemptAt, error };
  }
}

/** Dead-letter a delivery that is still pending (queue gave up on it). Idempotent: audited once. */
export async function deadLetter(db: Db, deliveryId: string, reason: string, now = new Date()) {
  const [d] = await db
    .update(notificationDeliveries)
    .set({ status: 'failed', nextAttemptAt: null, lastError: reason.slice(0, 200), updatedAt: now })
    .where(and(eq(notificationDeliveries.id, deliveryId), inArray(notificationDeliveries.status, ['queued', 'failed']), isNotNull(notificationDeliveries.nextAttemptAt)))
    .returning({ id: notificationDeliveries.id, attempts: notificationDeliveries.attempts, customerId: notificationDeliveries.customerId });
  if (d) await record(db, 'whatsapp.dead_lettered', d.id, null, { customerId: d.customerId, attempts: d.attempts, error: reason });
  return !!d;
}

/** Schedule the next attempt on the queue (if one is bound). A lost enqueue is picked up by the scheduled safety net. */
export async function scheduleRetry(queue: RetryQueue | null, deliveryId: string, delaySeconds: number) {
  if (!queue) return false;
  try {
    await queue.send({ deliveryId }, { delaySeconds });
    return true;
  } catch (e) {
    console.error(`whatsapp: enqueue failed for ${deliveryId}: ${String((e as Error)?.message ?? e).slice(0, 120)}`);
    return false;
  }
}

/** Queue consumer for both the retry queue and its dead-letter queue (queue name contains `-dlq`). */
export async function handleDeliveryBatch(db: Db, provider: WhatsAppProvider | null, batch: DeliveryBatch, opts: { queue: RetryQueue | null; now?: Date }) {
  const isDlq = batch.queue.includes('-dlq');
  for (const m of batch.messages) {
    const id = (m.body as Partial<DeliveryMessage> | null)?.deliveryId;
    if (typeof id !== 'string') {
      m.ack(); // malformed: nothing to deliver
      continue;
    }
    // An exception here (e.g. database unreachable) is left to the queue: it redelivers and finally dead-letters.
    if (isDlq) {
      await deadLetter(db, id, 'dead_letter_queue: delivery could not be processed', opts.now ?? new Date());
    } else {
      const r = await attemptDelivery(db, provider, id, opts.now ?? new Date());
      if (r.outcome === 'retry') await scheduleRetry(opts.queue, id, r.delaySeconds);
      // not_due: another message already owns the next attempt (or the safety net will) — nothing to add
    }
    m.ack();
  }
}

/** Scheduled safety net: retry deliveries whose queue message was lost (overdue by more than the grace period). */
export async function retryOverdueDeliveries(db: Db, provider: WhatsAppProvider | null, queue: RetryQueue | null, now = new Date(), limit = 20) {
  const due = await db
    .select({ id: notificationDeliveries.id })
    .from(notificationDeliveries)
    .where(and(eq(notificationDeliveries.channel, 'whatsapp'), inArray(notificationDeliveries.status, ['queued', 'failed']), isNotNull(notificationDeliveries.nextAttemptAt), lte(notificationDeliveries.nextAttemptAt, new Date(now.getTime() - SWEEP_GRACE_MS))))
    .orderBy(asc(notificationDeliveries.nextAttemptAt))
    .limit(limit);
  let n = 0;
  for (const { id } of due) {
    const r = await attemptDelivery(db, provider, id, now);
    if (r.outcome === 'retry') await scheduleRetry(queue, id, r.delaySeconds);
    if (r.outcome !== 'not_due' && r.outcome !== 'gone') n++;
  }
  return n;
}
