/**
 * Daily operations: calendar cart availability (+ double-booking prevention), supplies from guest count (+ checklist),
 * WhatsApp "send again" for dead-lettered messages, and automatic day-before reminders / feedback requests.
 * Every feature is guarded by its own permission key on the server.
 */
import { auditLogs, checklistInstanceItems, customers, feedbackRequests, notificationDeliveries, orders, rolePermissions } from '@dj/db';
import { and, eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runScheduledJobs } from '../src/lib/jobs';
import type { WhatsAppProvider } from '../src/lib/whatsapp';
import type { DeliveryMessage, RetryQueue } from '../src/lib/whatsapp-delivery';
import { setup, type Harness } from './helpers';

type Client = Awaited<ReturnType<Harness['as']>>;
let h: Harness;
let ops: Client;
let sales: Client;
let owner: Client;
let crew: Client;
let cartTypeId: string;
let unitA: string;
let unitB: string;
let customerId: string;
let n = 0;
const key = () => `daily-ops-${Date.now()}-${n++}`;

const provider = { sent: [] as { to: string; body: string }[], fail: 0 };
const fake: WhatsAppProvider = {
  name: 'fake',
  async sendText(to, body) {
    if (provider.fail > 0) {
      provider.fail--;
      throw new Error('provider_http_503');
    }
    provider.sent.push({ to, body });
    return { providerMessageId: `wamid.${provider.sent.length}` };
  },
};
const queued: DeliveryMessage[] = [];
const queue: RetryQueue = { async send(b) { queued.push(b); } };

const event = (day: string, startH = 16, endH = 19) => ({ eventDate: day, plannedServiceStartAt: `${day}T${String(startH).padStart(2, '0')}:00:00+03:00`, plannedServiceEndAt: `${day}T${String(endH).padStart(2, '0')}:00:00+03:00` });
async function newOrder(day: string, unit: string | null, extra: Record<string, unknown> = {}, cust = customerId) {
  const r = await ops.call('POST', '/api/orders', { customerId: cust, event: event(day), carts: [{ cartTypeId, cartUnitId: unit }], ...extra });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return r.json.order as { id: string };
}
const setStatus = (id: string, s: string) => h.db.update(orders).set({ operationalStatus: s as never }).where(eq(orders.id, id));
const range = (fromDay: string, toDay: string) => `from=${encodeURIComponent(`${fromDay}T00:00:00+03:00`)}&to=${encodeURIComponent(`${toDay}T00:00:00+03:00`)}`;

beforeAll(async () => {
  h = await setup({ whatsapp: fake, whatsappQueue: queue });
  ops = await h.as('operations_manager');
  sales = await h.as('sales_cs');
  owner = await h.as('owner');
  crew = await h.as('event_employee');
  cartTypeId = (await ops.call('POST', '/api/cart-types', { code: 'dailyops', nameAr: 'عربة', nameEn: 'Daily cart', setupMinutes: 30, cleanupMinutes: 30 })).json.item.id;
  unitA = (await ops.call('POST', '/api/cart-units', { assetCode: 'DO-001', cartTypeId })).json.item.id;
  unitB = (await ops.call('POST', '/api/cart-units', { assetCode: 'DO-002', cartTypeId })).json.item.id;
  customerId = (await sales.call('POST', '/api/customers', { fullName: 'Lina Haddad', phonePrimary: '0790200300', whatsappConsent: true })).json.customer.id;
});
afterAll(async () => h.close());

