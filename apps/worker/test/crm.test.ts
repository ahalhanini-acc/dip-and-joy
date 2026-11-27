import { communicationLogs, orders } from '@dj/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, type Harness } from './helpers';

let h: Harness;
let sales: Awaited<ReturnType<Harness['as']>>;
beforeAll(async () => {
  h = await setup();
  sales = await h.as('sales_cs');
});
afterAll(async () => h.close());

const customer = (over: Record<string, unknown> = {}) => ({ fullName: 'Lina Haddad', phonePrimary: '0791234567', contactSource: 'instagram', ...over });

describe('customers', () => {
  it('creates customers with sequential codes and normalized phones', async () => {
    const a = await sales.call('POST', '/api/customers', customer({ phonePrimary: '0790000001' }));
    const b = await sales.call('POST', '/api/customers', customer({ fullName: 'Omar', phonePrimary: '0790000002' }));
    expect(a.status).toBe(201);
    expect(a.json.customer.code).toMatch(/^CUS-\d{6}$/);
    expect(Number(b.json.customer.code.slice(4))).toBe(Number(a.json.customer.code.slice(4)) + 1);
  });

  it('warns about duplicates by normalized phone (any format) and only creates with explicit override', async () => {
    await sales.call('POST', '/api/customers', customer({ phonePrimary: '0795550001' }));
    const dup = await sales.call('POST', '/api/customers', customer({ fullName: 'Other', phonePrimary: '+962 79 555 0001' }));
    expect(dup.status).toBe(409);
    expect(dup.json.error.code).toBe('DUPLICATE_CUSTOMER');
    expect(dup.json.error.details.matches).toHaveLength(1);
    const viaWhatsapp = await sales.call('POST', '/api/customers', customer({ fullName: 'Other', phonePrimary: '0795550002', whatsapp: '00962795550001' }));
    expect(viaWhatsapp.json.error.code).toBe('DUPLICATE_CUSTOMER');
    const forced = await sales.call('POST', '/api/customers', customer({ fullName: 'Other', phonePrimary: '0795550001', allowDuplicate: true }));
    expect(forced.status).toBe(201);
    const check = await sales.call('GET', '/api/customers/duplicates?phone=0795550001');
    expect(check.json.items.length).toBe(2);
  });

  it('rejects invalid phone numbers', async () => {
    const res = await sales.call('POST', '/api/customers', customer({ phonePrimary: '123456' }));
    expect(res.json.error.code).toBe('INVALID_PHONE');
  });

  it('finds customers by phone in any format', async () => {
    await sales.call('POST', '/api/customers', customer({ fullName: 'Searchable', phonePrimary: '0796660001' }));
    const res = await sales.call('GET', '/api/customers?search=%2B962796660001');
    expect(res.json.items.map((x: { fullName: string }) => x.fullName)).toContain('Searchable');
  });

  it('masks contact data for roles without customers.view_contact', async () => {
    const created = await sales.call('POST', '/api/customers', customer({ fullName: 'Private', phonePrimary: '0797770123', email: 'p@x.test', address: 'Amman' }));
    expect(created.json.customer.phonePrimary).toBe('0797770123');
    const sup = await h.as('event_supervisor');
    const view = await sup.call('GET', `/api/customers/${created.json.customer.id}`);
    expect(view.status).toBe(200);
    expect(view.json.customer.phonePrimary).toBe('•••••123');
    expect(view.json.customer.email).toBe('•••');
    expect(view.json.customer.contactMasked).toBe(true);
  });

  it('archives (soft delete) with a reason, hides from the list, and can restore', async () => {
    const gm = await h.as('general_manager');
    const created = await gm.call('POST', '/api/customers', customer({ fullName: 'Archive Me', phonePrimary: '0798880001' }));
    const id = created.json.customer.id;
    expect((await gm.call('POST', `/api/customers/${id}/archive`, { reason: 'duplicate record' })).status).toBe(200);
    const list = await gm.call('GET', '/api/customers?search=Archive%20Me');
    expect(list.json.total).toBe(0);
    expect((await gm.call('GET', '/api/customers?archived=true&search=Archive%20Me')).json.total).toBe(1);
    expect((await gm.call('PATCH', `/api/customers/${id}`, { fullName: 'x y' })).json.error.code).toBe('CUSTOMER_ARCHIVED');
    expect((await gm.call('POST', `/api/customers/${id}/restore`, { reason: 'mistake' })).status).toBe(200);
    expect((await sales.call('POST', `/api/customers/${id}/archive`, { reason: 'try' })).status).toBe(403);
  });

  it('exports CSV with formula-injection protection (sensitive key only)', async () => {
    const gm = await h.as('general_manager');
    await gm.call('POST', '/api/customers', customer({ fullName: '=HYPERLINK("x")', phonePrimary: '0799990001' }));
    const res = await h.request('GET', '/api/customers/export.csv', { cookie: gm.cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/csv/);
    expect(String(res.json)).toContain(`"'=HYPERLINK(""x"")"`);
    expect((await sales.call('GET', '/api/customers/export.csv')).status).toBe(403);
  });
});

describe('inquiries', () => {
  it('auto-matches an existing customer by phone, otherwise stays unlinked', async () => {
    const cu = await sales.call('POST', '/api/customers', customer({ fullName: 'Known', phonePrimary: '0791110001' }));
    const matched = await sales.call('POST', '/api/inquiries', { contactName: 'Known', contactPhone: '+962791110001', source: 'whatsapp' });
    expect(matched.status).toBe(201);
    expect(matched.json.inquiry.reference).toMatch(/^INQ-\d{4}-\d{6}$/);
    expect(matched.json.inquiry.customer.id).toBe(cu.json.customer.id);
    expect(matched.json.matchedCustomer).toBe(true);
    const unknown = await sales.call('POST', '/api/inquiries', { contactName: 'Stranger', contactPhone: '0791110999' });
    expect(unknown.json.inquiry.customer).toBeNull();
    expect((await sales.call('POST', '/api/inquiries', { details: 'no contact' })).json.error.code).toBe('CUSTOMER_REQUIRED');
  });

  it('enforces status rules: no direct "converted", reason for lost, reopen allowed', async () => {
    const cu = await sales.call('POST', '/api/customers', customer({ fullName: 'Status', phonePrimary: '0791110002' }));
    const inq = await sales.call('POST', '/api/inquiries', { customerId: cu.json.customer.id });
    const id = inq.json.inquiry.id;
    expect((await sales.call('POST', `/api/inquiries/${id}/status`, { to: 'converted' })).json.error.code).toBe('INVALID_TRANSITION');
    expect((await sales.call('POST', `/api/inquiries/${id}/status`, { to: 'contacted' })).status).toBe(200);
    expect((await sales.call('POST', `/api/inquiries/${id}/status`, { to: 'lost' })).json.error.code).toBe('REASON_REQUIRED');
    expect((await sales.call('POST', `/api/inquiries/${id}/status`, { to: 'lost', reason: 'too expensive' })).json.inquiry.lostReason).toBe('too expensive');
    expect((await sales.call('POST', `/api/inquiries/${id}/status`, { to: 'interested' })).json.error.code).toBe('INVALID_TRANSITION');
    expect((await sales.call('POST', `/api/inquiries/${id}/status`, { to: 'contacted', reason: 'customer came back' })).status).toBe(200);
  });

  it('converts into an order, preserving customer and communication history', async () => {
    const cu = await sales.call('POST', '/api/customers', customer({ fullName: 'Convert', phonePrimary: '0791110003' }));
    const inq = await sales.call('POST', '/api/inquiries', { customerId: cu.json.customer.id, guestCount: 80, city: 'Amman', kind: 'booking_request' });
    const id = inq.json.inquiry.id;
    await sales.call('POST', '/api/communications', { inquiryId: id, customerId: cu.json.customer.id, channel: 'whatsapp', direction: 'inbound', summary: 'asked about chocolate cart' });
    const conv = await sales.call('POST', `/api/inquiries/${id}/convert`, { event: { eventDate: '2026-12-20', plannedServiceStartAt: '2026-12-20T16:00:00+03:00', plannedServiceEndAt: '2026-12-20T19:00:00+03:00' } });
    expect(conv.status).toBe(201);
    const order = conv.json.order;
    expect(order.reference).toMatch(/^DJ-\d{4}-\d{6}$/);
    expect(order.operationalStatus).toBe('draft');
    expect(order.guestCount).toBe(80);
    expect(order.inquiryId).toBe(id);
    expect(order.history[0]).toMatchObject({ fromStatus: null, toStatus: 'draft' });
    const after = await sales.call('GET', `/api/inquiries/${id}`);
    expect(after.json.inquiry.status).toBe('converted');
    expect(after.json.order.reference).toBe(order.reference);
    const logs = await h.db.select().from(communicationLogs).where(eq(communicationLogs.inquiryId, id));
    expect(logs.some((l) => l.summary === 'asked about chocolate cart')).toBe(true);
    expect((await sales.call('POST', `/api/inquiries/${id}/convert`, { event: { eventDate: '2026-12-20', plannedServiceStartAt: '2026-12-20T16:00:00+03:00', plannedServiceEndAt: '2026-12-20T19:00:00+03:00' } })).json.error.code).toBe('INVALID_TRANSITION');
    const [row] = await h.db.select().from(orders).where(eq(orders.id, order.id));
    expect(row!.customerId).toBe(cu.json.customer.id);
  });

  it('assigns only to active users (inquiries.assign)', async () => {
    const gm = await h.as('general_manager');
    const inq = await gm.call('POST', '/api/inquiries', { contactName: 'A', contactPhone: '0791110004' });
    expect((await gm.call('POST', `/api/inquiries/${inq.json.inquiry.id}/assign`, { userId: sales.user.id })).status).toBe(200);
    expect((await gm.call('POST', `/api/inquiries/${inq.json.inquiry.id}/assign`, { userId: '00000000-0000-4000-8000-000000000001' })).status).toBe(400);
  });
});

describe('lookups', () => {
  it('lists for any signed-in user; only lookups.manage can change them', async () => {
    const ops = await h.as('operations_manager');
    const created = await ops.call('POST', '/api/event-types', { code: 'wedding', nameAr: 'حفل زفاف', nameEn: 'Wedding' });
    expect(created.status).toBe(201);
    const driver = await h.as('driver');
    expect((await driver.call('GET', '/api/lookups')).json.eventTypes.some((e: { code: string }) => e.code === 'wedding')).toBe(true);
    expect((await driver.call('POST', '/api/event-types', { code: 'x', nameAr: 'x', nameEn: 'x' })).status).toBe(403);
    const zone = await ops.call('POST', '/api/transportation-zones', { code: 'amman-west', nameAr: 'عمان الغربية', nameEn: 'West Amman', fee: '10.000', estimatedTravelMinutes: 30 });
    expect(zone.json.item.fee).toBe('10.000');
  });
});
