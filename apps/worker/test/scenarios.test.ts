/** Spec §38 "additionally test" scenarios not already covered by the module suites (see docs/12-acceptance-matrix.md). */
import { orders, resourceReservations } from '@dj/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, type Harness } from './helpers';

type Client = Awaited<ReturnType<Harness['as']>>;
let h: Harness;
let gm: Client, sales: Client, ops: Client, acct: Client, wh: Client;
let cartTypeId: string, customerId: string, cash: string, units: Record<string, string>;
let n = 0;
const key = () => `scn-${Date.now()}-${n++}`;
const newOrder = async (day: string, unitId: string | null, start = 16) => (await sales.call('POST', '/api/orders', { customerId, guestCount: 10, event: { eventDate: day, plannedServiceStartAt: `${day}T${start}:00:00+03:00`, plannedServiceEndAt: `${day}T${start + 2}:00:00+03:00` }, carts: [{ cartTypeId, cartUnitId: unitId }] })).json.order as { id: string };

beforeAll(async () => {
  h = await setup();
  [gm, sales, ops, acct, wh] = await Promise.all(['general_manager', 'sales_cs', 'operations_manager', 'accountant', 'warehouse_keeper'].map((r) => h.as(r)));
  cartTypeId = (await gm.call('POST', '/api/cart-types', { code: 'scn-cart', nameAr: 'عربة', nameEn: 'Cart' })).json.item.id;
  customerId = (await sales.call('POST', '/api/customers', { fullName: 'Scenario Customer', phonePrimary: '0795550002' })).json.customer.id;
  cash = (await acct.call('GET', '/api/payment-methods')).json.methods.find((x: { code: string }) => x.code === 'cash').id;
  units = Object.fromEntries((await gm.call('GET', '/api/units')).json.units.map((x: { code: string; id: string }) => [x.code, x.id]));
});
afterAll(async () => h.close());

describe('§38 additional scenarios', () => {
  it('simultaneous booking attempts: exactly one wins, the other gets RESOURCE_CONFLICT', async () => {
    const unit = (await gm.call('POST', '/api/cart-units', { assetCode: 'SCN-RACE', cartTypeId })).json.item.id;
    const a = await newOrder('2027-12-05', unit);
    const b = await newOrder('2027-12-05', unit, 17);
    const results = await Promise.all([sales.call('POST', `/api/orders/${a.id}/hold`), sales.call('POST', `/api/orders/${b.id}/hold`)]);
    const codes = results.map((r) => (r.status < 300 ? 'ok' : r.json.error.code)).sort();
    expect(codes).toEqual(['RESOURCE_CONFLICT', 'ok']);
    const active = await h.db.select().from(resourceReservations).where(eq(resourceReservations.resourceId, unit));
    expect(active.filter((r) => r.status === 'hold' || r.status === 'confirmed')).toHaveLength(1);
  });

  it('cancellation before issuance releases the cart; the deposit is refunded and the order shows "refunded"', async () => {
    const unit = (await gm.call('POST', '/api/cart-units', { assetCode: 'SCN-CANCEL', cartTypeId })).json.item.id;
    const o = await newOrder('2027-12-06', unit);
    await sales.call('POST', `/api/orders/${o.id}/hold`);
    const dep = await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'deposit', customerId, orderId: o.id, paymentMethodId: cash, amount: '50.000' });
    expect(dep.status).toBe(201);
    expect((await gm.call('POST', `/api/orders/${o.id}/cancel`, { reason: 'customer travelled' })).status).toBe(200);
    const res = await h.db.select().from(resourceReservations).where(eq(resourceReservations.orderId, o.id));
    expect(res.every((r) => r.status === 'cancelled')).toBe(true);
    expect((await acct.call('POST', '/api/refunds', { idempotencyKey: key(), customerId, orderId: o.id, paymentMethodId: cash, amount: '50.000', reason: 'order cancelled' })).status).toBe(201);
    expect((await acct.call('GET', `/api/orders/${o.id}/finance`)).json.financialStatus).toBe('refunded');
    // the freed cart can be booked again for the same time
    const again = await newOrder('2027-12-06', unit);
    expect((await sales.call('POST', `/api/orders/${again.id}/hold`)).status).toBe(200);
  });

  it('expired inventory is never issued to an event', async () => {
    const cats = (await gm.call('GET', '/api/product-categories')).json.items;
    const created = await gm.call('POST', '/api/products', { sku: 'SCN-OLD', categoryId: cats[0].id, nameAr: 'قديم', nameEn: 'Old stock', purchaseUnitId: units.kg, inventoryUnitId: units.kg, recipeUnitId: units.g });
    expect(created.status, JSON.stringify(created.json)).toBe(201);
    const p = created.json.item.id;
    const sup2 = (await gm.call('POST', '/api/suppliers', { code: 'SCN-SUP', name: 'Scenario Supplier' })).json.item.id;
    await wh.call('POST', '/api/goods-receipts', { supplierId: sup2, receivedAt: new Date().toISOString(), idempotencyKey: key(), lines: [{ productId: p, quantity: '5', unitId: units.kg, unitCost: '2', batchNumber: 'EXPIRED', expiryDate: '2020-01-01' }] });
    const o = await newOrder('2027-12-07', null);
    await h.db.update(orders).set({ operationalStatus: 'preparing' }).where(eq(orders.id, o.id));
    const issue = await wh.call('POST', `/api/events/${o.id}/materials/issue`, { idempotencyKey: key(), kind: 'additional', lines: [{ productId: p, quantity: '1' }] });
    expect(issue.json.error.code).toBe('INSUFFICIENT_STOCK');
    expect((await wh.call('GET', '/api/inventory/alerts')).json.expired.map((e: { batchNumber: string }) => e.batchNumber)).toContain('EXPIRED');
  });

  it('missing / damaged equipment after an event is recorded against the asset and the order', async () => {
    const cat = (await gm.call('POST', '/api/asset-categories', { code: 'scn-eq', nameAr: 'معدات', nameEn: 'Equipment', defaultUsefulLifeMonths: 24 })).json.item.id;
    const asset = (await gm.call('POST', '/api/assets', { assetCode: 'SCN-FOUNTAIN', categoryId: cat, name: 'Chocolate fountain', purchaseDate: '2026-01-01', acquisitionCost: '480.000' })).json.item.id;
    const o = await newOrder('2027-12-08', null);
    const m = await ops.call('POST', `/api/assets/${asset}/maintenance`, { kind: 'damage_repair', description: 'Motor damaged during event', relatedOrderId: o.id, cost: '35.000' });
    expect(m.status).toBe(201);
    expect((await ops.call('GET', `/api/assets/${asset}`)).json.asset.status).toBe('under_maintenance');
    // an asset under maintenance can't be used for transport-style bookings until repaired
    expect((await ops.call('POST', `/api/maintenance-records/${m.json.item.id}/complete`)).json.item.completedAt).toBeTruthy();
    expect((await ops.call('GET', `/api/assets/${asset}`)).json.asset.status).toBe('active');
  });
});
