/**
 * DJ-AUDIT-0016 — WhatsApp: consent is checked (and its changes recorded) before anything is sent; failed sends are
 * retried with backoff through a queue (Cloudflare Queues in the Worker; a fake queue here); a delivery that keeps
 * failing is dead-lettered, and every outcome is in the audit log. Nothing is ever marked sent without the provider's
 * message id.
 */
import { auditLogs, customers, notificationDeliveries } from '@dj/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runScheduledJobs } from '../src/lib/jobs';
import type { WhatsAppProvider } from '../src/lib/whatsapp';
import { attemptDelivery, backoffSeconds, handleDeliveryBatch, WHATSAPP_MAX_ATTEMPTS, type DeliveryMessage, type RetryQueue } from '../src/lib/whatsapp-delivery';
import { setup, type Harness } from './helpers';

type Client = Awaited<ReturnType<Harness['as']>>;
let h: Harness;
let sales: Client;
let n = 0;
const key = () => `wa-dl-${Date.now()}-${n++}`;

/** Provider whose behaviour each test scripts: `fail` = how many next calls throw. */
const provider = { calls: [] as string[], fail: 0, next: 1 };
const fake: WhatsAppProvider = {
  name: 'fake',
  async sendText(to) {
    provider.calls.push(to);
    if (provider.fail > 0) {
      provider.fail--;
      throw new Error('provider_http_503');
    }
    return { providerMessageId: `wamid.${provider.next++}` };
  },
};
const sent: { body: DeliveryMessage; delaySeconds?: number }[] = [];
const queue: RetryQueue = { async send(body, opts) { sent.push({ body, delaySeconds: opts?.delaySeconds }); } };

async function customer(consent: boolean, phone: string) {
  const r = await sales.call('POST', '/api/customers', { fullName: `WA ${phone}`, phonePrimary: phone, whatsappConsent: consent });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return r.json.customer.id as string;
}
const delivery = async (id: string) => (await h.db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, id)))[0]!;
const audits = async (action: string, entityId?: string) => h.db.select().from(auditLogs).where(and(eq(auditLogs.action, action), entityId ? eq(auditLogs.entityId, entityId) : undefined));
const msg = (deliveryId: string) => {
  const m = { body: { deliveryId }, acked: false, retried: false, ack() { m.acked = true; }, retry() { m.retried = true; } };
  return m;
};
const later = (d: Date | null, ms = 1000) => new Date(d!.getTime() + ms);

beforeAll(async () => {
  h = await setup({ whatsapp: fake, whatsappQueue: queue });
  sales = await h.as('sales_cs');
});
afterAll(async () => h.close());

describe('consent (DJ-AUDIT-0016)', () => {
  it('no stored consent → refused before anything is recorded or sent', async () => {
    const id = await customer(false, '0790101001');
    const before = provider.calls.length;
    const r = await sales.call('POST', '/api/whatsapp/messages', { idempotencyKey: key(), customerId: id, text: 'Hello' });
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe('WHATSAPP_CONSENT_REQUIRED');
    expect(provider.calls.length).toBe(before);
    expect(await h.db.select().from(notificationDeliveries).where(eq(notificationDeliveries.customerId, id))).toEqual([]);
  });

  it('also refused when WhatsApp is not configured (no manual link to a customer who did not agree)', async () => {
    const h2 = await setup();
    const s2 = await h2.as('sales_cs');
    const id = (await s2.call('POST', '/api/customers', { fullName: 'No consent', phonePrimary: '0790101002' })).json.customer.id;
    const r = await s2.call('POST', '/api/whatsapp/messages', { idempotencyKey: key(), customerId: id, text: 'Hello' });
    expect(r.status).toBe(409);
    expect(r.json.manualLink).toBeUndefined();
    await h2.close();
  });

  it('granting and withdrawing consent is recorded with its time and in the audit log', async () => {
    const id = await customer(true, '0790101003');
    const [c1] = await h.db.select().from(customers).where(eq(customers.id, id));
    expect(c1!.whatsappConsentAt).toBeInstanceOf(Date);
    expect(await audits('customer.whatsapp_consent_granted', id)).toHaveLength(1);
    expect((await sales.call('PATCH', `/api/customers/${id}`, { whatsappConsent: false })).status).toBe(200);
    expect(await audits('customer.whatsapp_consent_withdrawn', id)).toHaveLength(1);
    const r = await sales.call('POST', '/api/whatsapp/messages', { idempotencyKey: key(), customerId: id, text: 'Hello' });
    expect(r.json.error.code).toBe('WHATSAPP_CONSENT_REQUIRED');
  });
});

