import { orderStatusHistory, orders, resourceReservations } from '@dj/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, type Harness } from './helpers';

let h: Harness;
let ops: Awaited<ReturnType<Harness['as']>>;
let cartTypeId: string;
let unitA: string;
let unitB: string;
let customerId: string;

const event = (day: string, startH = 16, endH = 19) => ({
  eventDate: day,
  plannedServiceStartAt: `${day}T${String(startH).padStart(2, '0')}:00:00+03:00`,
  plannedServiceEndAt: `${day}T${String(endH).padStart(2, '0')}:00:00+03:00`,
});

async function newOrder(day: string, unit: string | null = unitA, startH = 16, endH = 19) {
  const res = await ops.call('POST', '/api/orders', { customerId, event: event(day, startH, endH), carts: [{ cartTypeId, cartUnitId: unit }] });
  expect(res.status).toBe(201);
  return res.json.order;
}

beforeAll(async () => {
  h = await setup();
  ops = await h.as('operations_manager');
  const t = await ops.call('POST', '/api/cart-types', { code: 'chocolate', nameAr: 'عربة الشوكولاتة', nameEn: 'Chocolate cart', setupMinutes: 60, cleanupMinutes: 60 });
  cartTypeId = t.json.item.id;
  unitA = (await ops.call('POST', '/api/cart-units', { assetCode: 'CART-001', cartTypeId })).json.item.id;
  unitB = (await ops.call('POST', '/api/cart-units', { assetCode: 'CART-002', cartTypeId })).json.item.id;
  const sales = await h.as('sales_cs');
  customerId = (await sales.call('POST', '/api/customers', { fullName: 'Booking Customer', phonePrimary: '0790001111' })).json.customer.id;
});
afterAll(async () => h.close());

describe('orders', () => {
  it('creates a draft with DJ-YYYY-NNNNNN reference, event, carts (type defaults) and history', async () => {
    const o = await newOrder('2027-01-10');
    expect(o.reference).toMatch(/^DJ-20\d\d-\d{6}$/);
    expect(o.operationalStatus).toBe('draft');
    // DJ-AUDIT-0009: the operations manager has no orders.view_financials, so the API leaves the status out;
    // the stored value is still the initial one.
    expect(o).not.toHaveProperty('financialStatus');
    expect((await h.db.select({ f: orders.financialStatus }).from(orders).where(eq(orders.id, o.id)))[0]!.f).toBe('not_invoiced');
    expect(o.carts[0]).toMatchObject({ cartTypeId, cartUnitId: unitA, serviceMinutes: 120, staffCount: 1 });
    expect(o.history).toHaveLength(1);
    expect(o.editable).toBe(true);
  });

  it('rejects a unit of a different type and end-before-start', async () => {
    const other = (await ops.call('POST', '/api/cart-types', { code: 'fruit', nameAr: 'فواكه', nameEn: 'Fruit cart' })).json.item.id;
    const bad = await ops.call('POST', '/api/orders', { customerId, event: event('2027-01-11'), carts: [{ cartTypeId: other, cartUnitId: unitA }] });
    expect(bad.json.error.code).toBe('CART_UNIT_TYPE_MISMATCH');
    const inverted = await ops.call('POST', '/api/orders', { customerId, event: { eventDate: '2027-01-11', plannedServiceStartAt: '2027-01-11T19:00:00+03:00', plannedServiceEndAt: '2027-01-11T16:00:00+03:00' }, carts: [] });
    expect(inverted.status).toBe(400);
  });

  it('protects against lost updates with rowVersion', async () => {
    const o = await newOrder('2027-01-12', null);
    expect((await ops.call('PATCH', `/api/orders/${o.id}`, { rowVersion: o.rowVersion, venueName: 'Hall A' })).status).toBe(200);
    const stale = await ops.call('PATCH', `/api/orders/${o.id}`, { rowVersion: o.rowVersion, venueName: 'Hall B' });
    expect(stale.status).toBe(409);
    expect(stale.json.error.code).toBe('STALE_VERSION');
  });
});

