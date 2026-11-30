/**
 * Spec §38 — the complete business lifecycle, steps 1–27, through the real API on a real Postgres (PGlite).
 * Each `step()` is named after the spec step so failures point at the business rule that broke.
 */
import { notificationDeliveries, orders } from '@dj/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WhatsAppProvider } from '../src/lib/whatsapp';
import { setup, type Harness } from './helpers';

type Client = Awaited<ReturnType<Harness['as']>>;
let h: Harness;
let gm: Client, ops: Client, sales: Client, wh: Client, sup: Client, acct: Client, driver: Client;
const sent: { to: string; body: string }[] = [];
const whatsapp: WhatsAppProvider = { name: 'fake', async sendText(to, body) { sent.push({ to, body }); return { providerMessageId: `wamid.${sent.length}` }; } };
let n = 0;
const key = () => `life-${Date.now()}-${n++}`;
const DAY = '2027-11-20';
const ctx: Record<string, string> = {};

const balances = async () => Object.fromEntries((await gm.call('GET', '/api/accounts')).json.items.filter((a: { systemKey: string | null }) => a.systemKey).map((a: { systemKey: string; balance: string }) => [a.systemKey, a.balance]));
const stock = async () => (await gm.call('GET', '/api/inventory/balances')).json.items.find((b: { productId: string }) => b.productId === ctx.product);

beforeAll(async () => {
  h = await setup({ whatsapp });
  [gm, ops, sales, wh, sup, acct, driver] = await Promise.all(['general_manager', 'operations_manager', 'sales_cs', 'warehouse_keeper', 'event_supervisor', 'accountant', 'driver'].map((r) => h.as(r)));
  // Master data (configured by managers — nothing hard-coded, spec §39)
  const units = Object.fromEntries((await gm.call('GET', '/api/units')).json.units.map((x: { code: string; id: string }) => [x.code, x.id]));
  ctx.kg = units.kg;
  const cats = (await gm.call('GET', '/api/product-categories')).json.items;
  ctx.product = (await gm.call('POST', '/api/products', { sku: 'LIFE-CHOC', categoryId: cats.find((c: { code: string }) => c.code === 'chocolate').id, nameAr: 'شوكولاتة', nameEn: 'Chocolate', purchaseUnitId: units.kg, inventoryUnitId: units.kg, recipeUnitId: units.g, standardCost: '4' })).json.item.id;
  const recipe = await gm.call('POST', '/api/recipes', { code: 'life-fondue', nameAr: 'فوندو', nameEn: 'Fondue', version: { yieldBasis: 'per_guest', yieldQuantity: '1', prepAllowancePercent: '0', items: [{ productId: ctx.product, quantity: '100', unitId: units.g }] } });
  const rv = (await gm.call('GET', `/api/recipes/${recipe.json.item.id}`)).json.versions[0].id;
  await gm.call('POST', `/api/recipe-versions/${rv}/activate`);
  ctx.cartType = (await gm.call('POST', '/api/cart-types', { code: 'life-cart', nameAr: 'عربة الشوكولاتة', nameEn: 'Chocolate cart' })).json.item.id;
  ctx.unit = (await gm.call('POST', '/api/cart-units', { assetCode: 'LIFE-1', cartTypeId: ctx.cartType })).json.item.id;
  const pkg = await gm.call('POST', '/api/packages', { code: 'life-classic', nameAr: 'كلاسيك', nameEn: 'Classic', cartTypeId: ctx.cartType, version: { pricingMethod: 'package', durationMinutes: 180, staffCount: 2, price: '300.000', items: [{ recipeVersionId: rv, quantity: '1', quantityBasis: 'per_guest' }] } });
  ctx.pkgVersion = (await gm.call('GET', `/api/packages/${pkg.json.item.id}`)).json.versions[0].id;
  await gm.call('POST', `/api/package-versions/${ctx.pkgVersion}/activate`);
  await gm.call('POST', '/api/checklist-templates', { code: 'life-departure', cartTypeId: ctx.cartType, stage: 'departure', nameAr: 'المغادرة', nameEn: 'Departure', items: [{ labelAr: 'تحميل العربة', labelEn: 'Cart loaded', itemType: 'checkbox' }, { labelAr: 'فحص الحرارة', labelEn: 'Temperature check', itemType: 'quantity' }] });
  await ops.call('POST', '/api/workflow-task-templates', { triggerStatus: 'scheduled', titleAr: 'تأكيد دخول الموقع', titleEn: 'Confirm venue access', assigneeRoleId: h.roleIds.operations_manager, isMandatory: true });
  const supplier = (await gm.call('POST', '/api/suppliers', { code: 'LIFE-SUP', name: 'Supplier' })).json.item.id;
  expect((await wh.call('POST', '/api/goods-receipts', { supplierId: supplier, receivedAt: new Date().toISOString(), idempotencyKey: key(), lines: [{ productId: ctx.product, quantity: '10', unitId: units.kg, unitCost: '4', batchNumber: 'LIFE-B1', expiryDate: '2030-01-01' }] })).status).toBe(201);
  ctx.cash = (await acct.call('GET', '/api/payment-methods')).json.methods.find((x: { code: string }) => x.code === 'cash').id;
});
afterAll(async () => h.close());

