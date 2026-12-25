import { feedbackRequests, inquiries, notificationDeliveries, notifications, orders, resourceReservations, tasks } from '@dj/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runScheduledJobs } from '../src/lib/jobs';
import type { WhatsAppProvider } from '../src/lib/whatsapp';
import { setup, type Harness } from './helpers';

type Client = Awaited<ReturnType<Harness['as']>>;
let h: Harness;
let gm: Client;
let sales: Client;
let ops: Client;
let customerId: string;
let cartTypeId: string;
let ipSeq = 0;
const ip = () => `198.51.100.${(ipSeq++ % 250) + 1}`;
const pub = (method: string, path: string, body?: unknown, fixedIp?: string) => h.request(method, path, { body, headers: { 'cf-connecting-ip': fixedIp ?? ip() } });
const quote = (extra: Record<string, unknown> = {}) => ({ name: 'Rana Visitor', phone: '0791234567', eventDate: '2027-06-01', guestCount: 80, city: 'Amman', details: 'Chocolate cart for a graduation', startedAt: Date.now() - 10_000, ...extra });

async function orderAt(status: string) {
  const o = (await gm.call('POST', '/api/orders', { customerId, guestCount: 10, event: { eventDate: '2027-07-01', plannedServiceStartAt: '2027-07-01T16:00:00+03:00', plannedServiceEndAt: '2027-07-01T18:00:00+03:00' }, carts: [{ cartTypeId }] })).json.order;
  await h.db.update(orders).set({ operationalStatus: status as never }).where(eq(orders.id, o.id));
  return o.id as string;
}

beforeAll(async () => {
  h = await setup();
  gm = await h.as('general_manager');
  sales = await h.as('sales_cs');
  ops = await h.as('operations_manager');
  customerId = (await sales.call('POST', '/api/customers', { fullName: 'Lina Customer Haddad', phonePrimary: '0790007777', whatsappConsent: true })).json.customer.id;
  cartTypeId = (await gm.call('POST', '/api/cart-types', { code: 'pub-cart', nameAr: 'عربة الشوكولاتة', nameEn: 'Chocolate cart', basePrice: '150.000' })).json.item.id;
});
afterAll(async () => h.close());

describe('public website', () => {
  it('shows only published content and never prices, costs or internal fields', async () => {
    await gm.call('POST', '/api/website/pages', { slug: 'about', titleAr: 'من نحن', titleEn: 'About us', bodyAr: 'نص', bodyEn: 'Text', isPublished: true });
    await gm.call('POST', '/api/website/pages', { slug: 'draft-page', titleAr: 'مسودة', titleEn: 'Draft', isPublished: false });
    await gm.call('POST', '/api/website/faqs', { questionAr: 'كم؟', questionEn: 'How many?', answerAr: 'حسب', answerEn: 'Depends', isPublished: true });
    const site = await pub('GET', '/api/public/site');
    expect(site.status).toBe(200);
    expect(site.json.pages.map((p: { slug: string }) => p.slug)).toEqual(['about']);
    expect(site.json.carts[0]).toEqual({ id: cartTypeId, nameAr: 'عربة الشوكولاتة', nameEn: 'Chocolate cart', descriptionAr: null, descriptionEn: null });
    const raw = JSON.stringify(site.json);
    for (const s of ['basePrice', '150.000', 'standardCost', 'price', 'margin', 'phonePrimary']) expect(raw).not.toContain(s);
    expect((await pub('GET', '/api/public/pages/draft-page')).status).toBe(404);
    expect((await pub('GET', '/api/public/pages/about')).json.page.titleEn).toBe('About us');
  });

  it('quote request → CRM booking request + notification; spam and floods rejected; never auto-confirmed', async () => {
    const r = await pub('POST', '/api/public/quote-requests', quote());
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const [inq] = await h.db.select().from(inquiries).where(eq(inquiries.reference, r.json.reference));
    expect(inq).toMatchObject({ kind: 'booking_request', source: 'website', status: 'new', customerId: null, guestCount: 80 });
    const n = await h.db.select().from(notifications).where(eq(notifications.entityId, inq!.id));
    expect(n.map((x) => x.userId)).toContain(sales.user.id);
    expect((await pub('POST', '/api/public/quote-requests', quote({ website: 'http://spam' }))).json.error.code).toBe('SPAM_REJECTED');
    expect((await pub('POST', '/api/public/quote-requests', quote({ startedAt: Date.now() }))).json.error.code).toBe('SPAM_REJECTED');
    expect((await pub('POST', '/api/public/quote-requests', quote({ phone: '12' }))).status).toBe(400);
    const fixed = '203.0.113.77';
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await pub('POST', '/api/public/quote-requests', quote(), fixed)).status);
    expect(codes.slice(0, 5).every((x) => x === 201)).toBe(true);
    expect(codes[5]).toBe(429);
    const subs = await sales.call('GET', '/api/website/submissions');
    expect(subs.json.items.length).toBeGreaterThanOrEqual(6);
  });
});

