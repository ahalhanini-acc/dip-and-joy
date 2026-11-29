/**
 * Step 2 (performance): the order response is now ONE query with nested JSON. It must return exactly what the
 * previous separate selects returned — same keys, same values, same formats (dates, timestamps, numerics).
 */
import { cartTypes, cartUnits, orderCarts, orderStatusHistory, resourceReservations, users } from '@dj/db';
import { asc, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, type Harness } from './helpers';

let h: Harness;
beforeAll(async () => {
  h = await setup();
});
afterAll(async () => h.close());

/** The pre-Step-2 implementation of the nested parts, kept here as the reference. */
async function legacyNested(id: string) {
  const db = h.db;
  const carts = await db
    .select({ cart: orderCarts, typeAr: cartTypes.nameAr, typeEn: cartTypes.nameEn, unitCode: cartUnits.assetCode })
    .from(orderCarts)
    .innerJoin(cartTypes, eq(cartTypes.id, orderCarts.cartTypeId))
    .leftJoin(cartUnits, eq(cartUnits.id, orderCarts.cartUnitId))
    .where(eq(orderCarts.orderId, id))
    .orderBy(asc(orderCarts.sortOrder));
  const reservations = await db.select().from(resourceReservations).where(eq(resourceReservations.orderId, id)).orderBy(desc(resourceReservations.createdAt));
  const history = await db.select({ h: orderStatusHistory, userName: users.fullName }).from(orderStatusHistory).leftJoin(users, eq(users.id, orderStatusHistory.changedBy)).where(eq(orderStatusHistory.orderId, id)).orderBy(asc(orderStatusHistory.changedAt));
  return JSON.parse(JSON.stringify({
    carts: carts.map((c) => ({ ...c.cart, cartType: { nameAr: c.typeAr, nameEn: c.typeEn }, unitCode: c.unitCode })),
    reservations,
    history: history.map((x) => ({ ...x.h, userName: x.userName })),
  }));
}

describe('order response in one query', () => {
  it('matches the previous separate selects exactly (carts with and without unit, reservations, history)', async () => {
    const ops = await h.as('operations_manager');
    const sales = await h.as('sales_cs');
    const type = (await ops.call('POST', '/api/cart-types', { code: 'dto-cart', nameAr: 'عربة', nameEn: 'Cart', setupMinutes: 30, cleanupMinutes: 45 })).json.item.id;
    const unit = (await ops.call('POST', '/api/cart-units', { assetCode: 'DTO-1', cartTypeId: type })).json.item.id;
    const customerId = (await sales.call('POST', '/api/customers', { fullName: 'DTO Customer', phonePrimary: '0790002222' })).json.customer.id;
    const day = '2027-02-14';
    const o = (await ops.call('POST', '/api/orders', { customerId, guestCount: 12, event: { eventDate: day, plannedServiceStartAt: `${day}T16:00:00+03:00`, plannedServiceEndAt: `${day}T18:30:00+03:00` }, carts: [{ cartTypeId: type, cartUnitId: unit, extraHours: '1.5' }, { cartTypeId: type }] })).json.order;
    await ops.call('POST', `/api/orders/${o.id}/hold`);
    const res = await ops.call('GET', `/api/orders/${o.id}`);
    expect(res.status).toBe(200);
    const legacy = await legacyNested(o.id);
    expect(legacy.carts).toHaveLength(2);
    expect(legacy.reservations.length).toBeGreaterThan(0);
    expect(legacy.history.length).toBeGreaterThan(0);
    expect(res.json.order.carts).toEqual(legacy.carts);
    expect(res.json.order.reservations).toEqual(legacy.reservations);
    expect(res.json.order.history).toEqual(legacy.history);
  });
});