describe('retries with backoff, dead letter, audit (DJ-AUDIT-0016)', () => {
  it('a successful send is submitted with the provider id and audited', async () => {
    const id = await customer(true, '0790101004');
    const r = await sales.call('POST', '/api/whatsapp/messages', { idempotencyKey: key(), customerId: id, text: 'Hi' });
    expect(r.status).toBe(200);
    expect(r.json.delivery).toMatchObject({ status: 'submitted', attempts: 1, providerMessageId: expect.stringMatching(/^wamid\./) });
    expect(await audits('whatsapp.sent', r.json.delivery.id)).toHaveLength(1);
  });

  it('a failed send is not lost: it is queued for a retry after the first backoff, and the user is told', async () => {
    const id = await customer(true, '0790101005');
    provider.fail = 1;
    sent.length = 0;
    const r = await sales.call('POST', '/api/whatsapp/messages', { idempotencyKey: key(), customerId: id, text: 'Retry me' });
    expect(r.status).toBe(502);
    expect(r.json.error.code).toBe('WHATSAPP_RETRY_SCHEDULED');
    expect(r.json.sent).toBe(false);
    const d = r.json.delivery;
    expect(d).toMatchObject({ status: 'failed', attempts: 1, providerMessageId: null, lastError: 'provider_http_503' });
    expect(sent).toEqual([{ body: { deliveryId: d.id }, delaySeconds: backoffSeconds(1) }]);
    expect(new Date(d.nextAttemptAt).getTime() - new Date(d.createdAt).getTime()).toBeGreaterThanOrEqual(backoffSeconds(1) * 1000 - 5_000);

    // The queue delivers the message when it is due → second attempt succeeds.
    const row = await delivery(d.id);
    const m = msg(d.id);
    await handleDeliveryBatch(h.db, fake, { queue: 'dj-whatsapp-dev', messages: [m] }, { queue, now: later(row.nextAttemptAt) });
    expect(m.acked).toBe(true);
    expect(await delivery(d.id)).toMatchObject({ status: 'submitted', attempts: 2, nextAttemptAt: null, lastError: null });
    expect(await audits('whatsapp.sent', d.id)).toHaveLength(1);
  });

  it('backoff grows; after the last attempt the delivery is dead-lettered and audited — never marked sent', async () => {
    expect([1, 2, 3, 4].map(backoffSeconds)).toEqual([60, 300, 1500, 7500]);
    const id = await customer(true, '0790101006');
    provider.fail = 100;
    sent.length = 0;
    const r = await sales.call('POST', '/api/whatsapp/messages', { idempotencyKey: key(), customerId: id, text: 'Never works' });
    const did = r.json.delivery.id as string;
    for (let attempt = 2; attempt <= WHATSAPP_MAX_ATTEMPTS; attempt++) {
      const row = await delivery(did);
      const m = msg(did);
      await handleDeliveryBatch(h.db, fake, { queue: 'dj-whatsapp-dev', messages: [m] }, { queue, now: later(row.nextAttemptAt) });
      expect(m.acked).toBe(true);
      expect((await delivery(did)).attempts).toBe(attempt);
    }
    // each failure scheduled exactly one next attempt with a growing delay; the last one scheduled none
    expect(sent.map((s) => s.delaySeconds)).toEqual([60, 300, 1500, 7500]);
    expect(await delivery(did)).toMatchObject({ status: 'failed', attempts: WHATSAPP_MAX_ATTEMPTS, nextAttemptAt: null, providerMessageId: null, lastError: 'provider_http_503' });
    expect(await audits('whatsapp.dead_lettered', did)).toHaveLength(1);
    // a stray message for a dead delivery does nothing
    const callsBefore = provider.calls.length;
    await handleDeliveryBatch(h.db, fake, { queue: 'dj-whatsapp-dev', messages: [msg(did)] }, { queue, now: new Date(Date.now() + 86_400_000) });
    expect(provider.calls.length).toBe(callsBefore);
    provider.fail = 0;
  });

  it('messages that crash repeatedly land on the dead-letter queue: the delivery is dead-lettered and audited once', async () => {
    const id = await customer(true, '0790101007');
    provider.fail = 1;
    const did = (await sales.call('POST', '/api/whatsapp/messages', { idempotencyKey: key(), customerId: id, text: 'DLQ' })).json.delivery.id as string;
    const m = msg(did);
    await handleDeliveryBatch(h.db, fake, { queue: 'dj-whatsapp-dlq-dev', messages: [m] }, { queue });
    await handleDeliveryBatch(h.db, fake, { queue: 'dj-whatsapp-dlq-dev', messages: [msg(did)] }, { queue });
    expect(m.acked).toBe(true);
    expect(await delivery(did)).toMatchObject({ status: 'failed', nextAttemptAt: null, lastError: expect.stringContaining('dead_letter_queue') });
    expect(await audits('whatsapp.dead_lettered', did)).toHaveLength(1);
  });

  it('a message that arrives early does not send; a delivery is never sent twice by concurrent attempts', async () => {
    const id = await customer(true, '0790101008');
    provider.fail = 1;
    const did = (await sales.call('POST', '/api/whatsapp/messages', { idempotencyKey: key(), customerId: id, text: 'Once' })).json.delivery.id as string;
    const due = (await delivery(did)).nextAttemptAt!;
    const callsBefore = provider.calls.length;
    expect(await attemptDelivery(h.db, fake, did, new Date(due.getTime() - 10_000))).toMatchObject({ outcome: 'not_due' });
    expect(provider.calls.length).toBe(callsBefore);
    const [a, b] = await Promise.all([attemptDelivery(h.db, fake, did, later(due)), attemptDelivery(h.db, fake, did, later(due))]);
    expect([a.outcome, b.outcome].sort()).toEqual(['not_due', 'submitted']);
    expect(provider.calls.length).toBe(callsBefore + 1);
  });

  it('consent withdrawn before a retry → the retry is cancelled, not sent, and audited', async () => {
    const id = await customer(true, '0790101009');
    provider.fail = 1;
    const did = (await sales.call('POST', '/api/whatsapp/messages', { idempotencyKey: key(), customerId: id, text: 'Stop' })).json.delivery.id as string;
    await sales.call('PATCH', `/api/customers/${id}`, { whatsappConsent: false });
    const callsBefore = provider.calls.length;
    expect(await attemptDelivery(h.db, fake, did, later((await delivery(did)).nextAttemptAt))).toMatchObject({ outcome: 'cancelled' });
    expect(provider.calls.length).toBe(callsBefore);
    expect(await delivery(did)).toMatchObject({ status: 'cancelled', nextAttemptAt: null, lastError: 'consent_withdrawn' });
    expect(await audits('whatsapp.cancelled_no_consent', did)).toHaveLength(1);
  });

  it('safety net: the scheduled job retries a due delivery whose queue message was lost', async () => {
    const id = await customer(true, '0790101010');
    provider.fail = 1;
    const did = (await sales.call('POST', '/api/whatsapp/messages', { idempotencyKey: key(), customerId: id, text: 'Lost' })).json.delivery.id as string;
    const due = (await delivery(did)).nextAttemptAt!;
    // not yet overdue by the grace period → left to the queue
    expect((await runScheduledJobs(h.db, later(due), { whatsapp: fake, queue })).whatsappRetried).toBe(0);
    const out = await runScheduledJobs(h.db, later(due, 20 * 60_000), { whatsapp: fake, queue });
    expect(out.whatsappRetried).toBe(1);
    expect((await delivery(did)).status).toBe('submitted');
  });
});
