import { cartUnits, stockMovements } from '@dj/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, type Harness } from './helpers';

type Client = Awaited<ReturnType<Harness['as']>>;
let h: Harness;
let gm: Client;
let ops: Client;
let sales: Client;
let sup: Client;
let wh: Client;
let units: Record<string, string>;
let choc: string;
let pkgVersion: string;
let cartTypeId: string;
let customerId: string;
let unitSeq = 0;
let n = 0;
const key = () => `evt-key-${Date.now()}-${n++}`;

/** Creates an order and drives it to `scheduled` (quotation sent → customer accepts → schedule). */
async function scheduledOrder(day: string) {
  const unit = (await gm.call('POST', '/api/cart-units', { assetCode: `EV-${unitSeq++}`, cartTypeId })).json.item.id;
  const o = (await sales.call('POST', '/api/orders', { customerId, guestCount: 20, event: { eventDate: day, plannedServiceStartAt: `${day}T16:00:00+03:00`, plannedServiceEndAt: `${day}T19:00:00+03:00` }, carts: [{ cartTypeId, cartUnitId: unit }] })).json.order;
  await sales.call('PUT', `/api/order-carts/${o.carts[0].id}/packages`, { packageVersionIds: [pkgVersion] });
  await sales.call('POST', `/api/orders/${o.id}/hold`);
  const q = await sales.call('POST', `/api/orders/${o.id}/quotations`, { pricingMethod: 'package' });
  const token = (await sales.call('POST', `/api/quotation-versions/${q.json.version.id}/send`)).json.url.split('/q/')[1];
  expect((await h.request('POST', `/api/public/quotations/${token}/accept`, { body: { name: 'Event Customer' }, headers: { 'cf-connecting-ip': `10.1.0.${n++ % 250}` } })).status).toBe(200);
  expect((await ops.call('POST', `/api/orders/${o.id}/transition`, { to: 'scheduled' })).json.order.operationalStatus).toBe('scheduled');
  return { id: o.id as string, unit };
}

const status = async (id: string) => (await gm.call('GET', `/api/events/${id}`)).json.event.status;

beforeAll(async () => {
  h = await setup();
  gm = await h.as('general_manager');
  ops = await h.as('operations_manager');
  sales = await h.as('sales_cs');
  sup = await h.as('event_supervisor');
  wh = await h.as('warehouse_keeper');
  units = Object.fromEntries((await gm.call('GET', '/api/units')).json.units.map((x: { code: string; id: string }) => [x.code, x.id]));
  const cats = (await gm.call('GET', '/api/product-categories')).json.items;
  choc = (await gm.call('POST', '/api/products', { sku: 'EV-CHOC', categoryId: cats.find((c: { code: string }) => c.code === 'chocolate').id, nameAr: 'شوكولاتة', nameEn: 'Chocolate', purchaseUnitId: units.kg, inventoryUnitId: units.kg, recipeUnitId: units.g, standardCost: '4' })).json.item.id;
  const recipe = await gm.call('POST', '/api/recipes', { code: 'ev-fondue', nameAr: 'فوندو', nameEn: 'Fondue', version: { yieldBasis: 'per_guest', yieldQuantity: '1', prepAllowancePercent: '0', items: [{ productId: choc, quantity: '100', unitId: units.g }] } });
  const rv = (await gm.call('GET', `/api/recipes/${recipe.json.item.id}`)).json.versions[0].id;
  await gm.call('POST', `/api/recipe-versions/${rv}/activate`);
  cartTypeId = (await gm.call('POST', '/api/cart-types', { code: 'ev-choco', nameAr: 'شوكولاتة', nameEn: 'Chocolate' })).json.item.id;
  const pkg = await gm.call('POST', '/api/packages', { code: 'ev-classic', nameAr: 'كلاسيك', nameEn: 'Classic', cartTypeId, version: { pricingMethod: 'package', durationMinutes: 180, staffCount: 2, price: '300.000', items: [{ recipeVersionId: rv, quantity: '1', quantityBasis: 'per_guest' }] } });
  pkgVersion = (await gm.call('GET', `/api/packages/${pkg.json.item.id}`)).json.versions[0].id;
  await gm.call('POST', `/api/package-versions/${pkgVersion}/activate`);
  customerId = (await sales.call('POST', '/api/customers', { fullName: 'Event Customer', phonePrimary: '0790004444' })).json.customer.id;
  const supplier = (await gm.call('POST', '/api/suppliers', { code: 'EV-SUP', name: 'Supplier' })).json.item.id;
  // 10 kg in stock at 4.000/kg
  expect((await wh.call('POST', '/api/goods-receipts', { supplierId: supplier, receivedAt: new Date().toISOString(), idempotencyKey: key(), lines: [{ productId: choc, quantity: '10', unitId: units.kg, unitCost: '4', batchNumber: 'EV-B1', expiryDate: '2030-01-01' }] })).status).toBe(201);
  // Departure checklist template for this cart type: one checkbox + one item that needs a manager's approval
  expect((await gm.call('POST', '/api/checklist-templates', { code: 'ev-departure', cartTypeId, stage: 'departure', nameAr: 'المغادرة', nameEn: 'Departure', items: [{ labelAr: 'تحميل العربة', labelEn: 'Cart loaded', itemType: 'checkbox' }, { labelAr: 'فحص الحرارة', labelEn: 'Temperature check', itemType: 'quantity', requiresManagerApproval: true }] })).status).toBe(201);
});
afterAll(async () => h.close());