describe('feedback & complaints', () => {
  it('link only after service; one submission; expiry; publish needs consent; low rating alerts complaint handlers', async () => {
    const early = await orderAt('scheduled');
    expect((await sales.call('POST', `/api/orders/${early}/feedback-link`)).json.error.code).toBe('SERVICE_NOT_COMPLETED');
    const o = await orderAt('operationally_closed');
    const link = await sales.call('POST', `/api/orders/${o}/feedback-link`);
    expect(link.status).toBe(200);
    const token = link.json.url.split('/f/')[1];
    const view = await pub('GET', `/api/public/feedback/${token}`);
    expect(view.json).toMatchObject({ status: 'open', firstName: 'Lina' });
    expect(JSON.stringify(view.json)).not.toContain('Haddad');
    const ratings = { productQuality: 5, cartPresentation: 4, staffProfessionalism: 5, punctuality: 2, overallExperience: 2, comments: 'Late but tasty', publishConsent: false };
    expect((await pub('POST', `/api/public/feedback/${token}`, { ...ratings, overallExperience: 6 })).status).toBe(400);
    expect((await pub('POST', `/api/public/feedback/${token}`, ratings)).status).toBe(201);
    expect((await pub('POST', `/api/public/feedback/${token}`, ratings)).json.error.code).toBe('FEEDBACK_ALREADY_SUBMITTED');
    const alerts = await h.db.select().from(notifications).where(eq(notifications.type, 'feedback.low_rating'));
    expect(alerts.length).toBeGreaterThan(0);
    const list = (await gm.call('GET', '/api/feedback')).json;
    expect(list.averages.overallExperience).toBe('2.00');
    expect((await gm.call('POST', `/api/feedback/${list.items[0].id}/publish`)).json.error.code).toBe('CONSENT_REQUIRED');

    const o2 = await orderAt('returned');
    const t2 = (await sales.call('POST', `/api/orders/${o2}/feedback-link`)).json.url.split('/f/')[1];
    await h.db.update(feedbackRequests).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(feedbackRequests.orderId, o2));
    expect((await pub('GET', `/api/public/feedback/${t2}`)).json.status).toBe('expired');
    expect((await pub('POST', `/api/public/feedback/${t2}`, ratings)).json.error.code).toBe('LINK_EXPIRED');
    expect((await pub('GET', `/api/public/feedback/${'x'.repeat(43)}`)).status).toBe(404);
  });

  it('complaints: resolving requires resolution notes; responsible user is notified', async () => {
    const cmp = await sales.call('POST', '/api/complaints', { customerId, category: 'late_arrival', description: 'Cart arrived 30 minutes late', responsibleUserId: ops.user.id });
    expect(cmp.status).toBe(201);
    expect((await ops.call('GET', '/api/notifications')).json.items.some((x: { type: string }) => x.type === 'complaint.assigned')).toBe(true);
    expect((await sales.call('PATCH', `/api/complaints/${cmp.json.item.id}`, { status: 'resolved' })).json.error.code).toBe('REASON_REQUIRED');
    expect((await sales.call('PATCH', `/api/complaints/${cmp.json.item.id}`, { status: 'resolved', resolutionNotes: 'Apologised, 10% credit note' })).json.item.status).toBe('resolved');
  });
});

