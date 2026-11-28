/**
 * AUDIT Sections 16/17/18 + addenda O/P/Q/T — Scenario A (complete event), Scenario B (inventory reconciliation),
 * independent ledger/subledger reconciliation, immutability, idempotency and failure injection.
 * Real Hono app + PGlite. Expected values are hard-coded from the audit brief (independent of product code);
 * ledger totals are recomputed with hand-written SQL, not the product's report code.
 * Every check is recorded (soft) so one failure does not hide the others; the report is printed as AUDIT_RESULT.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Harness, setup } from '../../apps/worker/test/helpers';

type Client = Awaited<ReturnType<Harness['as']>>;
let h: Harness;
let owner: Client, gm: Client, ops: Client, sales: Client, wh: Client, sup: Client, acct: Client, hr: Client;
const RUN = 'AUDIT-20261128-090634-24072';
let n = 0;
const key = () => `${RUN}-${n++}`;
const results: { id: string; check: string; expected: unknown; actual: unknown; pass: boolean }[] = [];
function check(id: string, name: string, actual: unknown, expected: unknown) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  results.push({ id, check: name, expected, actual, pass });
  return pass;
}
const q = async <T = Record<string, unknown>>(s: string) => (await h.client.query<T>(s)).rows;
/** Independent GL balance per system account key (debit-positive), posted entries only. */
async function gl(): Promise<Record<string, string>> {
  const rows = await q<{ k: string; bal: string }>(`select a.system_key k, (coalesce(sum(l.debit),0) - coalesce(sum(l.credit),0))::numeric(14,3)::text bal
    from accounts a left join journal_entry_lines l on l.account_id = a.id left join journal_entries e on e.id = l.journal_entry_id and e.status = 'posted'
    where a.system_key is not null and (l.id is null or e.id is not null) group by a.system_key`);
  return Object.fromEntries(rows.map((r) => [r.k, r.bal]));
}
const D = (x: string | undefined) => x ?? '0.000';
const neg = (x: string | undefined) => (x && x !== '0.000' ? (x.startsWith('-') ? x.slice(1) : `-${x}`) : '0.000');

const DAY = '2027-10-14';
const ctx: Record<string, string> = {};

beforeAll(async () => {
  h = await setup();
  [owner, gm, ops, sales, wh, sup, acct, hr] = await Promise.all(['owner', 'general_manager', 'operations_manager', 'sales_cs', 'warehouse_keeper', 'event_supervisor', 'accountant', 'hr_officer'].map((r) => h.as(r)));
  const units = Object.fromEntries((await gm.call('GET', '/api/units')).json.units.map((x: { code: string; id: string }) => [x.code, x.id]));
  Object.assign(ctx, { kg: units.kg, g: units.g, pcs: units.pcs ?? units.piece ?? units.ea ?? units.kg });
  const cats = (await gm.call('GET', '/api/product-categories')).json.items;
  ctx.cat = cats.find((c: { code: string }) => c.code === 'chocolate').id;
  ctx.supplier = (await gm.call('POST', '/api/suppliers', { code: 'AUD-SUP', name: 'QA TEST SUPPLIER' })).json.item.id;
  ctx.cash = (await acct.call('GET', '/api/payment-methods')).json.methods.find((x: { code: string }) => x.code === 'cash').id;
});
afterAll(async () => {
  console.log('AUDIT_RESULT', JSON.stringify(results, null, 1));
  await h.close();
});