describe('§38 complete business lifecycle', () => {
  it('runs steps 1–27 end to end', async () => {
    const step = async (name: string, fn: () => Promise<void>) => { try { await fn(); } catch (e) { throw new Error(`${name}: ${(e as Error).message}`, { cause: e }); } };

    await step('1. customer submits a quotation request through the website', async () => {
      const r = await h.request('POST', '/api/public/quote-requests', { body: { name: 'Hala Visitor', phone: '0795550001', eventDate: DAY, guestCount: 20, city: 'Amman', details: 'Graduation', startedAt: Date.now() - 10_000 }, headers: { 'cf-connecting-ip': '192.0.2.10' } });
      expect(r.status).toBe(201);
      ctx.inquiryRef = r.json.reference;
    });
    await step('2. sales employee receives the request', async () => {
      expect((await sales.call('GET', '/api/notifications')).json.items.some((x: { type: string }) => x.type === 'website.quote_request')).toBe(true);
      const sub = (await sales.call('GET', '/api/website/submissions')).json.items.find((x: { reference: string }) => x.reference === ctx.inquiryRef);
      expect(sub).toBeTruthy();
      ctx.inquiry = sub.id;
    });
    await step('3. customer record is created or matched', async () => {
      const created = await sales.call('POST', '/api/customers', { fullName: 'Hala Visitor', phonePrimary: '0795550001', whatsappConsent: true });
      expect(created.status).toBe(201);
      ctx.customer = created.json.customer.id;
      // the same phone is matched instead of creating a duplicate
      const again = await sales.call('POST', '/api/customers', { fullName: 'Hala V.', phonePrimary: '+962 79 555 0001' });
      expect(again.json.error.code).toBe('DUPLICATE_CUSTOMER');
      expect(JSON.stringify(again.json.error.details)).toContain(ctx.customer);
      expect((await sales.call('PATCH', `/api/inquiries/${ctx.inquiry}`, { customerId: ctx.customer })).status).toBe(200);
    });
    await step('4–5. inquiry converts into an order with event information and carts', async () => {
      const conv = await sales.call('POST', `/api/inquiries/${ctx.inquiry}/convert`, { guestCount: 20, event: { eventDate: DAY, plannedServiceStartAt: `${DAY}T16:00:00+03:00`, plannedServiceEndAt: `${DAY}T19:00:00+03:00` }, carts: [{ cartTypeId: ctx.cartType, cartUnitId: ctx.unit }] });
      expect(conv.status, JSON.stringify(conv.json)).toBe(201);
      ctx.order = conv.json.order.id;
      const o = (await sales.call('GET', `/api/orders/${ctx.order}`)).json.order;
      expect((await sales.call('PUT', `/api/order-carts/${o.carts[0].id}/packages`, { packageVersionIds: [ctx.pkgVersion] })).status).toBe(200);
    });
    await step('6. estimated cost and selling price are calculated', async () => {
      const costing = (await gm.call('GET', `/api/orders/${ctx.order}/costing`)).json;
      expect(costing.costs.food).toBe('8.000'); // 100 g × 20 guests = 2 kg × 4.000
      expect((await sales.call('GET', `/api/orders/${ctx.order}/costing`)).status).toBe(403);
      await sales.call('POST', `/api/orders/${ctx.order}/hold`);
      const q = await sales.call('POST', `/api/orders/${ctx.order}/quotations`, { pricingMethod: 'package', depositPercent: '30' });
      expect(q.json.version.total).toBe('300.000');
      ctx.version = q.json.version.id;
    });
    await step('7. quotation document and secure approval link are generated', async () => {
      const send = await sales.call('POST', `/api/quotation-versions/${ctx.version}/send`);
      expect(send.json.url).toMatch(/\/q\/[A-Za-z0-9_-]{43}$/);
      ctx.token = send.json.url.split('/q/')[1];
      const view = await h.request('GET', `/api/public/quotations/${ctx.token}`, { headers: { 'cf-connecting-ip': '192.0.2.11' } });
      expect(view.json.content).toMatchObject({ total: '300.000', deposit: '90.000' });
      expect(JSON.stringify(view.json)).not.toMatch(/estimatedCost|costSnapshot|margin/);
    });
    await step('8. customer accepts the quotation', async () => {
      expect((await h.request('POST', `/api/public/quotations/${ctx.token}/accept`, { body: { name: 'Hala Visitor' }, headers: { 'cf-connecting-ip': '192.0.2.12' } })).status).toBe(200);
      expect((await sales.call('GET', `/api/orders/${ctx.order}`)).json.order.operationalStatus).toBe('confirmed');
    });
    await step('9. booking is confirmed with a deposit', async () => {
      const dep = await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'deposit', customerId: ctx.customer, orderId: ctx.order, paymentMethodId: ctx.cash, amount: '90.000' });
      expect(dep.status).toBe(201);
      ctx.deposit = dep.json.paymentId;
      expect((await ops.call('POST', `/api/orders/${ctx.order}/transition`, { to: 'scheduled' })).json.order.operationalStatus).toBe('scheduled');
      expect((await acct.call('GET', `/api/orders/${ctx.order}/finance`)).json.financialStatus).toBe('deposit_received');
    });
    await step('10. conflicting cart reservations are rejected', async () => {
      const other = (await sales.call('POST', '/api/orders', { customerId: ctx.customer, guestCount: 10, event: { eventDate: DAY, plannedServiceStartAt: `${DAY}T17:00:00+03:00`, plannedServiceEndAt: `${DAY}T18:00:00+03:00` }, carts: [{ cartTypeId: ctx.cartType, cartUnitId: ctx.unit }] })).json.order;
      expect((await sales.call('POST', `/api/orders/${other.id}/hold`)).json.error.code).toBe('RESOURCE_CONFLICT');
    });
    await step('11. preparation tasks are generated', async () => {
      const t = (await ops.call('GET', `/api/tasks?scope=all&orderId=${ctx.order}`)).json.items;
      expect(t).toHaveLength(1);
      expect(t[0]).toMatchObject({ isMandatory: true, assignedUserId: expect.any(String) });
      ctx.task = t[0].id;
    });
    await step('12. warehouse issues materials to the event', async () => {
      expect((await sup.call('POST', `/api/events/${ctx.order}/start-preparation`)).status).toBe(200);
      await sup.call('POST', `/api/events/${ctx.order}/materials/plan`);
      const iss = await wh.call('POST', `/api/events/${ctx.order}/materials/issue`, { idempotencyKey: key() });
      expect(iss.json.event.materials[0].issuedQuantity).toBe('2.0000');
      expect((await stock()).eventCustody).toBe('2.0000');
      expect((await wh.call('POST', `/api/events/${ctx.order}/ready`)).status).toBe(200);
    });
    await step('13. incomplete mandatory checklist blocks departure', async () => {
      await sup.call('POST', `/api/events/${ctx.order}/checklists/generate`);
      const items = (await sup.call('GET', `/api/events/${ctx.order}`)).json.event.checklists[0].items;
      await sup.call('POST', `/api/checklist-items/${items[0].id}/complete`, { checked: true });
      expect((await sup.call('POST', `/api/events/${ctx.order}/execution`, { event: 'departed' })).json.error.code).toBe('PREREQUISITE_MISSING');
      ctx.item2 = items[1].id;
    });
    await step('14. completed checklist permits departure', async () => {
      await sup.call('POST', `/api/checklist-items/${ctx.item2}/complete`, { quantity: '4' });
      expect((await sup.call('POST', `/api/events/${ctx.order}/execution`, { event: 'departed' })).status).toBe(200);
    });
    await step('15. event execution is recorded', async () => {
      for (const e of ['arrived', 'setup_completed', 'service_started', 'service_ended', 'returning', 'returned']) expect((await sup.call('POST', `/api/events/${ctx.order}/execution`, { event: e })).status, e).toBe(200);
      const ev = (await sup.call('GET', `/api/events/${ctx.order}`)).json.event;
      expect(ev.event.actualServiceStartAt).toBeTruthy();
      ctx.line = ev.materials[0].id;
    });
    const before = await stock();
    await step('16–18. returns reconciled; usable back to stock; consumption and waste recorded', async () => {
      const ret = await sup.call('POST', `/api/events/${ctx.order}/materials/return`, { idempotencyKey: key(), lines: [{ materialLineId: ctx.line, returnedUsable: '0.3', consumed: '1.5', wasted: '0.2', foodSafetyStatus: 'safe_reusable' }] });
      expect(ret.json.event.status).toBe('under_reconciliation');
      const after = await stock();
      expect(after.eventCustody).toBe('0.0000');
      expect(Number(after.warehouse) - Number(before.warehouse)).toBeCloseTo(0.3, 4);
      const b = await balances();
      expect([b.cogs, b.waste_expense, b.event_custody]).toEqual(['6.000', '0.800', '0.000']);
    });
    await step('19 & 21. manager approves reconciliation (four-eyes, mandatory tasks done) and the order closes', async () => {
      expect((await ops.call('POST', `/api/events/${ctx.order}/reconcile`)).status).toBe(200);
      expect((await gm.call('POST', `/api/events/${ctx.order}/approve`)).json.error.code).toBe('PREREQUISITE_MISSING'); // mandatory task still open
      await ops.call('PATCH', `/api/tasks/${ctx.task}`, { status: 'completed' });
      expect((await ops.call('POST', `/api/events/${ctx.order}/approve`)).json.error.code).toBe('APPROVER_MUST_DIFFER');
      expect((await gm.call('POST', `/api/events/${ctx.order}/approve`)).json.event.status).toBe('operationally_closed');
    });
    await step('20. final invoice and accounting entries are posted', async () => {
      const inv = await acct.call('POST', `/api/orders/${ctx.order}/invoice`);
      expect(inv.status).toBe(201);
      const issued = await acct.call('POST', `/api/invoices/${inv.json.invoice.id}/issue`, {});
      expect(issued.json.invoice).toMatchObject({ status: 'issued', total: '300.000' });
      ctx.invoice = inv.json.invoice.id;
      expect((await acct.call('POST', `/api/payments/${ctx.deposit}/allocate`, { invoiceId: ctx.invoice, amount: '90.000' })).json.invoice.outstanding).toBe('210.000');
      const b = await balances();
      expect(b.event_revenue).toBe('300.000');
      expect(b.customer_deposits).toBe('0.000');
    });
    await step('22. unpaid amount appears in receivables', async () => {
      const ar = (await acct.call('GET', '/api/receivables')).json;
      expect(ar.items.find((i: { invoiceId: string }) => i.invoiceId === ctx.invoice).outstanding).toBe('210.000');
    });
    await step('23. partial payment reduces outstanding balance', async () => {
      await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'payment', customerId: ctx.customer, paymentMethodId: ctx.cash, amount: '100.000', allocations: [{ invoiceId: ctx.invoice, amount: '100.000' }] });
      expect((await acct.call('GET', `/api/invoices/${ctx.invoice}`)).json.invoice).toMatchObject({ status: 'partially_paid', outstanding: '110.000' });
    });
    await step('24. final payment settles the invoice', async () => {
      await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'payment', customerId: ctx.customer, paymentMethodId: ctx.cash, amount: '110.000', allocations: [{ invoiceId: ctx.invoice, amount: '110.000' }] });
      expect((await acct.call('GET', `/api/invoices/${ctx.invoice}`)).json.invoice).toMatchObject({ status: 'paid', outstanding: '0.000' });
      expect((await acct.call('GET', `/api/orders/${ctx.order}/finance`)).json.financialStatus).toBe('fully_paid');
      expect((await acct.call('GET', '/api/receivables')).json.items.some((i: { invoiceId: string }) => i.invoiceId === ctx.invoice)).toBe(false);
    });
    await step('25. event profitability and financial statements reconcile', async () => {
      const prof = (await gm.call('GET', `/api/reports/event-profitability?from=${DAY}&to=${DAY}`)).json.events.find((e: { orderId: string }) => e.orderId === ctx.order);
      expect(prof).toMatchObject({ revenue: '300.000', materials: '6.000', waste: '0.800', profit: '293.200' });
      expect((await acct.call('GET', '/api/reports/trial-balance')).json.balanced).toBe(true);
      expect((await acct.call('GET', '/api/reports/balance-sheet')).json.balanced).toBe(true);
      const pnl = (await gm.call('GET', '/api/reports/profit-and-loss')).json;
      expect(Number(pnl.totalRevenue)).toBeCloseTo(300, 3);
      expect(Number(pnl.netProfit)).toBeCloseTo(293.2, 3);
    });
    await step('26. customer receives a feedback link when the notification integration is configured', async () => {
      const link = await sales.call('POST', `/api/orders/${ctx.order}/feedback-link`);
      const msg = await sales.call('POST', '/api/whatsapp/messages', { idempotencyKey: key(), customerId: ctx.customer, text: `Thank you! Please rate your event: ${link.json.url}` });
      expect(msg.json).toMatchObject({ sent: true, delivery: { status: 'submitted', providerMessageId: expect.stringMatching(/^wamid\./) } });
      expect(sent.at(-1)).toMatchObject({ to: '962795550001' });
      expect(sent.at(-1)!.body).toContain('/f/');
      const rows = await h.db.select().from(notificationDeliveries).where(eq(notificationDeliveries.customerId, ctx.customer));
      expect(rows.every((r) => r.status !== 'submitted' || !!r.providerMessageId)).toBe(true);
    });
    await step('27. unauthorized users cannot access restricted records', async () => {
      for (const [m, p] of [['GET', `/api/orders/${ctx.order}/costing`], ['GET', `/api/invoices/${ctx.invoice}`], ['GET', '/api/reports/event-profitability'], ['GET', '/api/accounts'], ['GET', '/api/employees'], ['POST', `/api/events/${ctx.order}/approve`]] as const) expect((await driver.call(m, p)).status, `${m} ${p}`).toBe(403);
      // (every key × every route is verified by rbac.test.ts "granting exactly one key opens exactly the routes guarded by that key")
      const [o] = await h.db.select().from(orders).where(eq(orders.id, ctx.order));
      expect(o).toMatchObject({ operationalStatus: 'operationally_closed', financialStatus: 'fully_paid' });
    });
  }, 120_000);
});