describe('calendar: cart availability per day + double-booking prevention', () => {
  it('shows free/booked units per Amman day; a second booking of the same cart at the same time is refused', async () => {
    const before = await sales.call('GET', `/api/calendar/cart-availability?${range('2027-05-10', '2027-05-12')}`);
    expect(before.status).toBe(200);
    expect(before.json.days['2027-05-10'][cartTypeId]).toEqual({ total: 2, booked: 0, free: 2 });

    const o1 = await newOrder('2027-05-10', unitA);
    expect((await ops.call('POST', `/api/orders/${o1.id}/hold`)).status).toBe(200);
    const mid = await sales.call('GET', `/api/calendar/cart-availability?${range('2027-05-10', '2027-05-12')}`);
    expect(mid.json.days['2027-05-10'][cartTypeId]).toEqual({ total: 2, booked: 1, free: 1 });
    expect(mid.json.days['2027-05-11'][cartTypeId]).toEqual({ total: 2, booked: 0, free: 2 });
    expect(mid.json.cartTypes.map((t: { id: string }) => t.id)).toContain(cartTypeId);

    // Double booking: same unit, overlapping time → refused by the database exclusion constraint.
    const o2 = await newOrder('2027-05-10', unitA);
    const clash = await ops.call('POST', `/api/orders/${o2.id}/hold`);
    expect(clash.status).toBe(409);

    const o3 = await newOrder('2027-05-10', unitB);
    expect((await ops.call('POST', `/api/orders/${o3.id}/hold`)).status).toBe(200);
    const full = await sales.call('GET', `/api/calendar/cart-availability?${range('2027-05-10', '2027-05-11')}`);
    expect(full.json.days['2027-05-10'][cartTypeId]).toEqual({ total: 2, booked: 2, free: 0 });
  });

  it('needs calendar.availability.view (event employee: 403) and a valid range', async () => {
    expect((await crew.call('GET', `/api/calendar/cart-availability?${range('2027-05-10', '2027-05-11')}`)).status).toBe(403);
    expect((await sales.call('GET', `/api/calendar/cart-availability?${range('2027-05-10', '2027-09-11')}`)).status).toBe(400);
  });
});