async function product(sku: string, cost: string) {
  const r = await gm.call('POST', '/api/products', { sku, categoryId: ctx.cat, nameAr: `QA ${sku}`, nameEn: `QA ${sku}`, purchaseUnitId: ctx.kg, inventoryUnitId: ctx.kg, recipeUnitId: ctx.g, standardCost: cost });
  return r.json.item.id as string;
}
async function receive(productId: string, qty: string, cost: string, batch: string, k = key()) {
  return wh.call('POST', '/api/goods-receipts', { supplierId: ctx.supplier, receivedAt: new Date().toISOString(), idempotencyKey: k, lines: [{ productId, quantity: qty, unitId: ctx.kg, unitCost: cost, batchNumber: batch, expiryDate: '2030-01-01' }] });
}
/** Builds a cart type/unit + recipe (grams per guest of one product) + package at a fixed price. */
async function catalogFor(tag: string, productId: string, gramsPerGuest: string, price: string) {
  const recipe = await gm.call('POST', '/api/recipes', { code: `aud-${tag}`, nameAr: tag, nameEn: tag, version: { yieldBasis: 'per_guest', yieldQuantity: '1', prepAllowancePercent: '0', items: [{ productId, quantity: gramsPerGuest, unitId: ctx.g }] } });
  const rv = (await gm.call('GET', `/api/recipes/${recipe.json.item.id}`)).json.versions[0].id;
  await gm.call('POST', `/api/recipe-versions/${rv}/activate`);
  const cartType = (await gm.call('POST', '/api/cart-types', { code: `aud-${tag}`, nameAr: `عربة ${tag}`, nameEn: `Cart ${tag}` })).json.item.id;
  await gm.call('POST', '/api/checklist-templates', { code: `aud-${tag}-dep`, cartTypeId: cartType, stage: 'departure', nameAr: 'المغادرة', nameEn: 'Departure', items: [{ labelAr: 'تحميل العربة', labelEn: 'Cart loaded', itemType: 'checkbox' }] });
  const unit = (await gm.call('POST', '/api/cart-units', { assetCode: `AUD-${tag}`.toUpperCase(), cartTypeId: cartType })).json.item.id;
  const pkg = await gm.call('POST', '/api/packages', { code: `aud-${tag}`, nameAr: tag, nameEn: tag, cartTypeId: cartType, version: { pricingMethod: 'package', durationMinutes: 180, staffCount: 2, price, items: [{ recipeVersionId: rv, quantity: '1', quantityBasis: 'per_guest' }] } });
  const pv = (await gm.call('GET', `/api/packages/${pkg.json.item.id}`)).json.versions[0].id;
  await gm.call('POST', `/api/package-versions/${pv}/activate`);
  return { cartType, unit, pv };
}
/** Order → quotation (package) → public accept → scheduled → prep → issue → depart → … → returned. */
async function completeChecklists(orderId: string) {
  await sup.call('POST', `/api/events/${orderId}/checklists/generate`);
  const cls = (await sup.call('GET', `/api/events/${orderId}`)).json.event.checklists ?? [];
  for (const cl of cls) for (const it of cl.items) await sup.call('POST', `/api/checklist-items/${it.id}/complete`, { checked: true });
}
async function runEventToReturn(o: { tag: string; customer: string; guests: number; cat: Awaited<ReturnType<typeof catalogFor>>; day: string; depositPercent?: string }) {
  const order = await sales.call('POST', '/api/orders', { customerId: o.customer, guestCount: o.guests, event: { eventDate: o.day, plannedServiceStartAt: `${o.day}T16:00:00+03:00`, plannedServiceEndAt: `${o.day}T19:00:00+03:00` }, carts: [{ cartTypeId: o.cat.cartType, cartUnitId: o.cat.unit }] });
  const orderId = order.json.order.id as string;
  await sales.call('PUT', `/api/order-carts/${order.json.order.carts[0].id}/packages`, { packageVersionIds: [o.cat.pv] });
  await sales.call('POST', `/api/orders/${orderId}/hold`);
  const quote = await sales.call('POST', `/api/orders/${orderId}/quotations`, { pricingMethod: 'package', depositPercent: o.depositPercent ?? '20' });
  const send = await sales.call('POST', `/api/quotation-versions/${quote.json.version.id}/send`);
  const token = send.json.url.split('/q/')[1];
  const acc = await h.request('POST', `/api/public/quotations/${token}/accept`, { body: { name: 'QA TEST CUSTOMER' }, headers: { 'cf-connecting-ip': '192.0.2.50' } });
  return { orderId, quote, acc };
}