describe('checklist templates', () => {
  it('needs checklists.templates.manage; new versions do not change checklists already copied to orders', async () => {
    expect((await sup.call('GET', '/api/checklist-templates')).status).toBe(403);
    const list = (await gm.call('GET', '/api/checklist-templates')).json.items;
    expect(list[0].activeVersion.items).toHaveLength(2);
    const o = await scheduledOrder('2027-09-01');
    await sup.call('POST', `/api/events/${o.id}/start-preparation`);
    const gen = await sup.call('POST', `/api/events/${o.id}/checklists/generate`);
    expect(gen.json.created).toBe(1);
    expect((await sup.call('POST', `/api/events/${o.id}/checklists/generate`)).json.created).toBe(0);
    await gm.call('POST', `/api/checklist-templates/${list[0].id}/versions`, { items: [{ labelAr: 'جديد', labelEn: 'New only', itemType: 'checkbox' }] });
    const ev = (await sup.call('GET', `/api/events/${o.id}`)).json.event;
    expect(ev.checklists[0].items.map((i: { labelEn: string }) => i.labelEn)).toEqual(['Cart loaded', 'Temperature check']);
    // restore a 2-item template for the other tests
    await gm.call('POST', `/api/checklist-templates/${list[0].id}/versions`, { items: [{ labelAr: 'تحميل العربة', labelEn: 'Cart loaded', itemType: 'checkbox' }, { labelAr: 'فحص الحرارة', labelEn: 'Temperature check', itemType: 'quantity', requiresManagerApproval: true }] });
  });
});