describe('supplies from guest count', () => {
  let orderId: string;
  let cupsId: string;

  it('rules are managed with their own key, audited and soft-deleted', async () => {
    expect((await sales.call('POST', '/api/supply-rules', { nameAr: 'كاسات', nameEn: 'Cups', unitAr: 'حبة', unitEn: 'pcs', quantity: '1' })).status).toBe(403);
    const cups = await ops.call('POST', '/api/supply-rules', { nameAr: 'كاسات', nameEn: 'Cups', unitAr: 'حبة', unitEn: 'pcs', quantity: '1', extraPercent: 10, sortOrder: 1 });
    expect(cups.status).toBe(201);
    cupsId = cups.json.item.id;
    expect((await ops.call('POST', '/api/supply-rules', { nameAr: 'محارم', nameEn: 'Napkins', unitAr: 'باكيت', unitEn: 'packs', quantity: '1', perGuests: 50, sortOrder: 2 })).status).toBe(201);
    expect((await ops.call('POST', '/api/supply-rules', { cartTypeId, nameAr: 'أسياخ', nameEn: 'Skewers', unitAr: 'حبة', unitEn: 'pcs', quantity: '2', sortOrder: 3 })).status).toBe(201);
    const tmp = await ops.call('POST', '/api/supply-rules', { nameAr: 'مؤقت', nameEn: 'Temp', unitAr: 'x', unitEn: 'x', quantity: '1' });
    expect((await ops.call('POST', `/api/supply-rules/${tmp.json.item.id}/delete`, { reason: 'not needed' })).status).toBe(200);
    const list = await ops.call('GET', '/api/supply-rules');
    expect(list.json.items.map((r: { nameEn: string }) => r.nameEn)).toEqual(['Cups', 'Napkins', 'Skewers']);
    expect(await h.db.select().from(auditLogs).where(eq(auditLogs.action, 'supply_rule.deleted'))).toHaveLength(1);
    expect((await ops.call('POST', '/api/supply-rules', { nameAr: 'x', nameEn: 'x', unitAr: 'x', unitEn: 'x', quantity: '0' })).status).toBe(400);
  });

  it('computes the list from the guest count (cart-type rules only for that cart)', async () => {
    orderId = (await newOrder('2027-06-01', null, { guestCount: 120 })).id;
    const r = await crew.call('GET', `/api/events/${orderId}/supplies`);
    expect(r.status).toBe(403); // event employees do not have events.supplies.view
    const s = await ops.call('GET', `/api/events/${orderId}/supplies`);
    expect(s.status).toBe(200);
    expect(s.json.guestCount).toBe(120);
    expect(s.json.items.map((i: { nameEn: string; quantity: string }) => `${i.nameEn}=${i.quantity}`)).toEqual(['Cups=132', 'Napkins=3', 'Skewers=240']);
    expect(s.json.checklistId).toBeNull();
  });

  it('adds it to the event checklist (preparation); refreshes while untouched; never overwrites ticked items', async () => {
    expect((await ops.call('POST', `/api/events/${orderId}/supplies/checklist`)).json.error.code).toBe('STAGE_NOT_ALLOWED');
    await setStatus(orderId, 'confirmed');
    const g = await ops.call('POST', `/api/events/${orderId}/supplies/checklist`);
    expect(g.status).toBe(201);
    expect(g.json).toMatchObject({ items: 3, refreshed: false });
    const ev = await ops.call('GET', `/api/events/${orderId}`);
    const cl = ev.json.event.checklists.find((x: { id: string }) => x.id === g.json.checklistId);
    expect(cl.stage).toBe('preparation');
    expect(cl.items.map((i: { labelEn: string }) => i.labelEn)).toEqual(['Cups: 132 pcs', 'Napkins: 3 packs', 'Skewers: 240 pcs']);

    // the normal checklist generation never copies the system supplies template
    await ops.call('POST', `/api/events/${orderId}/checklists/generate`);
    const ev2 = await ops.call('GET', `/api/events/${orderId}`);
    expect(ev2.json.event.checklists.filter((x: { id: string }) => x.id === g.json.checklistId)).toHaveLength(1);

    await ops.call('PATCH', `/api/supply-rules/${cupsId}`, { extraPercent: 0, reason: 'exact count' });
    const again = await ops.call('POST', `/api/events/${orderId}/supplies/checklist`);
    expect(again.json).toMatchObject({ checklistId: g.json.checklistId, refreshed: true });
    const items = await h.db.select().from(checklistInstanceItems).where(eq(checklistInstanceItems.instanceId, g.json.checklistId));
    expect(items.map((i) => i.labelEn).sort()).toEqual(['Cups: 120 pcs', 'Napkins: 3 packs', 'Skewers: 240 pcs']);

    const first = items[0]!;
    expect((await ops.call('POST', `/api/checklist-items/${first.id}/complete`, { checked: true })).status).toBe(200);
    const blocked = await ops.call('POST', `/api/events/${orderId}/supplies/checklist`);
    expect(blocked.json.error.code).toBe('SUPPLIES_CHECKLIST_STARTED');
    expect(await h.db.select().from(auditLogs).where(and(eq(auditLogs.entityId, orderId), like(auditLogs.action, 'event.supplies_checklist_%')))).toHaveLength(2);
  });

  it('no guest count → nothing guessed', async () => {
    const o = await newOrder('2027-06-02', null);
    await setStatus(o.id, 'confirmed');
    expect((await ops.call('GET', `/api/events/${o.id}/supplies`)).json.items).toEqual([]);
    expect((await ops.call('POST', `/api/events/${o.id}/supplies/checklist`)).json.error.code).toBe('GUEST_COUNT_REQUIRED');
  });
});