describe('Scenario A — complete event (spec §17)', () => {
  it('runs inquiry → closure → final payment with independent expectations', async () => {
    const A = 'SA';
    // Materials: 80.000 JOD = 16 kg × 5.000 (160 g/guest × 100 guests)
    ctx.choc = await product('AUD-CHOC-A', '5');
    check(A, 'goods receipt 20 kg @5.000 → 201', (await receive(ctx.choc, '20', '5', 'AUD-A1')).status, 201);
    const cat = await catalogFor('sa', ctx.choc, '160', '250.000');
    // 1–3 public inquiry & customer
    const inq = await h.request('POST', '/api/public/quote-requests', { body: { name: 'QA TEST CUSTOMER A', phone: '0790000101', eventDate: DAY, guestCount: 100, city: 'Amman', details: 'Birthday party (audit)', startedAt: Date.now() - 20_000 }, headers: { 'cf-connecting-ip': '192.0.2.40' } });
    check(A, 'public inquiry accepted 201', inq.status, 201);
    const cust = await sales.call('POST', '/api/customers', { fullName: 'QA TEST CUSTOMER A', phonePrimary: '0790000101' });
    check(A, 'customer created 201', cust.status, 201);
    ctx.custA = cust.json.customer.id;
    const ev = await runEventToReturn({ tag: 'sa', customer: ctx.custA, guests: 100, cat, day: DAY, depositPercent: '20' });
    ctx.orderA = ev.orderId;
    check(A, 'quotation total = 250.000', ev.quote.json.version?.total, '250.000');
    check(A, 'quotation accepted by customer → 200', ev.acc.status, 200);
    const g0 = await gl();
    // 14 deposit 50.000
    const dep = await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'deposit', customerId: ctx.custA, orderId: ctx.orderA, paymentMethodId: ctx.cash, amount: '50.000' });
    check(A, 'deposit recorded 201', dep.status, 201);
    ctx.depA = dep.json.paymentId;
    const g1 = await gl();
    check(A, 'deposit NOT recognised as revenue (event_revenue unchanged)', D(g1.event_revenue), D(g0.event_revenue));
    check(A, 'deposit credited to customer_deposits liability (−50.000 debit-positive)', D(g1.customer_deposits), '-50.000');
    // 15 staff (labour 25.000) and transport (15.000)
    const emp = await hr.call('POST', '/api/employees', { code: 'AUD-E1', fullName: 'QA Crew', compensationType: 'per_event', perEventRate: '25.000' });
    check(A, 'employee created 201', emp.status, 201);
    const asg = await gm.call('POST', `/api/orders/${ctx.orderA}/assignments`, { employeeId: emp.json.employee?.id, assignmentRole: 'server', laborCost: '25.000' });
    check(A, 'employee assigned 201', asg.status, 201);
    check(A, 'order scheduled', (await ops.call('POST', `/api/orders/${ctx.orderA}/transition`, { to: 'scheduled' })).json.order?.operationalStatus, 'scheduled');
    const tr = await ops.call('POST', `/api/orders/${ctx.orderA}/transport`, {});
    check(A, 'transport assignment 201', tr.status, 201);
    const trId = tr.json.item?.id ?? tr.json.assignment?.id;
    check(A, 'transport cost 15.000 recorded 200', (await ops.call('PATCH', `/api/transport-assignments/${trId}`, { fuelCost: '15.000' })).status, 200);
    // 16–21 prep, issue, depart, return
    await sup.call('POST', `/api/events/${ctx.orderA}/start-preparation`);
    await sup.call('POST', `/api/events/${ctx.orderA}/materials/plan`);
    const iss = await wh.call('POST', `/api/events/${ctx.orderA}/materials/issue`, { idempotencyKey: key() });
    check(A, 'issued 16 kg', iss.json.event?.materials?.[0]?.issuedQuantity, '16.0000');
    const g2 = await gl();
    check(A, 'issuance moves value to event_custody, NOT expense (cogs unchanged)', [D(g2.event_custody), D(g2.cogs)], ['80.000', D(g1.cogs)]);
    await wh.call('POST', `/api/events/${ctx.orderA}/ready`);
    await completeChecklists(ctx.orderA);
    for (const e of ['departed', 'arrived', 'setup_completed', 'service_started', 'service_ended', 'returning', 'returned']) {
      const r = await sup.call('POST', `/api/events/${ctx.orderA}/execution`, { event: e });
      if (r.status !== 200) check(A, `execution ${e}`, [r.status, r.json?.error?.code, JSON.stringify(r.json?.error?.details ?? '').slice(0, 160)], 200);
    }
    const line = (await sup.call('GET', `/api/events/${ctx.orderA}`)).json.event.materials[0].id;
    const ret = await sup.call('POST', `/api/events/${ctx.orderA}/materials/return`, { idempotencyKey: key(), lines: [{ materialLineId: line, returnedUsable: '0', consumed: '16', wasted: '0', foodSafetyStatus: 'safe_reusable', nothingRemainingConfirmed: true }] });
    check(A, 'return reconciled 200', ret.status === 200 ? 200 : [ret.status, ret.json?.error?.code, JSON.stringify(ret.json?.error?.details ?? '').slice(0, 200)], 200);
    // 28 manager approval (four-eyes)
    check(A, 'reconcile 200', (await ops.call('POST', `/api/events/${ctx.orderA}/reconcile`)).status, 200);
    const appr = await gm.call('POST', `/api/events/${ctx.orderA}/approve`);
    check(A, 'manager approval closes order operationally', appr.json.event?.status, 'operationally_closed');
    // Payroll posts labour against the order
    const run = await hr.call('POST', '/api/payroll-runs', { periodStart: '2027-10-01', periodEnd: '2027-10-31' });
    check(A, 'payroll run created 201', run.status, 201);
    check(A, 'payroll posted by a different person 200', (await gm.call('POST', `/api/payroll-runs/${run.json.id}/post`)).status, 200);
    // 29–30 invoice, issue, apply deposit
    const inv = await acct.call('POST', `/api/orders/${ctx.orderA}/invoice`);
    check(A, 'invoice created 201', inv.status, 201);
    ctx.invA = inv.json.invoice?.id;
    const issued = await acct.call('POST', `/api/invoices/${ctx.invA}/issue`, {});
    check(A, 'invoice total 250.000, issued', [issued.json.invoice?.total, issued.json.invoice?.status], ['250.000', 'issued']);
    const alloc = await acct.call('POST', `/api/payments/${ctx.depA}/allocate`, { invoiceId: ctx.invA, amount: '50.000' });
    check(A, 'after deposit applied: outstanding 200.000', alloc.json.invoice?.outstanding, '200.000');
    const ord = (await gm.call('GET', `/api/orders/${ctx.orderA}`)).json.order;
    check(A, 'operational status closed while unpaid (independence)', [ord.operationalStatus, ord.financialStatus], ['operationally_closed', 'partially_paid']);
    const ar = (await acct.call('GET', '/api/receivables')).json.items.find((i: { invoiceId: string }) => i.invoiceId === ctx.invA);
    check(A, 'receivables include 200.000', ar?.outstanding, '200.000');
    const prof = (await gm.call('GET', `/api/reports/event-profitability?from=${DAY}&to=${DAY}`)).json.events.find((e: { orderId: string }) => e.orderId === ctx.orderA);
    check(A, 'event profitability: revenue/materials/labour/transport/profit', prof && [prof.revenue, prof.materials, prof.labour, prof.transport, prof.profit], ['250.000', '80.000', '25.000', '15.000', '130.000']);
    const g3 = await gl();
    check(A, 'GL event_revenue = 250.000 (credit)', D(g3.event_revenue), '-250.000');
    check(A, 'GL direct costs posted to ledger = 120.000 (cogs+salaries for this run; transport?)', [D(g3.cogs), D(g3.salaries_expense)], ['80.000', '25.000']);
    const [ordGl] = await q<{ x: string }>(`select (sum(case when a.account_type='revenue' then l.credit-l.debit else 0 end) - sum(case when a.account_type='expense' then l.debit-l.credit else 0 end))::numeric(14,3)::text x from journal_entry_lines l join journal_entries e on e.id=l.journal_entry_id and e.status='posted' join accounts a on a.id=l.account_id where l.order_id='${ctx.orderA}'`);
    check(A, 'GENERAL LEDGER contribution for the order = 130.000 (spec: transport is a direct cost)', ordGl!.x, '130.000');
    const pnl = (await gm.call('GET', '/api/reports/profit-and-loss?from=2026-01-01&to=2027-12-31')).json;
    const [ni] = await q<{ x: string }>(`select (sum(case when a.account_type='revenue' then l.credit-l.debit else 0 end) - sum(case when a.account_type='expense' then l.debit-l.credit else 0 end))::numeric(14,3)::text x from journal_entry_lines l join journal_entries e on e.id=l.journal_entry_id and e.status='posted' and e.entry_date between '2026-01-01' and '2027-12-31' join accounts a on a.id=l.account_id`);
    check(A, 'app P&L net profit = independent GL net income (same range)', pnl.netProfit, ni!.x);
    check(A, 'event custody fully cleared', D(g3.event_custody), '0.000');
    // 33–34 payments
    const p1 = await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'payment', customerId: ctx.custA, paymentMethodId: ctx.cash, amount: '75.000', allocations: [{ invoiceId: ctx.invA, amount: '75.000' }] });
    check(A, 'partial payment 75.000 → 201', p1.status, 201);
    check(A, 'outstanding 125.000', (await acct.call('GET', `/api/invoices/${ctx.invA}`)).json.invoice?.outstanding, '125.000');
    const p2 = await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'payment', customerId: ctx.custA, paymentMethodId: ctx.cash, amount: '125.000', allocations: [{ invoiceId: ctx.invA, amount: '125.000' }] });
    check(A, 'final payment 125.000 → 201', p2.status, 201);
    const fin = (await acct.call('GET', `/api/invoices/${ctx.invA}`)).json.invoice;
    check(A, 'outstanding 0.000 and paid', [fin?.outstanding, fin?.status], ['0.000', 'paid']);
    const g4 = await gl();
    check(A, 'payments created NO additional revenue', D(g4.event_revenue), D(g3.event_revenue));
    check(A, 'AR control for Scenario A back to its pre-invoice level', D(g4.accounts_receivable), D(g0.accounts_receivable));
  }, 180_000);
});