describe('event response in one query (Step 2)', () => {
  it('matches the previous separate selects exactly (carts, checklists with items, materials)', async () => {
    const { cartTypes, cartUnits, checklistInstanceItems, checklistInstances, eventMaterialLines, orderCarts, products, units, users } = await import('@dj/db');
    const { asc, inArray } = await import('drizzle-orm');
    const id = ctx.order!;
    const db = h.db;
    const carts = await db.select({ oc: orderCarts, typeAr: cartTypes.nameAr, typeEn: cartTypes.nameEn, unitCode: cartUnits.assetCode }).from(orderCarts).innerJoin(cartTypes, eq(cartTypes.id, orderCarts.cartTypeId)).leftJoin(cartUnits, eq(cartUnits.id, orderCarts.cartUnitId)).where(eq(orderCarts.orderId, id));
    const inst = await db.select().from(checklistInstances).where(eq(checklistInstances.orderId, id)).orderBy(asc(checklistInstances.createdAt));
    const items = await db.select({ i: checklistInstanceItems, completedName: users.fullName }).from(checklistInstanceItems).leftJoin(users, eq(users.id, checklistInstanceItems.completedBy)).where(inArray(checklistInstanceItems.instanceId, inst.map((x) => x.id))).orderBy(asc(checklistInstanceItems.sortOrder));
    const mats = await db.select({ m: eventMaterialLines, sku: products.sku, nameAr: products.nameAr, nameEn: products.nameEn, unitCode: units.code }).from(eventMaterialLines).innerJoin(products, eq(products.id, eventMaterialLines.productId)).innerJoin(units, eq(units.id, eventMaterialLines.unitId)).where(eq(eventMaterialLines.orderId, id)).orderBy(asc(products.sku));
    const legacy = JSON.parse(JSON.stringify({
      carts: carts.map((x) => ({ id: x.oc.id, typeAr: x.typeAr, typeEn: x.typeEn, unitCode: x.unitCode, staffCount: x.oc.staffCount })),
      checklists: inst.map((x) => ({ ...x, items: items.filter((i) => i.i.instanceId === x.id).map((i) => ({ ...i.i, completedByName: i.completedName })) })),
      materials: mats.map((m) => ({ ...m.m, sku: m.sku, nameAr: m.nameAr, nameEn: m.nameEn, unitCode: m.unitCode })),
    }));
    expect(legacy.checklists.length).toBeGreaterThan(0);
    expect(legacy.checklists.some((c: { items: unknown[] }) => c.items.length > 0)).toBe(true);
    expect(legacy.materials.length).toBeGreaterThan(0);
    const res = await gm.call('GET', `/api/events/${id}`);
    expect(res.status).toBe(200);
    const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
    expect([...res.json.event.carts].sort(byId)).toEqual([...legacy.carts].sort(byId));
    expect(res.json.event.checklists).toEqual(legacy.checklists);
    expect(res.json.event.materials.map((m: Record<string, unknown>) => ({ ...m, unitCost: undefined }))).toEqual(legacy.materials.map((m: Record<string, unknown>) => ({ ...m, unitCost: undefined })));
  });
});