describe('WhatsApp: send a dead-lettered message again', () => {
  async function deadLettered(cust = customerId) {
    const [d] = await h.db.insert(notificationDeliveries).values({ channel: 'whatsapp', customerId: cust, recipient: '962790200300', payload: { body: 'Your booking is confirmed' }, status: 'failed', attempts: 5, nextAttemptAt: null, lastError: 'provider_http_503', idempotencyKey: `wa:${key()}` }).returning();
    return d!;
  }

  it('needs notifications.whatsapp.resend and a reason; resends through the same consent/audit path', async () => {
    const d = await deadLettered();
    const supervisor = await h.as('event_supervisor');
    expect((await supervisor.call('POST', `/api/notification-deliveries/${d.id}/resend`, { idempotencyKey: key(), reason: 'customer asked' })).status).toBe(403);
    expect((await sales.call('POST', `/api/notification-deliveries/${d.id}/resend`, { idempotencyKey: key() })).status).toBe(400);
    const k = key();
    const r = await sales.call('POST', `/api/notification-deliveries/${d.id}/resend`, { idempotencyKey: k, reason: 'customer asked' });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ sent: true, delivery: { status: 'submitted', payload: { body: 'Your booking is confirmed', resendOf: d.id } } });
    expect(provider.sent.at(-1)).toEqual({ to: '962790200300', body: 'Your booking is confirmed' });
    // the original stays as it was (nothing is rewritten), and the request is audited with its reason
    expect((await h.db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, d.id)))[0]).toMatchObject({ status: 'failed', attempts: 5 });
    const [a] = await h.db.select().from(auditLogs).where(and(eq(auditLogs.action, 'whatsapp.resend_requested'), eq(auditLogs.entityId, d.id)));
    expect(a!.summary).toBe('customer asked');
    // replay of the same request returns the same delivery; a second resend is refused
    expect((await sales.call('POST', `/api/notification-deliveries/${d.id}/resend`, { idempotencyKey: k, reason: 'customer asked' })).json.replay).toBe(true);
    expect((await sales.call('POST', `/api/notification-deliveries/${d.id}/resend`, { idempotencyKey: key(), reason: 'again' })).json.error.code).toBe('ALREADY_RESENT');
  });

  it('only dead-lettered messages; consent is re-checked now; a failed resend goes back to the retry queue', async () => {
    const live = await deadLettered();
    await h.db.update(notificationDeliveries).set({ nextAttemptAt: new Date(Date.now() + 60_000) }).where(eq(notificationDeliveries.id, live.id));
    expect((await sales.call('POST', `/api/notification-deliveries/${live.id}/resend`, { idempotencyKey: key(), reason: 'try' })).json.error.code).toBe('DELIVERY_NOT_DEAD_LETTERED');

    const other = (await sales.call('POST', '/api/customers', { fullName: 'No Consent Now', phonePrimary: '0790200301', whatsappConsent: true })).json.customer.id;
    const d2 = await deadLettered(other);
    await h.db.update(customers).set({ whatsappConsent: false }).where(eq(customers.id, other));
    expect((await sales.call('POST', `/api/notification-deliveries/${d2.id}/resend`, { idempotencyKey: key(), reason: 'try' })).json.error.code).toBe('WHATSAPP_CONSENT_REQUIRED');

    const d3 = await deadLettered();
    provider.fail = 1;
    queued.length = 0;
    const r = await sales.call('POST', `/api/notification-deliveries/${d3.id}/resend`, { idempotencyKey: key(), reason: 'try' });
    expect(r.status).toBe(202);
    expect(r.json.delivery).toMatchObject({ status: 'failed', attempts: 1 });
    expect(queued).toEqual([{ deliveryId: r.json.delivery.id }]);
  });

  it('the delivery log marks dead-lettered messages', async () => {
    const d = await deadLettered();
    const log = await owner.call('GET', '/api/notification-deliveries');
    expect(log.json.items.find((x: { id: string }) => x.id === d.id)).toMatchObject({ deadLettered: true });
  });
});