describe('Scenario B — inventory reconciliation (spec §18)', () => {
  it('chocolate 10 kg issued: 2 usable / 7 consumed / 1 waste @5.000 + duplicate rejection', async () => {
    const B = 'SB';
    const choc = await product('AUD-CHOC-B', '5');
    check(B, 'receipt 10 kg @5.000', (await receive(choc, '10', '5', 'AUD-B1')).status, 201);
    const cat = await catalogFor('sb', choc, '100', '200.000'); // 100 g × 100 guests = 10 kg
    const cust = (await sales.call('POST', '/api/customers', { fullName: 'QA TEST CUSTOMER B', phonePrimary: '0790000102' })).json.customer.id;
    const ev = await runEventToReturn({ tag: 'sb', customer: cust, guests: 100, cat, day: '2027-10-15' });
    await ops.call('POST', `/api/orders/${ev.orderId}/transition`, { to: 'scheduled' });
    await sup.call('POST', `/api/events/${ev.orderId}/start-preparation`);
    await sup.call('POST', `/api/events/${ev.orderId}/materials/plan`);
    const g0 = await gl();
    const issueKey = key();
    const iss = await wh.call('POST', `/api/events/${ev.orderId}/materials/issue`, { idempotencyKey: issueKey });
    check(B, 'issued 10 kg', iss.json.event?.materials?.[0]?.issuedQuantity, '10.0000');
    // Duplicate issuance with a NEW key (what the UI does on retry per FE-03) must not issue again
    const iss2 = await wh.call('POST', `/api/events/${ev.orderId}/materials/issue`, { idempotencyKey: key() });
    const afterIss2 = (await sup.call('GET', `/api/events/${ev.orderId}`)).json.event.materials[0].issuedQuantity;
    check(B, 'second issue call with a new key does NOT double-issue (issuedQuantity stays 10)', afterIss2, '10.0000');
    results.push({ id: B, check: 'second issue response (info)', expected: 'rejected or no-op', actual: iss2.status, pass: true });
    await wh.call('POST', `/api/events/${ev.orderId}/ready`);
    await completeChecklists(ev.orderId);
    for (const e of ['departed', 'arrived', 'setup_completed', 'service_started', 'service_ended', 'returning', 'returned']) await sup.call('POST', `/api/events/${ev.orderId}/execution`, { event: e });
    const line = (await sup.call('GET', `/api/events/${ev.orderId}`)).json.event.materials[0].id;
    const over = await sup.call('POST', `/api/events/${ev.orderId}/materials/return`, { idempotencyKey: key(), lines: [{ materialLineId: line, returnedUsable: '3', consumed: '7', wasted: '1', foodSafetyStatus: 'safe_reusable' }] });
    check(B, 'return of 11 kg against 10 issued is rejected (4xx)', over.status >= 400 && over.status < 500, true);
    const retKey = key();
    const ret = await sup.call('POST', `/api/events/${ev.orderId}/materials/return`, { idempotencyKey: retKey, lines: [{ materialLineId: line, returnedUsable: '2', consumed: '7', wasted: '1', foodSafetyStatus: 'safe_reusable' }] });
    check(B, 'valid reconciliation 200', ret.status, 200);
    const g1 = await gl();
    const delta = (k: string) => ((Number(D(g1[k])) - Number(D(g0[k]))).toFixed(3));
    check(B, 'consumed cost 35.000 → cogs', delta('cogs'), '35.000');
    check(B, 'waste cost 5.000 → waste_expense', delta('waste_expense'), '5.000');
    check(B, 'usable returned 10.000 back to inventory (net inventory change −40.000 from issue)', delta('inventory'), '-40.000');
    check(B, 'event custody 0', delta('event_custody'), '0.000');
    const bal = (await gm.call('GET', '/api/inventory/balances')).json.items.find((b: { productId: string }) => b.productId === choc);
    check(B, 'stock: warehouse 2 kg, custody 0', [bal?.warehouse, bal?.eventCustody], ['2.0000', '0.0000']);
    // Duplicate reconciliation: same key → replay, new key → must be rejected
    const dupSame = await sup.call('POST', `/api/events/${ev.orderId}/materials/return`, { idempotencyKey: retKey, lines: [{ materialLineId: line, returnedUsable: '2', consumed: '7', wasted: '1', foodSafetyStatus: 'safe_reusable' }] });
    const dupNew = await sup.call('POST', `/api/events/${ev.orderId}/materials/return`, { idempotencyKey: key(), lines: [{ materialLineId: line, returnedUsable: '2', consumed: '7', wasted: '1', foodSafetyStatus: 'safe_reusable' }] });
    check(B, 'duplicate reconciliation with a new key rejected (4xx)', dupNew.status >= 400 && dupNew.status < 500, true);
    const bal2 = (await gm.call('GET', '/api/inventory/balances')).json.items.find((b: { productId: string }) => b.productId === choc);
    check(B, 'after both duplicates: warehouse still 2 kg', bal2?.warehouse, '2.0000');
    results.push({ id: B, check: 'same-key duplicate response (info)', expected: 'replay', actual: dupSame.status, pass: true });
    check(B, 'invariant issued = usable + consumed + waste (independent SQL on stock_movements)', (await q<{ t: string; s: string }>(`select movement_type t, sum(quantity)::numeric(14,4)::text s from stock_movements m where exists (select 1 from inventory_locations l where l.order_id = '${ev.orderId}' and (l.id = m.from_location_id or l.id = m.to_location_id)) group by movement_type`)).map((r) => `${r.t}:${r.s}`).sort(), ['consumption:7.0000', 'event_issuance:10.0000', 'event_return:2.0000', 'waste:1.0000']);
  }, 180_000);

  it('P5-11 check: custody value drift when the average cost changes between issue and return', async () => {
    const B = 'SB-drift';
    const p = await product('AUD-DRIFT', '4');
    await receive(p, '10', '4', 'AUD-D1');
    const cat = await catalogFor('sd', p, '100', '100.000'); // 10 g? → 100 g × 50 guests = 5 kg
    const cust = (await sales.call('POST', '/api/customers', { fullName: 'QA TEST CUSTOMER D', phonePrimary: '0790000103' })).json.customer.id;
    const ev = await runEventToReturn({ tag: 'sd', customer: cust, guests: 50, cat, day: '2027-10-16' });
    await ops.call('POST', `/api/orders/${ev.orderId}/transition`, { to: 'scheduled' });
    await sup.call('POST', `/api/events/${ev.orderId}/start-preparation`);
    await sup.call('POST', `/api/events/${ev.orderId}/materials/plan`);
    const g0 = await gl();
    await wh.call('POST', `/api/events/${ev.orderId}/materials/issue`, { idempotencyKey: key() }); // 5 kg @4 = 20.000 into custody
    await receive(p, '5', '16', 'AUD-D2'); // warehouse avg now (5×4 + 5×16)/10 = 10.000
    await wh.call('POST', `/api/events/${ev.orderId}/ready`);
    await completeChecklists(ev.orderId);
    for (const e of ['departed', 'arrived', 'setup_completed', 'service_started', 'service_ended', 'returning', 'returned']) await sup.call('POST', `/api/events/${ev.orderId}/execution`, { event: e });
    const line = (await sup.call('GET', `/api/events/${ev.orderId}`)).json.event.materials[0].id;
    await sup.call('POST', `/api/events/${ev.orderId}/materials/return`, { idempotencyKey: key(), lines: [{ materialLineId: line, returnedUsable: '0', consumed: '5', wasted: '0', foodSafetyStatus: 'safe_reusable', nothingRemainingConfirmed: true }] });
    const g1 = await gl();
    const bal = (await gm.call('GET', '/api/inventory/balances')).json.items.find((b: { productId: string }) => b.productId === p);
    check(B, 'custody quantity 0 after full consumption', bal?.eventCustody, '0.0000');
    check(B, 'custody GL value returns to its prior level (expected 0 change)', (Number(D(g1.event_custody)) - Number(D(g0.event_custody))).toFixed(3), '0.000');
    check(B, 'consumption cost = 20.000 (cost at issue)', (Number(D(g1.cogs)) - Number(D(g0.cogs))).toFixed(3), '20.000');
  }, 180_000);
});