describe('notifications & WhatsApp', () => {
  it('notifications are private to their owner', async () => {
    const mine = (await ops.call('GET', '/api/notifications')).json;
    expect(mine.unread).toBeGreaterThan(0);
    const id = mine.items[0].id;
    expect((await sales.call('POST', `/api/notifications/${id}/read`)).json.ok).toBe(false);
    expect((await ops.call('POST', `/api/notifications/${id}/read`)).json.ok).toBe(true);
    await ops.call('POST', '/api/notifications/read-all');
    expect((await ops.call('GET', '/api/notifications')).json.unread).toBe(0);
  });

  it('unconfigured WhatsApp never marks a message as sent; offers a manual share link instead', async () => {
    expect((await sales.call('GET', '/api/whatsapp/status')).json).toEqual({ configured: false, provider: null });
    const r = await sales.call('POST', '/api/whatsapp/messages', { idempotencyKey: 'wa-test-0001', customerId, text: 'Your event is tomorrow' });
    expect(r.json).toMatchObject({ sent: false, configured: false });
    expect(r.json.manualLink).toBe('https://wa.me/962790007777?text=Your%20event%20is%20tomorrow');
    expect(r.json.delivery).toMatchObject({ status: 'cancelled', providerMessageId: null, lastError: 'provider_not_configured' });
    // the database itself refuses "submitted" without a provider message id
    await expect(h.db.update(notificationDeliveries).set({ status: 'submitted' }).where(eq(notificationDeliveries.id, r.json.delivery.id))).rejects.toThrow();
  });

  it('configured provider: submitted only with the provider message id; failures stay failed; retries are idempotent', async () => {
    let calls = 0;
    const fake: WhatsAppProvider = { name: 'fake', async sendText(to) { calls++; if (to.endsWith('8888')) throw new Error('provider_http_500'); return { providerMessageId: `wamid.${calls}` }; } };
    const h2 = await setup({ whatsapp: fake });
    const s2 = await h2.as('sales_cs');
    const g2 = await h2.as('general_manager');
    const cust = (await s2.call('POST', '/api/customers', { fullName: 'Omar', phonePrimary: '0790001111', whatsappConsent: true })).json.customer.id;
    const bad = (await s2.call('POST', '/api/customers', { fullName: 'Bad Number', phonePrimary: '0790008888', whatsappConsent: true })).json.customer.id;
    const tpl = await g2.call('POST', '/api/whatsapp/templates', { name: 'event_reminder', language: 'en', category: 'utility', body: 'Hi {{customer_name}}, see you at {{time}}', variables: ['time'] });
    expect((await s2.call('POST', '/api/whatsapp/templates', { name: 'x_y', language: 'en', category: 'utility', body: 'x' })).status).toBe(403);
    const ok = await s2.call('POST', '/api/whatsapp/messages', { idempotencyKey: 'wa-ok-000001', customerId: cust, templateId: tpl.json.item.id, variables: { time: '6 pm' } });
    expect(ok.json).toMatchObject({ sent: true, delivery: { status: 'submitted', providerMessageId: 'wamid.1', payload: { body: 'Hi Omar, see you at 6 pm' } } });
    expect((await s2.call('POST', '/api/whatsapp/messages', { idempotencyKey: 'wa-ok-000001', customerId: cust, text: 'again' })).json.replay).toBe(true);
    expect(calls).toBe(1);
    const fail = await s2.call('POST', '/api/whatsapp/messages', { idempotencyKey: 'wa-bad-00001', customerId: bad, text: 'hello' });
    expect(fail.status).toBe(502);
    expect(fail.json.delivery).toMatchObject({ status: 'failed', providerMessageId: null });
    await h2.close();
  });
});

describe('scheduled jobs', () => {
  it('recurring tasks, reminders and hold expiry are idempotent', async () => {
    const def = await ops.call('POST', '/api/recurring-tasks', { title: 'Deep-clean fondue machines', rrule: 'FREQ=DAILY', assignedUserId: ops.user.id });
    expect(def.status, JSON.stringify(def.json)).toBe(201);
    // pretend the definition was due two days ago
    await h.db.execute(sql`update recurring_task_definitions set next_run_at = now() - interval '2 days' where id = ${def.json.item.id}`);
    const a = await runScheduledJobs(h.db);
    const b = await runScheduledJobs(h.db);
    expect(a.recurringTasks).toBeGreaterThanOrEqual(2);
    expect(b.recurringTasks).toBe(0);
    const created = await h.db.select().from(tasks).where(eq(tasks.recurringDefinitionId, def.json.item.id));
    expect(created.length).toBe(a.recurringTasks);
    expect(b.notifications).toBe(0);
    // an expired hold is released
    const o = (await sales.call('POST', '/api/orders', { customerId, guestCount: 10, event: { eventDate: '2027-08-09', plannedServiceStartAt: '2027-08-09T16:00:00+03:00', plannedServiceEndAt: '2027-08-09T18:00:00+03:00' }, carts: [{ cartTypeId, cartUnitId: (await gm.call('POST', '/api/cart-units', { assetCode: 'PUB-1', cartTypeId })).json.item.id }] })).json.order;
    await sales.call('POST', `/api/orders/${o.id}/hold`);
    await h.db.update(resourceReservations).set({ holdExpiresAt: new Date(Date.now() - 1000) }).where(eq(resourceReservations.orderId, o.id));
    await runScheduledJobs(h.db);
    const res = await h.db.select().from(resourceReservations).where(eq(resourceReservations.orderId, o.id));
    expect(res.every((r) => r.status !== 'hold')).toBe(true);
    expect((await sales.call('POST', '/api/system/jobs/run')).status).toBe(403);
    expect((await gm.call('POST', '/api/system/jobs/run')).status).toBe(200);
  });
});