describe('state machine via API', () => {
  it('rejects skipping stages and setting status directly', async () => {
    const o = await newOrder('2027-01-13', null);
    const skip = await ops.call('POST', `/api/orders/${o.id}/transition`, { to: 'confirmed' });
    expect(skip.json.error.code).toBe('INVALID_TRANSITION');
    const patch = await ops.call('PATCH', `/api/orders/${o.id}`, { rowVersion: o.rowVersion, operationalStatus: 'operationally_closed' });
    expect(patch.status).toBe(200);
    expect(patch.json.order.operationalStatus).toBe('draft');
  });

  it('blocks a transition whose prerequisite module is not built yet (never silently passes)', async () => {
    const gm = await h.as('general_manager');
    const o = await newOrder('2027-01-14', null);
    const res = await gm.call('POST', `/api/orders/${o.id}/transition`, { to: 'quotation_prepared' });
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe('PREREQUISITE_MISSING');
    expect(res.json.error.details).toMatchObject({ requirement: 'quotation_version_exists' });
  });

  it('cancellation needs orders.cancel + reason, records history and releases holds', async () => {
    const o = await newOrder('2027-01-15', unitB);
    await ops.call('POST', `/api/orders/${o.id}/hold`);
    const driver = await h.as('driver');
    expect((await driver.call('POST', `/api/orders/${o.id}/cancel`, { reason: 'no' })).status).toBe(403);
    expect((await ops.call('POST', `/api/orders/${o.id}/transition`, { to: 'cancelled' })).json.error.code).toBe('REASON_REQUIRED');
    const res = await ops.call('POST', `/api/orders/${o.id}/cancel`, { reason: 'customer cancelled' });
    expect(res.json.order.operationalStatus).toBe('cancelled');
    expect(res.json.order.cancelReason).toBe('customer cancelled');
    expect(res.json.order.reservations.every((r: { status: string }) => r.status === 'cancelled')).toBe(true);
    const hist = await h.db.select().from(orderStatusHistory).where(eq(orderStatusHistory.orderId, o.id));
    expect(hist.map((x) => x.toStatus)).toEqual(['draft', 'cancelled']);
    expect((await ops.call('POST', `/api/orders/${o.id}/transition`, { to: 'draft' })).json.error.code).toBe('INVALID_TRANSITION');
  });
});

