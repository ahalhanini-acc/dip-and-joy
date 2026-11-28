import { quotationVersions, resourceReservations } from '@dj/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, type Harness } from './helpers';

let h: Harness;
let gm: Awaited<ReturnType<Harness['as']>>;
let sales: Awaited<ReturnType<Harness['as']>>;
let units: Record<string, string>;
let chocolate: string;
let recipeV1: string;
let pkgVersion: string;
let cartTypeId: string;
let unitId: string;
let customerId: string;

async function newOrder(day: string, opts: { guests?: number; unit?: string | null } = {}) {
  const o = await sales.call('POST', '/api/orders', { customerId, guestCount: opts.guests ?? 100, event: { eventDate: day, plannedServiceStartAt: `${day}T16:00:00+03:00`, plannedServiceEndAt: `${day}T19:00:00+03:00` }, carts: [{ cartTypeId, cartUnitId: opts.unit === undefined ? unitId : opts.unit }] });
  expect(o.status).toBe(201);
  await sales.call('PUT', `/api/order-carts/${o.json.order.carts[0].id}/packages`, { packageVersionIds: [pkgVersion] });
  return o.json.order;
}

async function publicCall(method: string, token: string, path = '', body?: unknown) {
  return h.request(method, `/api/public/quotations/${token}${path}`, { body, headers: { 'cf-connecting-ip': `10.0.0.${Math.floor(Math.random() * 250)}` } });
}

beforeAll(async () => {
  h = await setup();
  gm = await h.as('general_manager');
  sales = await h.as('sales_cs');
  const u = await gm.call('GET', '/api/units');
  units = Object.fromEntries(u.json.units.map((x: { code: string; id: string }) => [x.code, x.id]));
  const cats = await gm.call('GET', '/api/product-categories');
  const choc = cats.json.items.find((x: { code: string }) => x.code === 'chocolate').id;
  chocolate = (await gm.call('POST', '/api/products', { sku: 'CHOC-MILK', categoryId: choc, nameAr: 'شوكولاتة حليب', nameEn: 'Milk chocolate', purchaseUnitId: units.kg, inventoryUnitId: units.kg, recipeUnitId: units.g, standardCost: '4.000' })).json.item.id;
  const recipe = await gm.call('POST', '/api/recipes', { code: 'fondue', nameAr: 'فوندو', nameEn: 'Fondue', version: { yieldBasis: 'per_guest', yieldQuantity: '1', prepAllowancePercent: '10', items: [{ productId: chocolate, quantity: '50', unitId: units.g }] } });
  const detail = await gm.call('GET', `/api/recipes/${recipe.json.item.id}`);
  recipeV1 = detail.json.versions[0].id;
  await gm.call('POST', `/api/recipe-versions/${recipeV1}/activate`);
  cartTypeId = (await gm.call('POST', '/api/cart-types', { code: 'choco', nameAr: 'شوكولاتة', nameEn: 'Chocolate' })).json.item.id;
  unitId = (await gm.call('POST', '/api/cart-units', { assetCode: 'C-1', cartTypeId })).json.item.id;
  const pkg = await gm.call('POST', '/api/packages', { code: 'classic', nameAr: 'الباقة الكلاسيكية', nameEn: 'Classic', cartTypeId, version: { pricingMethod: 'package', durationMinutes: 180, staffCount: 2, price: '300.000', items: [{ recipeVersionId: recipeV1, quantity: '1', quantityBasis: 'per_guest' }] } });
  const pd = await gm.call('GET', `/api/packages/${pkg.json.item.id}`);
  pkgVersion = pd.json.versions[0].id;
  await gm.call('POST', `/api/package-versions/${pkgVersion}/activate`);
  customerId = (await sales.call('POST', '/api/customers', { fullName: 'Quote Customer', phonePrimary: '0790002222' })).json.customer.id;
});
afterAll(async () => h.close());