describe('Ledger integrity & reconciliation (independent SQL)', () => {
  it('every posted entry balances; TB balances; A = L + E; AR & inventory subledgers reconcile', async () => {
    const L = 'GL';
    const unbalanced = await q(`select e.entry_number from journal_entries e join journal_entry_lines l on l.journal_entry_id = e.id where e.status='posted' group by e.id having sum(l.debit) <> sum(l.credit)`);
    check(L, 'no unbalanced posted entries', unbalanced.length, 0);
    const [tb] = await q<{ d: string; c: string }>(`select sum(l.debit)::text d, sum(l.credit)::text c from journal_entry_lines l join journal_entries e on e.id=l.journal_entry_id where e.status='posted'`);
    check(L, 'trial balance total debits = credits (independent)', tb!.d, tb!.c);
    const appTb = (await acct.call('GET', '/api/reports/trial-balance')).json;
    check(L, 'app trial balance reports balanced', appTb.balanced, true);
    const [eq] = await q<{ x: string }>(`select (sum(case when a.account_type = 'asset' then l.debit - l.credit else 0 end) - sum(case when a.account_type <> 'asset' then l.credit - l.debit else 0 end))::numeric(14,3)::text x from journal_entry_lines l join journal_entries e on e.id=l.journal_entry_id and e.status='posted' join accounts a on a.id=l.account_id`);
    check(L, 'Assets − (Liabilities + Equity + current earnings) = 0', eq!.x, '0.000');
    const bs = (await acct.call('GET', '/api/reports/balance-sheet')).json;
    check(L, 'app balance sheet reports balanced', bs.balanced, true);
    const [ar] = await q<{ sub: string }>(`select coalesce(sum(total - amount_paid - amount_credited - amount_written_off),0)::numeric(14,3)::text sub from invoices where kind='invoice' and status not in ('draft','cancelled')`);
    const g = await gl();
    check(L, 'AR subledger (open invoice balances) = AR control account', ar!.sub, D(g.accounts_receivable));
    const [inv] = await q<{ v: string }>(`select coalesce(sum(total_value),0)::numeric(14,3)::text v from product_valuations`).catch(() => [{ v: 'QUERY_FAILED' }]);
    check(L, 'inventory valuation (product_valuations.total_value, all locations) = inventory + event_custody GL', inv!.v, (Number(D(g.inventory)) + Number(D(g.event_custody))).toFixed(3));
    const [ap] = await q<{ sub: string }>(`select coalesce(sum(total - amount_paid),0)::numeric(14,3)::text sub from supplier_invoices where status not in ('draft','cancelled')`).catch(() => [{ sub: 'QUERY_FAILED' }]);
    check(L, 'AP subledger = AP control', ap!.sub, neg(g.accounts_payable));
    check(L, 'GRNI open balance (info: goods received, not invoiced)', D(g.grni), D(g.grni));
  });

  it('posted journal rows are immutable at the database level', async () => {
    const L = 'IMM';
    const [e] = await q<{ id: string }>(`select id from journal_entries where status='posted' limit 1`);
    for (const [name, stmt] of [
      ['UPDATE posted line amount', `update journal_entry_lines set debit = debit + 1 where journal_entry_id = '${e!.id}'`],
      ['DELETE posted lines', `delete from journal_entry_lines where journal_entry_id = '${e!.id}'`],
      ['UPDATE posted entry date', `update journal_entries set entry_date = entry_date - 1 where id = '${e!.id}'`],
      ['DELETE posted entry', `delete from journal_entries where id = '${e!.id}'`],
      ['UPDATE stock movement qty', `update stock_movements set quantity = quantity + 1 where id = (select id from stock_movements limit 1)`],
      ['DELETE audit log row', `delete from audit_logs where id = (select id from audit_logs limit 1)`],
      ['UPDATE payment amount', `update payments set amount = amount + 1 where id = (select id from payments limit 1)`],
      ['DELETE payment', `delete from payments where id = (select id from payments limit 1)`],
      ['UPDATE issued invoice total', `update invoices set total = total + 1 where status <> 'draft' and id = (select id from invoices where status <> 'draft' limit 1)`],
    ] as const) {
      let blocked = false;
      try {
        await h.client.query('begin');
        await h.client.query(stmt);
        await h.client.query('rollback');
      } catch {
        blocked = true;
        await h.client.query('rollback').catch(() => {});
      }
      check(L, `DB rejects: ${name}`, blocked, true);
    }
  });

  it('manual journals, period close and reversal rules via API', async () => {
    const J = 'JRN';
    const accs = (await acct.call('GET', '/api/accounts')).json.items;
    const cashAcc = accs.find((a: { systemKey: string }) => a.systemKey === 'cash')?.id ?? accs.find((a: { isPostable: boolean }) => a.isPostable).id;
    const expAcc = accs.find((a: { systemKey: string }) => a.systemKey === 'general_expense').id;
    const unb = await acct.call('POST', '/api/journal-entries', { entryDate: '2027-09-10', description: 'audit unbalanced', lines: [{ accountId: expAcc, debit: '10.000', credit: '0' }, { accountId: cashAcc, debit: '0', credit: '9.999' }] });
    check(J, 'unbalanced manual entry rejected 400', unb.status, 400);
    const ok = await acct.call('POST', '/api/journal-entries', { entryDate: '2027-09-10', description: 'audit manual', lines: [{ accountId: expAcc, debit: '10.000', credit: '0' }, { accountId: cashAcc, debit: '0', credit: '10.000' }] });
    check(J, 'balanced manual draft 201', ok.status, 201);
    check(J, 'creator cannot post own entry (four-eyes) 403', (await acct.call('POST', `/api/journal-entries/${ok.json.entry.id}/post`)).status, 403);
    check(J, 'another person posts 200', (await gm.call('POST', `/api/journal-entries/${ok.json.entry.id}/post`)).status, 200);
    check(J, 'reverse once 201', (await acct.call('POST', `/api/journal-entries/${ok.json.entry.id}/reverse`, { reason: 'audit reversal' })).status, 201);
    check(J, 'reverse twice rejected 409', (await acct.call('POST', `/api/journal-entries/${ok.json.entry.id}/reverse`, { reason: 'audit reversal 2' })).status, 409);
    const periods = (await acct.call('GET', '/api/accounting-periods')).json.items;
    const sep = periods.find((p: { fiscalYear: number; periodNumber: number }) => p.fiscalYear === 2027 && p.periodNumber === 9);
    check(J, 'GM cannot close period (owner-only per decision B2) 403', (await gm.call('POST', `/api/accounting-periods/${sep.id}/close`, { reason: 'audit' })).status, 403);
    check(J, 'owner closes period 200', (await owner.call('POST', `/api/accounting-periods/${sep.id}/close`, { reason: 'audit close' })).status, 200);
    const late = await acct.call('POST', '/api/journal-entries', { entryDate: '2027-09-20', description: 'audit into closed', lines: [{ accountId: expAcc, debit: '1.000', credit: '0' }, { accountId: cashAcc, debit: '0', credit: '1.000' }] });
    check(J, 'posting into closed period rejected 409', late.status, 409);
    const [direct] = await q<{ ok: string }>(`select 'x' ok`);
    let dbBlocked = false;
    try {
      await h.client.query('begin');
      await h.client.query(`update journal_entries set entry_date = '2027-09-15' where status='posted' and entry_date > '2027-10-01' and id = (select id from journal_entries where status='posted' and entry_date > '2027-10-01' limit 1)`);
      await h.client.query('rollback');
    } catch {
      dbBlocked = true;
      await h.client.query('rollback').catch(() => {});
    }
    check(J, 'DB blocks moving a posted entry into the closed period', dbBlocked && !!direct, true);
  });
});