describe('automatic day-before reminder and feedback request', () => {
  const at = (iso: string) => new Date(iso);

  it('the switches need notifications.auto_messages.configure in addition to settings.edit', async () => {
    const role = await h.createEmptyRole();
    await h.db.insert(rolePermissions).values([{ roleId: role.id, permissionKey: 'settings.view' }, { roleId: role.id, permissionKey: 'settings.edit' }]);
    const editor = await h.as('sales_cs', { roleId: role.id });
    const r = await editor.call('PATCH', '/api/settings', { values: { 'engagement.auto_reminder_enabled': true }, reason: 'turn on' });
    expect(r.status).toBe(403);
    expect((await editor.call('PATCH', '/api/settings', { values: { 'engagement.feedback_link_days': 10 }, reason: 'longer links' })).status).toBe(200);
  });

  it('off by default: nothing is sent', async () => {
    const out = await runScheduledJobs(h.db, at('2027-07-09T08:00:00Z'), { whatsapp: fake, queue });
    expect(out.customerReminders).toBe(0);
  });

  it('sends one reminder the day before, in sending hours, only to customers with consent — never twice', async () => {
    expect((await owner.call('PATCH', '/api/settings', { values: { 'engagement.auto_reminder_enabled': true }, reason: 'switch on reminders' })).status).toBe(200);
    const yes = await newOrder('2027-07-10', null);
    await setStatus(yes.id, 'scheduled');
    const noConsent = (await sales.call('POST', '/api/customers', { fullName: 'Omar NoConsent', phonePrimary: '0790200302' })).json.customer.id;
    const no = await newOrder('2027-07-10', null, {}, noConsent);
    await setStatus(no.id, 'scheduled');
    const draft = await newOrder('2027-07-10', null);
    void draft; // still a draft → no reminder

    const early = await runScheduledJobs(h.db, at('2027-07-09T04:00:00Z'), { whatsapp: fake, queue }); // 07:00 Amman
    expect(early.customerReminders).toBe(0);
    const before = provider.sent.length;
    const out = await runScheduledJobs(h.db, at('2027-07-09T08:00:00Z'), { whatsapp: fake, queue }); // 11:00 Amman
    expect(out.customerReminders).toBe(1);
    expect(provider.sent.slice(before)).toEqual([{ to: '962790200300', body: expect.stringContaining('مرحبا Lina') }]);
    expect(provider.sent.at(-1)!.body).toContain('2027-07-10');
    expect(provider.sent.at(-1)!.body).toContain('16:00');
    const again = await runScheduledJobs(h.db, at('2027-07-09T08:15:00Z'), { whatsapp: fake, queue });
    expect(again.customerReminders).toBe(0);
    expect(await h.db.select().from(notificationDeliveries).where(eq(notificationDeliveries.idempotencyKey, `auto-reminder:${yes.id}`))).toHaveLength(1);
  });

  it('feedback request a few hours after the event: creates the link once and sends it', async () => {
    expect((await owner.call('PATCH', '/api/settings', { values: { 'engagement.auto_feedback_enabled': true, 'engagement.public_app_url': 'https://app.dipandjoy.test' }, reason: 'switch on feedback' })).status).toBe(200);
    const o = await newOrder('2027-08-01', null);
    await setStatus(o.id, 'service_completed');
    const tooSoon = await runScheduledJobs(h.db, at('2027-08-01T17:00:00Z'), { whatsapp: fake, queue }); // 20:00 Amman, 1 h after end
    expect(tooSoon.customerFeedbackRequests).toBe(0);
    const out = await runScheduledJobs(h.db, at('2027-08-02T07:00:00Z'), { whatsapp: fake, queue }); // next morning 10:00
    expect(out.customerFeedbackRequests).toBe(1);
    expect(provider.sent.at(-1)!.body).toMatch(/https:\/\/app\.dipandjoy\.test\/f\/[A-Za-z0-9_-]{43}/);
    expect(await h.db.select().from(feedbackRequests).where(eq(feedbackRequests.orderId, o.id))).toHaveLength(1);
    const again = await runScheduledJobs(h.db, at('2027-08-02T07:15:00Z'), { whatsapp: fake, queue });
    expect(again.customerFeedbackRequests).toBe(0);
  });

  it('without a WhatsApp provider nothing is recorded or sent', async () => {
    const o = await newOrder('2027-09-11', null);
    await setStatus(o.id, 'scheduled');
    const out = await runScheduledJobs(h.db, at('2027-09-10T08:00:00Z'), { whatsapp: null, queue });
    expect(out.customerReminders).toBe(0);
    expect(await h.db.select().from(notificationDeliveries).where(eq(notificationDeliveries.idempotencyKey, `auto-reminder:${o.id}`))).toHaveLength(0);
  });
});