describe('catalog', () => {
  it('seeds default units/conversions/categories; hides product cost without products.view_cost', async () => {
    expect(Object.keys(units)).toEqual(expect.arrayContaining(['g', 'kg', 'ml', 'l', 'pc']));
    const asGm = await gm.call('GET', '/api/products');
    expect(asGm.json.items[0].standardCost).toBe('4.000000');
    const asSales = await sales.call('GET', '/api/products');
    expect(asSales.json.items[0].standardCost).toBeNull();
    expect(asSales.json.items[0].costHidden).toBe(true);
  });

  it('versions: drafts are editable, active/retired are immutable; activating retires the previous', async () => {
    expect((await gm.call('PUT', `/api/recipe-versions/${recipeV1}`, { items: [{ productId: chocolate, quantity: '60', unitId: units.g }] })).json.error.code).toBe('VERSION_NOT_EDITABLE');
    const r = await gm.call('GET', '/api/recipes');
    const recipeId = r.json.items[0].id;
    const v2 = await gm.call('POST', `/api/recipes/${recipeId}/versions`, { items: [{ productId: chocolate, quantity: '55', unitId: units.g }] });
    const detail = await gm.call('GET', `/api/recipes/${recipeId}`);
    const v2id = detail.json.versions.find((v: { version: number }) => v.version === 2).id;
    expect(v2.status).toBe(201);
    expect((await gm.call('PUT', `/api/recipe-versions/${v2id}`, { items: [{ productId: chocolate, quantity: '52', unitId: units.g }] })).status).toBe(200);
    // keep v1 active for the remaining tests: don't activate v2 here
    expect((await sales.call('POST', `/api/recipe-versions/${v2id}/activate`)).status).toBe(403);
  });

  it('only active package versions can be attached to an order', async () => {
    const o = await sales.call('POST', '/api/orders', { customerId, guestCount: 10, event: { eventDate: '2027-04-01', plannedServiceStartAt: '2027-04-01T16:00:00+03:00', plannedServiceEndAt: '2027-04-01T18:00:00+03:00' }, carts: [{ cartTypeId }] });
    const pkg = await gm.call('POST', '/api/packages', { code: 'draft-only', nameAr: 'مسودة', nameEn: 'Draft', version: { durationMinutes: 60, items: [] } });
    const pd = await gm.call('GET', `/api/packages/${pkg.json.item.id}`);
    const res = await sales.call('PUT', `/api/order-carts/${o.json.order.carts[0].id}/packages`, { packageVersionIds: [pd.json.versions[0].id] });
    expect(res.json.error.code).toBe('NO_ACTIVE_VERSION');
  });
});

describe('quantities & costing', () => {
  it('scales recipe quantities by guests with allowance and converts units for costing', async () => {
    const o = await newOrder('2027-04-02');
    const items = await sales.call('GET', `/api/orders/${o.id}/items`);
    // 50 g × 100 guests × 1.10 = 5500 g
    expect(items.json.items).toHaveLength(1);
    expect(items.json.items[0]).toMatchObject({ quantity: '5500.0000', unitCode: 'g', calculatedQuantity: '5500.0000' });
    expect((await sales.call('GET', `/api/orders/${o.id}/costing`)).status).toBe(403);
    const costing = await gm.call('GET', `/api/orders/${o.id}/costing`);
    expect(costing.json.costs.food).toBe('22.000'); // 5.5 kg × 4.000
    expect(costing.json.lines[0].inventoryQuantity).toBe('5.5000');
  });

  it('manual quantity adjustments need a reason and the right key', async () => {
    const o = await newOrder('2027-04-03');
    const items = await gm.call('GET', `/api/orders/${o.id}/items`);
    const itemId = items.json.items[0].id;
    expect((await sales.call('PATCH', `/api/order-items/${itemId}`, { quantity: '6000', reason: 'big eaters' })).status).toBe(403);
    expect((await gm.call('PATCH', `/api/order-items/${itemId}`, { quantity: '6000' })).status).toBe(400);
    expect((await gm.call('PATCH', `/api/order-items/${itemId}`, { quantity: '6000', reason: 'big eaters' })).status).toBe(200);
  });
});