describe('full event lifecycle', () => {
  it('prepare → issue → checklist → depart → serve → return → reconcile → four-eyes close', async () => {
    const o = await scheduledOrder('2027-09-02');
    expect((await sup.call('POST', `/api/events/${o.id}/start-preparation`)).status).toBe(200);
    // plan: 100 g × 20 guests = 2 kg
    const plan = await sup.call('POST', `/api/events/${o.id}/materials/plan`);
    expect(plan.json.event.materials[0]).toMatchObject({ plannedQuantity: '2.0000', unitCost: null }); // supervisor sees no cost
    // cannot be ready before materials are issued
    expect((await wh.call('POST', `/api/events/${o.id}/ready`)).json.error.code).toBe('PREREQUISITE_MISSING');
    const issueKey = key();
    const iss = await wh.call('POST', `/api/events/${o.id}/materials/issue`, { idempotencyKey: issueKey });
    expect(iss.status, JSON.stringify(iss.json)).toBe(200);
    expect(iss.json.event.materials[0].issuedQuantity).toBe('2.0000');
    expect((await wh.call('POST', `/api/events/${o.id}/materials/issue`, { idempotencyKey: issueKey })).json.replay).toBe(true);
    const bal = (await gm.call('GET', '/api/inventory/balances')).json.items.find((b: { productId: string }) => b.productId === choc);
    expect(bal.warehouse).toBe('8.0000');
    expect(bal.eventCustody).toBe('2.0000');
    expect((await wh.call('POST', `/api/events/${o.id}/ready`)).status).toBe(200);

    // departure checklist is mandatory
    expect((await sup.call('POST', `/api/events/${o.id}/execution`, { event: 'departed' })).json.error.code).toBe('PREREQUISITE_MISSING');
    await sup.call('POST', `/api/events/${o.id}/checklists/generate`);
    const items = (await sup.call('GET', `/api/events/${o.id}`)).json.event.checklists[0].items;
    const [loaded, temp] = [items[0].id, items[1].id];
    expect((await sup.call('POST', `/api/checklist-items/${loaded}/complete`, {})).json.error.code).toBe('ITEM_VALUE_REQUIRED');
    await sup.call('POST', `/api/checklist-items/${loaded}/complete`, { checked: true });
    await sup.call('POST', `/api/checklist-items/${temp}/complete`, { quantity: '4' });
    expect((await sup.call('POST', `/api/events/${o.id}/execution`, { event: 'departed' })).json.error.code).toBe('PREREQUISITE_MISSING');
    expect((await sup.call('POST', `/api/checklist-items/${temp}/approve`)).status).toBe(403); // supervisor lacks checklists.approve
    expect((await ops.call('POST', `/api/checklist-items/${temp}/approve`)).status).toBe(200);
    expect((await sup.call('POST', `/api/events/${o.id}/execution`, { event: 'departed' })).status).toBe(200);
    expect((await h.db.select().from(cartUnits).where(eq(cartUnits.id, o.unit)))[0]!.status).toBe('deployed');

    for (const e of ['arrived', 'setup_completed', 'service_started', 'service_ended', 'returning', 'returned']) {
      const r = await sup.call('POST', `/api/events/${o.id}/execution`, { event: e });
      expect(r.status, `${e}: ${JSON.stringify(r.json)}`).toBe(200);
    }
    const ev = (await gm.call('GET', `/api/events/${o.id}`)).json.event;
    expect(ev.status).toBe('returned');
    expect(ev.event.actualServiceStartAt).toBeTruthy();
    expect((await h.db.select().from(cartUnits).where(eq(cartUnits.id, o.unit)))[0]!.status).toBe('cleaning');

    // reconciliation must balance: issued 2 = 0.5 usable + 1.2 consumed + 0.2 waste + 0.1 missing
    const line = ev.materials[0].id;
    const unbalanced = await sup.call('POST', `/api/events/${o.id}/materials/return`, { idempotencyKey: key(), lines: [{ materialLineId: line, returnedUsable: '0.5', consumed: '1', foodSafetyStatus: 'safe_reusable' }] });
    expect(unbalanced.json.error.code).toBe('RECONCILIATION_UNBALANCED');
    const unsafe = await sup.call('POST', `/api/events/${o.id}/materials/return`, { idempotencyKey: key(), lines: [{ materialLineId: line, returnedUsable: '0.5', consumed: '1.2', wasted: '0.2', missing: '0.1', foodSafetyStatus: 'unsafe_waste' }] });
    expect(unsafe.json.error.code).toBe('UNSAFE_FOOD_RETURN');
    const ret = await sup.call('POST', `/api/events/${o.id}/materials/return`, { idempotencyKey: key(), lines: [{ materialLineId: line, returnedUsable: '0.5', consumed: '1.2', wasted: '0.2', missing: '0.1', foodSafetyStatus: 'safe_reusable' }] });
    expect(ret.status, JSON.stringify(ret.json)).toBe(200);
    expect(ret.json.event.status).toBe('under_reconciliation');
    const after = (await gm.call('GET', '/api/inventory/balances')).json.items.find((b: { productId: string }) => b.productId === choc);
    expect(after.warehouse).toBe('8.5000');
    expect(after.eventCustody).toBe('0.0000');
    const cost = await gm.call('GET', `/api/events/${o.id}/cost`);
    expect(cost.json).toMatchObject({ consumption: '4.800', waste: '1.200', total: '6.000' });
    expect((await sup.call('GET', `/api/events/${o.id}/cost`)).status).toBe(403);
    const mv = await h.db.select().from(stockMovements).where(eq(stockMovements.sourceType, 'event_material_return'));
    expect(mv.map((m) => m.movementType).sort()).toEqual(['consumption', 'event_return', 'waste', 'waste']);

    // four-eyes: whoever submits the reconciliation cannot approve the closure
    expect((await ops.call('POST', `/api/events/${o.id}/reconcile`)).status).toBe(200);
    expect((await ops.call('POST', `/api/events/${o.id}/approve`)).json.error.code).toBe('APPROVER_MUST_DIFFER');
    expect((await gm.call('POST', `/api/events/${o.id}/send-back`, { reason: 'recount please' })).json.event.status).toBe('under_reconciliation');
    await ops.call('POST', `/api/events/${o.id}/reconcile`);
    expect((await gm.call('POST', `/api/events/${o.id}/approve`)).json.event.status).toBe('operationally_closed');
    // accounting: consumption 1.2 kg × 4 = 4.800 to cost of materials, waste+missing 0.3 kg = 1.200; custody back to zero
    const accs = (await gm.call('GET', '/api/accounts')).json.items;
    const accBal = (k: string) => accs.find((a: { systemKey: string }) => a.systemKey === k).balance;
    expect([accBal('cogs'), accBal('waste_expense'), accBal('event_custody')]).toEqual(['4.800', '1.200', '0.000']);
    // invoice from the accepted quotation; revenue recognised now that the service is done
    const inv = await gm.call('POST', `/api/orders/${o.id}/invoice`);
    expect(inv.status, JSON.stringify(inv.json)).toBe(201);
    expect(inv.json.invoice.total).toBe('300.000');
    expect((await gm.call('POST', `/api/orders/${o.id}/invoice`)).json.error.code).toBe('INVOICE_EXISTS');
    expect((await gm.call('POST', `/api/invoices/${inv.json.invoice.id}/issue`, {})).json.invoice.status).toBe('issued');
    expect((await gm.call('GET', `/api/orders/${o.id}/finance`)).json.financialStatus).toBe('unpaid');
    expect((await sup.call('POST', `/api/checklist-items/${loaded}/complete`, { checked: true })).json.error.code).toBe('STAGE_NOT_ALLOWED');
  });

  it('additional issuance during the event; zero usable return needs explicit "nothing remaining"; cancel blocked while materials are out', async () => {
    const o = await scheduledOrder('2027-09-03');
    await sup.call('POST', `/api/events/${o.id}/start-preparation`);
    await sup.call('POST', `/api/events/${o.id}/materials/plan`);
    await wh.call('POST', `/api/events/${o.id}/materials/issue`, { idempotencyKey: key() });
    const extra = await wh.call('POST', `/api/events/${o.id}/materials/issue`, { idempotencyKey: key(), kind: 'additional', lines: [{ productId: choc, quantity: '0.5' }] });
    expect(extra.json.event.materials[0]).toMatchObject({ issuedQuantity: '2.0000', additionalIssuedQuantity: '0.5000' });
    expect((await gm.call('POST', `/api/orders/${o.id}/cancel`, { reason: 'customer cancelled' })).json.error.code).toBe('PREREQUISITE_MISSING');
    expect((await wh.call('POST', `/api/events/${o.id}/materials/return`, { idempotencyKey: key(), lines: [] })).status).toBe(400);
    const line = extra.json.event.materials[0].id;
    // not yet returned → cannot record returns
    expect((await sup.call('POST', `/api/events/${o.id}/materials/return`, { idempotencyKey: key(), lines: [{ materialLineId: line, consumed: '2.5' }] })).json.error.code).toBe('STAGE_NOT_ALLOWED');
    expect(await status(o.id)).toBe('preparing');
    const inv = await gm.call('POST', `/api/orders/${o.id}/invoice`);
    expect((await gm.call('POST', `/api/invoices/${inv.json.invoice.id}/issue`, {})).json.error.code).toBe('SERVICE_NOT_COMPLETED');
  });

  it('nothing-remaining confirmation is required when no usable stock comes back', async () => {
    const o = await scheduledOrder('2027-09-04');
    await sup.call('POST', `/api/events/${o.id}/start-preparation`);
    await sup.call('POST', `/api/events/${o.id}/materials/plan`);
    await wh.call('POST', `/api/events/${o.id}/materials/issue`, { idempotencyKey: key() });
    await wh.call('POST', `/api/events/${o.id}/ready`);
    await sup.call('POST', `/api/events/${o.id}/checklists/generate`);
    const items = (await sup.call('GET', `/api/events/${o.id}`)).json.event.checklists[0].items;
    await sup.call('POST', `/api/checklist-items/${items[0].id}/complete`, { checked: true });
    await sup.call('POST', `/api/checklist-items/${items[1].id}/complete`, { quantity: '5' });
    await ops.call('POST', `/api/checklist-items/${items[1].id}/approve`);
    for (const e of ['departed', 'arrived', 'service_started', 'service_ended', 'returning', 'returned']) expect((await sup.call('POST', `/api/events/${o.id}/execution`, { event: e })).status).toBe(200);
    const line = (await sup.call('GET', `/api/events/${o.id}`)).json.event.materials[0].id;
    expect((await sup.call('POST', `/api/events/${o.id}/materials/return`, { idempotencyKey: key(), lines: [{ materialLineId: line, consumed: '2' }] })).json.error.code).toBe('NOTHING_REMAINING_NOT_CONFIRMED');
    const ok = await sup.call('POST', `/api/events/${o.id}/materials/return`, { idempotencyKey: key(), lines: [{ materialLineId: line, consumed: '2', nothingRemainingConfirmed: true }] });
    expect(ok.json.event.status).toBe('under_reconciliation');
    expect((await sup.call('POST', `/api/events/${o.id}/materials/return`, { idempotencyKey: key(), lines: [{ materialLineId: line, consumed: '2', nothingRemainingConfirmed: true }] })).json.error.code).toBe('ALREADY_RETURNED');
  });

  it('event board lists execution-stage events for events.view holders only', async () => {
    const emp = await h.as('event_employee');
    expect((await emp.call('GET', '/api/events')).status).toBe(200);
    const acct = await h.as('accountant');
    expect((await acct.call('GET', '/api/events')).status).toBe(403);
  });
});