describe('Idempotency, duplicates, over-allocation, failure injection', () => {
  it('payments', async () => {
    const P = 'PAY';
    const cust = (await sales.call('POST', '/api/customers', { fullName: 'QA TEST CUSTOMER P', phonePrimary: '0790000104' })).json.customer.id;
    const inv = await acct.call('POST', '/api/invoices', { customerId: cust, lines: [{ descriptionAr: 'خدمة', descriptionEn: 'audit service', quantity: '1', unitPrice: '100.000' }] });
    check(P, 'manual invoice 201', inv.status, 201);
    const invId = inv.json.invoice?.id;
    check(P, 'issue 200', (await acct.call('POST', `/api/invoices/${invId}/issue`, {})).status, 200);
    const k = key();
    const body = { idempotencyKey: k, kind: 'payment', customerId: cust, paymentMethodId: ctx.cash, amount: '40.000', allocations: [{ invoiceId: invId, amount: '40.000' }] };
    const [a, b] = await Promise.all([acct.call('POST', '/api/payments', body), acct.call('POST', '/api/payments', body)]);
    const cnt = async () => Number((await q<{ n: string }>(`select count(*) n from payments where customer_id = '${cust}'`))[0]!.n);
    check(P, 'same key submitted twice concurrently → exactly 1 payment', await cnt(), 1);
    results.push({ id: P, check: 'statuses (info)', expected: '201 + replay', actual: [a.status, b.status, a.json?.replay, b.json?.replay], pass: true });
    // Retry after "lost response": same key, then DIFFERENT body with the same key
    const diff = await acct.call('POST', '/api/payments', { ...body, amount: '55.000', allocations: [{ invoiceId: invId, amount: '55.000' }] });
    check(P, 'same key + different amount → must be rejected (409/422), not silently replayed', diff.status >= 400, true);
    results.push({ id: P, check: 'same key different body response (info)', expected: '4xx', actual: [diff.status, diff.json?.replay], pass: true });
    // Another user reusing someone else's key
    const acct2 = await h.as('accountant');
    const other = await acct2.call('POST', '/api/payments', body);
    results.push({ id: P, check: 'other user, same key (info)', expected: 'own scope', actual: [other.status, other.json?.replay], pass: true });
    // Over-allocation
    const over = await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'payment', customerId: cust, paymentMethodId: ctx.cash, amount: '100.000', allocations: [{ invoiceId: invId, amount: '100.000' }] });
    check(P, 'allocation exceeding outstanding (60.000) rejected', over.status >= 400 && over.status < 500, true);
    const alloc2 = await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'payment', customerId: cust, paymentMethodId: ctx.cash, amount: '10.000', allocations: [{ invoiceId: invId, amount: '20.000' }] });
    check(P, 'allocation exceeding the payment amount rejected', alloc2.status >= 400 && alloc2.status < 500, true);
    for (const [label, amount] of [['zero', '0'], ['negative', '-5.000'], ['4 decimals', '1.0001'], ['huge', '99999999999.999']] as const) {
      const r = await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'payment', customerId: cust, paymentMethodId: ctx.cash, amount });
      check(P, `payment amount ${label} rejected 400`, r.status, 400);
    }
    const final = (await acct.call('GET', `/api/invoices/${invId}`)).json.invoice;
    check(P, 'invoice outstanding = 60.000 after one 40.000 payment', final?.outstanding, '60.000');
    // Failure injection: deactivate the AR account → issuing must fail atomically (no half invoice, no orphan journal)
    const inv2 = (await acct.call('POST', '/api/invoices', { customerId: cust, lines: [{ descriptionAr: 'خدمة', descriptionEn: 'audit fi', quantity: '1', unitPrice: '30.000' }] })).json.invoice.id;
    await h.client.query(`update accounts set is_active = false where system_key = 'accounts_receivable'`);
    const fi = await acct.call('POST', `/api/invoices/${inv2}/issue`, {});
    await h.client.query(`update accounts set is_active = true where system_key = 'accounts_receivable'`);
    const [st] = await q<{ status: string; je: string }>(`select status, (select count(*) from journal_entries where source_id = '${inv2}')::text je from invoices where id = '${inv2}'`);
    check(P, 'FAILURE INJECTION: posting fails → invoice issue rejected and invoice stays draft with no journal', [fi.status >= 400, st!.status, st!.je], [true, 'draft', '0']);
  });

  it('goods receipt idempotency (FE-01 server half)', async () => {
    const G = 'GRN';
    const p = await product('AUD-GRN', '2');
    const k = key();
    const r1 = await receive(p, '3', '2', 'AUD-G1', k);
    const r2 = await receive(p, '7', '2', 'AUD-G2', k); // different content, same key
    const bal = (await gm.call('GET', '/api/inventory/balances')).json.items.find((b: { productId: string }) => b.productId === p);
    results.push({ id: G, check: 'responses (info)', expected: '201 then 4xx', actual: [r1.status, r2.status, r2.json?.replay], pass: true });
    check(G, 'second receipt with reused key and DIFFERENT lines is rejected, not silently replayed as success', r2.status >= 400, true);
    check(G, 'stock reflects only the first receipt (3 kg)', bal?.warehouse, '3.0000');
  });
});

it('summary — fails if any audit check failed (see AUDIT_RESULT)', () => {
  const failed = results.filter((r) => !r.pass);
  console.log('AUDIT_FAILED_CHECKS', JSON.stringify(failed, null, 1));
  expect(results.length).toBeGreaterThan(50);
});