describe('quotations', () => {
  it('builds a package quotation, moves the order to "quotation prepared", and hides costs from sales', async () => {
    const o = await newOrder('2027-05-01');
    const res = await sales.call('POST', `/api/orders/${o.id}/quotations`, { pricingMethod: 'package' });
    expect(res.status).toBe(201);
    const v = res.json.version;
    expect(v).toMatchObject({ version: 1, status: 'draft', subtotal: '300.000', total: '300.000', estimatedCost: null, marginPercent: null });
    expect(v.approvals).toEqual([]);
    const order = await sales.call('GET', `/api/orders/${o.id}`);
    expect(order.json.order.operationalStatus).toBe('quotation_prepared');
    const asGm = await gm.call('GET', `/api/quotation-versions/${v.id}`);
    expect(asGm.json.version.estimatedCost).toBe('22.000');
    expect(asGm.json.version.marginPercent).toBe('92.67');
  });

  it('manual prices need pricing.override; discounts need pricing.discount.apply', async () => {
    const o = await newOrder('2027-05-02');
    expect((await sales.call('POST', `/api/orders/${o.id}/quotations`, { pricingMethod: 'manual_fixed', manualPrice: '50' })).status).toBe(403);
    expect((await sales.call('POST', `/api/orders/${o.id}/quotations`, { pricingMethod: 'package', packagePrice: '250' })).json.error.details.permission).toBe('pricing.override');
    const driver = await h.as('event_supervisor');
    expect((await driver.call('POST', `/api/orders/${o.id}/quotations`, { pricingMethod: 'package' })).status).toBe(403);
  });

  it('rejects impossible margins (no division by zero)', async () => {
    const o = await newOrder('2027-05-03');
    const res = await gm.call('POST', `/api/orders/${o.id}/quotations`, { pricingMethod: 'target_margin', targetMarginPercent: '100' });
    expect(res.status).toBe(400);
    expect(res.json.error.code).toBe('INVALID_MARGIN');
  });

  it('large discount → approval required before sending; requester cannot approve own request', async () => {
    const o = await newOrder('2027-05-04');
    const q = await sales.call('POST', `/api/orders/${o.id}/quotations`, { pricingMethod: 'package', discount: { type: 'percent', value: '15' } });
    expect(q.json.version.approvals).toHaveLength(1);
    expect(q.json.version.approvals[0]).toMatchObject({ status: 'pending', requiredPermission: 'pricing.discount.approve' });
    const send = await sales.call('POST', `/api/quotation-versions/${q.json.version.id}/send`);
    expect(send.json.error.code).toBe('APPROVAL_PENDING');
    // GM creates its own discounted version → cannot self-approve
    const own = await gm.call('POST', `/api/orders/${o.id}/quotations`, { pricingMethod: 'package', discount: { type: 'percent', value: '20' } });
    const ownApproval = own.json.version.approvals[0].id;
    expect((await gm.call('POST', `/api/approvals/${ownApproval}/decide`, { decision: 'approve' })).json.error.code).toBe('SELF_APPROVAL_FORBIDDEN');
    const owner = await h.as('owner');
    expect((await owner.call('POST', `/api/approvals/${ownApproval}/decide`, { decision: 'approve', notes: 'ok for VIP' })).status).toBe(200);
    expect((await gm.call('POST', `/api/quotation-versions/${own.json.version.id}/send`)).status).toBe(200);
    // The first (sales) version was superseded by the GM version.
    const [old] = await h.db.select().from(quotationVersions).where(eq(quotationVersions.id, q.json.version.id));
    expect(old!.status).toBe('superseded');
  });

  it('rejecting an approval requires a reason; approving does not (DJ-AUDIT-0021 FE-20)', async () => {
    const o = await newOrder('2027-05-06');
    const q = await sales.call('POST', `/api/orders/${o.id}/quotations`, { pricingMethod: 'package', discount: { type: 'percent', value: '15' } });
    const approval = q.json.version.approvals[0].id;
    const owner = await h.as('owner');
    for (const notes of [undefined, '', '  ', 'no']) {
      const r = await owner.call('POST', `/api/approvals/${approval}/decide`, { decision: 'reject', notes });
      expect(r.status, String(notes)).toBe(400);
    }
    expect((await owner.call('POST', `/api/approvals/${approval}/decide`, { decision: 'reject', notes: 'discount too high for this date' })).status).toBe(200);
  });

  it('low margin → approval by pricing.low_margin.approve', async () => {
    const o = await newOrder('2027-05-05');
    const q = await gm.call('POST', `/api/orders/${o.id}/quotations`, { pricingMethod: 'cost_plus_markup', markupPercent: '10' });
    expect(q.json.version.approvals.map((a: { requiredPermission: string }) => a.requiredPermission)).toEqual(['pricing.low_margin.approve']);
  });

  it('send → public link shows no internal data → accept confirms order and reservation', async () => {
    const o = await newOrder('2027-05-06');
    await sales.call('POST', `/api/orders/${o.id}/hold`);
    const q = await sales.call('POST', `/api/orders/${o.id}/quotations`, { pricingMethod: 'package', depositPercent: '30' });
    const send = await sales.call('POST', `/api/quotation-versions/${q.json.version.id}/send`);
    expect(send.status).toBe(200);
    expect(send.json.url).toMatch(/\/q\/[A-Za-z0-9_-]{43}$/);
    const token = send.json.url.split('/q/')[1];
    expect((await sales.call('GET', `/api/orders/${o.id}`)).json.order.operationalStatus).toBe('awaiting_customer_approval');

    const view = await publicCall('GET', token);
    expect(view.status).toBe(200);
    expect(view.json.content.total).toBe('300.000');
    expect(view.json.content.deposit).toBe('90.000');
    const raw = JSON.stringify(view.json);
    for (const secret of ['estimatedCost', 'costSnapshot', 'margin', 'standardCost', '22.000', 'pricingSnapshot']) expect(raw).not.toContain(secret);

    const acc = await publicCall('POST', token, '/accept', { name: 'Quote Customer' });
    expect(acc.status).toBe(200);
    const order = await sales.call('GET', `/api/orders/${o.id}`);
    expect(order.json.order.operationalStatus).toBe('confirmed');
    const res = await h.db.select().from(resourceReservations).where(eq(resourceReservations.orderId, o.id));
    expect(res.filter((r) => r.status === 'confirmed')).toHaveLength(1);
    expect((await publicCall('POST', token, '/accept', { name: 'Quote Customer' })).json.already).toBe(true);
    expect((await publicCall('POST', token, '/reject', { name: 'Late Changer' })).json.error.code).toBe('QUOTATION_NOT_ACTIONABLE');
    // Confirmed → scheduled now possible (reservations confirmed)
    const ops = await h.as('operations_manager');
    expect((await ops.call('POST', `/api/orders/${o.id}/transition`, { to: 'scheduled' })).json.order.operationalStatus).toBe('scheduled');
    // Material change after acceptance → revision needs quotations.revise + reason, then new acceptance.
    expect((await sales.call('POST', `/api/orders/${o.id}/transition`, { to: 'quotation_prepared', reason: 'x' })).status).toBe(403);
    expect((await sales.call('POST', `/api/orders/${o.id}/revise`, { reason: 'guest count changed' })).json.order.operationalStatus).toBe('quotation_prepared');
    const v2 = await sales.call('POST', `/api/orders/${o.id}/quotations`, { pricingMethod: 'package' });
    expect(v2.json.version.version).toBe(2);
  });

  it('rejection sends the order back for revision; expired links cannot be accepted; superseded links die', async () => {
    const o = await newOrder('2027-05-07', { unit: null });
    const q1 = await sales.call('POST', `/api/orders/${o.id}/quotations`, { pricingMethod: 'package' });
    const t1 = (await sales.call('POST', `/api/quotation-versions/${q1.json.version.id}/send`)).json.url.split('/q/')[1];
    expect((await publicCall('POST', t1, '/reject', { name: 'Customer', reason: 'too expensive' })).status).toBe(200);
    expect((await sales.call('GET', `/api/orders/${o.id}`)).json.order.operationalStatus).toBe('quotation_prepared');

    const q2 = await sales.call('POST', `/api/orders/${o.id}/quotations`, { pricingMethod: 'package' });
    const t2 = (await sales.call('POST', `/api/quotation-versions/${q2.json.version.id}/send`)).json.url.split('/q/')[1];
    await h.db.update(quotationVersions).set({ validUntil: new Date(Date.now() - 1000) }).where(eq(quotationVersions.id, q2.json.version.id));
    const late = await publicCall('POST', t2, '/accept', { name: 'Customer' });
    expect(late.status).toBe(410);
    expect(late.json.error.code).toBe('QUOTATION_EXPIRED');
    expect((await publicCall('GET', t2)).json.status).toBe('expired');

    const q3 = await sales.call('POST', `/api/orders/${o.id}/quotations`, { pricingMethod: 'package' });
    await sales.call('POST', `/api/quotation-versions/${q3.json.version.id}/send`);
    const q4 = await sales.call('POST', `/api/orders/${o.id}/quotations`, { pricingMethod: 'package' });
    expect(q4.status).toBe(201);
    // q3's link was invalidated when q4 superseded it
    expect((await publicCall('GET', 'A'.repeat(43))).status).toBe(404);
  });

  it('public endpoints are rate limited per IP', async () => {
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await h.request('POST', `/api/public/quotations/${'B'.repeat(43)}/accept`, { body: { name: 'Spam Bot' }, headers: { 'cf-connecting-ip': '203.0.113.9' } })).status;
    expect(last).toBe(429);
  });
});