describe('reservations & conflicts', () => {
  it('holds a unit with setup/travel/cleanup buffers and an expiry', async () => {
    const o = await newOrder('2027-02-01');
    const res = await ops.call('POST', `/api/orders/${o.id}/hold`);
    expect(res.json.created).toHaveLength(1);
    const r = res.json.order.reservations[0];
    expect(r.status).toBe('hold');
    // service 16:00–19:00 (+03:00) ⇒ 13:00–19:00 UTC; buffers: setup 60 + travel 60 + extra 30 before, cleanup 60 + travel 60 + extra 30 after
    expect(new Date(r.startsAt).toISOString()).toBe('2027-02-01T10:30:00.000Z');
    expect(new Date(r.endsAt).toISOString()).toBe('2027-02-01T18:30:00.000Z');
    expect(r.holdExpiresAt).toBeTruthy();
    // idempotent: holding again creates nothing new
    expect((await ops.call('POST', `/api/orders/${o.id}/hold`)).json.created).toHaveLength(0);
  });

  it('rejects a conflicting booking of the same cart (buffers included), allows another unit', async () => {
    const first = await newOrder('2027-02-02', unitA, 16, 19);
    await ops.call('POST', `/api/orders/${first.id}/hold`);
    const clash = await newOrder('2027-02-02', unitA, 20, 22); // starts within cleanup/travel buffer
    const res = await ops.call('POST', `/api/orders/${clash.id}/hold`);
    expect(res.status).toBe(409);
    expect(res.json.error.code).toBe('RESOURCE_CONFLICT');
    const other = await newOrder('2027-02-02', unitB, 20, 22);
    expect((await ops.call('POST', `/api/orders/${other.id}/hold`)).json.created).toHaveLength(1);
  });

  it('simultaneous attempts on the same cart: exactly one wins (database exclusion constraint)', async () => {
    const a = await newOrder('2027-02-03', unitA);
    const b = await newOrder('2027-02-03', unitA);
    const results = await Promise.all([ops.call('POST', `/api/orders/${a.id}/hold`), ops.call('POST', `/api/orders/${b.id}/hold`)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)!.json.error.code).toBe('RESOURCE_CONFLICT');
  });

  it('expired holds stop blocking the cart', async () => {
    const a = await newOrder('2027-02-04', unitA);
    await ops.call('POST', `/api/orders/${a.id}/hold`);
    await h.db.update(resourceReservations).set({ holdExpiresAt: new Date(Date.now() - 1000) }).where(eq(resourceReservations.orderId, a.id));
    const b = await newOrder('2027-02-04', unitA);
    expect((await ops.call('POST', `/api/orders/${b.id}/hold`)).json.created).toHaveLength(1);
    const [old] = await h.db.select().from(resourceReservations).where(eq(resourceReservations.orderId, a.id));
    expect(old!.status).toBe('expired');
  });

  it('maintenance blocks make a unit unavailable; availability reflects it', async () => {
    const block = await ops.call('POST', '/api/reservations', { resourceType: 'cart_unit', resourceId: unitB, purpose: 'maintenance', startsAt: '2027-02-05T06:00:00Z', endsAt: '2027-02-05T20:00:00Z' });
    expect(block.status).toBe(201);
    const o = await newOrder('2027-02-05', unitB);
    expect((await ops.call('POST', `/api/orders/${o.id}/hold`)).json.error.code).toBe('RESOURCE_CONFLICT');
    const avail = await ops.call('GET', `/api/availability?cartTypeId=${cartTypeId}&from=2027-02-05T10:00:00Z&to=2027-02-05T12:00:00Z`);
    const b = avail.json.items.find((u: { id: string }) => u.id === unitB);
    expect(b.available).toBe(false);
    expect((await ops.call('POST', `/api/reservations/${block.json.reservation.id}/release`, { reason: 'repair finished' })).json.reservation.status).toBe('released');
    expect((await ops.call('POST', `/api/orders/${o.id}/hold`)).json.created).toHaveLength(1);
  });

  it('a hold cannot be confirmed before the customer accepted (order not confirmed)', async () => {
    const o = await newOrder('2027-02-06', unitA);
    const held = await ops.call('POST', `/api/orders/${o.id}/hold`);
    const res = await ops.call('POST', `/api/reservations/${held.json.created[0]}/confirm`);
    expect(res.json.error.code).toBe('RESERVATION_NOT_CONFIRMABLE');
  });

  it('rescheduling moves reservations; a clash rolls everything back', async () => {
    const a = await newOrder('2027-02-07', unitA, 10, 12);
    await ops.call('POST', `/api/orders/${a.id}/hold`);
    const b = await newOrder('2027-02-07', unitA, 18, 21);
    await ops.call('POST', `/api/orders/${b.id}/hold`);
    const clash = await ops.call('POST', `/api/orders/${b.id}/reschedule`, { rowVersion: b.rowVersion, event: event('2027-02-07', 11, 13), reason: 'customer asked' });
    expect(clash.json.error.code).toBe('RESOURCE_CONFLICT');
    const still = await ops.call('GET', `/api/orders/${b.id}`);
    expect(new Date(still.json.order.event.plannedServiceStartAt).toISOString()).toBe('2027-02-07T15:00:00.000Z');
    const ok = await ops.call('POST', `/api/orders/${b.id}/reschedule`, { rowVersion: b.rowVersion, event: event('2027-02-08', 18, 21), reason: 'moved a day' });
    expect(ok.status).toBe(200);
    expect(new Date(ok.json.order.reservations[0].startsAt).toISOString()).toBe('2027-02-08T12:30:00.000Z');
  });

  it('changing the cart unit releases the old hold; calendar shows events and reservations', async () => {
    const o = await newOrder('2027-02-09', unitA);
    await ops.call('POST', `/api/orders/${o.id}/hold`);
    const res = await ops.call('PUT', `/api/orders/${o.id}/carts`, { rowVersion: o.rowVersion, carts: [{ id: o.carts[0].id, cartTypeId, cartUnitId: unitB }] });
    expect(res.status).toBe(200);
    expect(res.json.order.reservations[0].status).toBe('cancelled');
    const cal = await ops.call('GET', '/api/calendar?from=2027-02-09T00:00:00Z&to=2027-02-10T00:00:00Z');
    expect(cal.json.events.some((e: { reference: string }) => e.reference === o.reference)).toBe(true);
  });
});

describe('cart units', () => {
  it('status changes are recorded; retiring with future bookings is refused; retired is final', async () => {
    const u = (await ops.call('POST', '/api/cart-units', { assetCode: 'CART-009', cartTypeId })).json.item.id;
    const o = await newOrder('2027-03-01', u);
    await ops.call('POST', `/api/orders/${o.id}/hold`);
    expect((await ops.call('POST', `/api/cart-units/${u}/status`, { to: 'retired', reason: 'old' })).json.error.code).toBe('CART_UNIT_UNAVAILABLE');
    expect((await ops.call('POST', `/api/cart-units/${u}/status`, { to: 'cleaning', reason: 'after event' })).json.item.status).toBe('cleaning');
    await ops.call('POST', `/api/orders/${o.id}/cancel`, { reason: 'cancelled' });
    expect((await ops.call('POST', `/api/cart-units/${u}/status`, { to: 'retired', reason: 'old' })).json.item.status).toBe('retired');
    expect((await ops.call('POST', `/api/cart-units/${u}/status`, { to: 'available', reason: 'back' })).json.error.code).toBe('INVALID_TRANSITION');
    const hist = await ops.call('GET', `/api/cart-units/${u}/history`);
    expect(hist.json.items.map((x: { toStatus: string }) => x.toStatus)).toEqual(['retired', 'cleaning', 'available']);
  });
});