describe('database round trips per request (performance budget, Step 2)', () => {
  /**
   * On Neon every SQL statement (and BEGIN/COMMIT) is one network round trip, so the statement count of a request is
   * what decides how slow it feels on a distant database. Measured over the whole §38 lifecycle above (1-line documents).
   * Budgets = the counts after the Step 2 work (22–35 % fewer than before); lower them when a request gets cheaper, never raise.
   */
  const BUDGET: Record<string, number> = {
    'POST /api/events/:id/materials/return': 70, // was 107
    'POST /api/events/:id/materials/issue': 33, // was 47
    'POST /api/goods-receipts': 27, // was 39
    'POST /api/orders/:id/quotations': 25, // was 33
    'POST /api/payments/:id/allocate': 24, // was 33
    'POST /api/payments': 21, // was 28
    'POST /api/invoices/:id/issue': 21, // was 28
    'POST /api/orders/:id/hold': 13, // was 19
    'POST /api/orders': 13, // was 18
    'POST /api/orders/:id/transition': 13, // was 18
    'POST /api/inquiries/:id/convert': 18, // was 23
    'POST /api/events/:id/execution': 17, // was 23
  };
  const max = () => {
    const m = new Map<string, number>();
    for (const e of h.queryLog) {
      const k = `${e.method} ${e.path}`;
      m.set(k, Math.max(m.get(k) ?? 0, e.statements));
    }
    return m;
  };

  it('the heavy write requests stay within their round-trip budget', () => {
    const m = max();
    if (process.env.DJ_PRINT_BUDGET) console.log('BUDGETNOW', JSON.stringify(Object.fromEntries(Object.keys(BUDGET).map((k) => [k, m.get(k)]))));
    const over = Object.entries(BUDGET).filter(([k, b]) => (m.get(k) ?? 0) > b).map(([k, b]) => `${k}: ${m.get(k)} > ${b}`);
    expect(over).toEqual([]);
    for (const k of Object.keys(BUDGET)) expect(m.has(k), `${k} was exercised`).toBe(true);
  });

  it('an authenticated read costs at most the session lookup plus its own queries (no N+1)', () => {
    const over = [...max()].filter(([k, n]) => k.startsWith('GET /api/') && !k.startsWith('GET /api/public') && n > 6).map(([k, n]) => `${k}: ${n}`);
    expect(over).toEqual([]);
  });
});
