/**
 * Repair Phase A regression tests (docs/audit/PRIORITIZED_REPAIR_PLAN.md on branch audit/v1).
 * Each block reproduces one audited defect with expected values written independently of the product code.
 */
import { roles, users } from '@dj/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, type Harness } from './helpers';

type Client = Awaited<ReturnType<Harness['as']>>;
let h: Harness;
let owner: Client, gm: Client, ops: Client, sales: Client, wh: Client, sup: Client, acct: Client, hr: Client;
let n = 0;
const key = () => `phase-a-${Date.now()}-${n++}`;
const ctx: Record<string, string> = {};

/** Independent GL balance (debit − credit) of one system account, optionally for one order. */
async function gl(systemKey: string, orderId?: string) {
  const r = await h.client.query<{ b: string }>(
    `select coalesce(sum(l.debit - l.credit), 0)::numeric(14,3)::text b from journal_entry_lines l
     join journal_entries e on e.id = l.journal_entry_id and e.status = 'posted'
     join accounts a on a.id = l.account_id where a.system_key = $1 ${orderId ? 'and l.order_id = $2' : ''}`,
    orderId ? [systemKey, orderId] : [systemKey],
  );
  return r.rows[0]!.b;
}

beforeAll(async () => {
  h = await setup();
  [owner, gm, ops, sales, wh, sup, acct, hr] = await Promise.all(['owner', 'general_manager', 'operations_manager', 'sales_cs', 'warehouse_keeper', 'event_supervisor', 'accountant', 'hr_officer'].map((r) => h.as(r)));
  const units = Object.fromEntries((await gm.call('GET', '/api/units')).json.units.map((x: { code: string; id: string }) => [x.code, x.id]));
  Object.assign(ctx, { kg: units.kg, g: units.g });
  ctx.cat = (await gm.call('GET', '/api/product-categories')).json.items.find((c: { code: string }) => c.code === 'chocolate').id;
  ctx.supplier = (await gm.call('POST', '/api/suppliers', { code: 'PA-SUP', name: 'Phase A supplier' })).json.item.id;
  ctx.cash = (await acct.call('GET', '/api/payment-methods')).json.methods.find((x: { code: string }) => x.code === 'cash').id;
});
afterAll(async () => h.close());

const product = async (sku: string, cost: string) => (await gm.call('POST', '/api/products', { sku, categoryId: ctx.cat, nameAr: sku, nameEn: sku, purchaseUnitId: ctx.kg, inventoryUnitId: ctx.kg, recipeUnitId: ctx.g, standardCost: cost })).json.item.id as string;
const receive = (productId: string, qty: string, cost: string, batch: string, k = key()) =>
  wh.call('POST', '/api/goods-receipts', { supplierId: ctx.supplier, receivedAt: new Date().toISOString(), idempotencyKey: k, lines: [{ productId, quantity: qty, unitId: ctx.kg, unitCost: cost, batchNumber: batch, expiryDate: '2030-01-01' }] });

/** Cart type + unit + departure checklist + recipe (g/guest) + package price → order accepted by the customer. */
async function acceptedOrder(tag: string, productId: string, gramsPerGuest: string, guests: number, price: string, day: string) {
  const recipe = await gm.call('POST', '/api/recipes', { code: `pa-${tag}`, nameAr: tag, nameEn: tag, version: { yieldBasis: 'per_guest', yieldQuantity: '1', prepAllowancePercent: '0', items: [{ productId, quantity: gramsPerGuest, unitId: ctx.g }] } });
  const rv = (await gm.call('GET', `/api/recipes/${recipe.json.item.id}`)).json.versions[0].id;
  await gm.call('POST', `/api/recipe-versions/${rv}/activate`);
  const cartType = (await gm.call('POST', '/api/cart-types', { code: `pa-${tag}`, nameAr: tag, nameEn: tag })).json.item.id;
  await gm.call('POST', '/api/checklist-templates', { code: `pa-${tag}-dep`, cartTypeId: cartType, stage: 'departure', nameAr: 'مغادرة', nameEn: 'Departure', items: [{ labelAr: 'تحميل', labelEn: 'Loaded', itemType: 'checkbox' }] });
  const unit = (await gm.call('POST', '/api/cart-units', { assetCode: `PA-${tag}`.toUpperCase(), cartTypeId: cartType })).json.item.id;
  const pkg = await gm.call('POST', '/api/packages', { code: `pa-${tag}`, nameAr: tag, nameEn: tag, cartTypeId: cartType, version: { pricingMethod: 'package', durationMinutes: 180, staffCount: 2, price, items: [{ recipeVersionId: rv, quantity: '1', quantityBasis: 'per_guest' }] } });
  const pv = (await gm.call('GET', `/api/packages/${pkg.json.item.id}`)).json.versions[0].id;
  await gm.call('POST', `/api/package-versions/${pv}/activate`);
  const customer = (await sales.call('POST', '/api/customers', { fullName: `Customer ${tag}`, phonePrimary: `07900${String(1000 + n++).slice(-4)}1` })).json.customer.id;
  const o = await sales.call('POST', '/api/orders', { customerId: customer, guestCount: guests, event: { eventDate: day, plannedServiceStartAt: `${day}T16:00:00+03:00`, plannedServiceEndAt: `${day}T19:00:00+03:00` }, carts: [{ cartTypeId: cartType, cartUnitId: unit }] });
  const orderId = o.json.order.id as string;
  await sales.call('PUT', `/api/order-carts/${o.json.order.carts[0].id}/packages`, { packageVersionIds: [pv] });
  await sales.call('POST', `/api/orders/${orderId}/hold`);
  const q = await sales.call('POST', `/api/orders/${orderId}/quotations`, { pricingMethod: 'package', depositPercent: '20' });
  const token = (await sales.call('POST', `/api/quotation-versions/${q.json.version.id}/send`)).json.url.split('/q/')[1];
  expect((await h.request('POST', `/api/public/quotations/${token}/accept`, { body: { name: 'Customer' }, headers: { 'cf-connecting-ip': '192.0.2.77' } })).status).toBe(200);
  return { orderId, customer };
}
async function prepareAndIssue(orderId: string) {
  expect((await ops.call('POST', `/api/orders/${orderId}/transition`, { to: 'scheduled' })).status).toBe(200);
  await sup.call('POST', `/api/events/${orderId}/start-preparation`);
  await sup.call('POST', `/api/events/${orderId}/materials/plan`);
  expect((await wh.call('POST', `/api/events/${orderId}/materials/issue`, { idempotencyKey: key() })).status).toBe(200);
}
async function departAndReturn(orderId: string, line: Record<string, unknown>) {
  await wh.call('POST', `/api/events/${orderId}/ready`);
  await sup.call('POST', `/api/events/${orderId}/checklists/generate`);
  for (const cl of (await sup.call('GET', `/api/events/${orderId}`)).json.event.checklists) for (const it of cl.items) await sup.call('POST', `/api/checklist-items/${it.id}/complete`, { checked: true });
  for (const e of ['departed', 'arrived', 'setup_completed', 'service_started', 'service_ended', 'returning', 'returned']) expect((await sup.call('POST', `/api/events/${orderId}/execution`, { event: e })).status, e).toBe(200);
  const materialLineId = (await sup.call('GET', `/api/events/${orderId}`)).json.event.materials[0].id;
  const r = await sup.call('POST', `/api/events/${orderId}/materials/return`, { idempotencyKey: key(), lines: [{ materialLineId, foodSafetyStatus: 'safe_reusable', ...line }] });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
}

describe('DJ-AUDIT-0003 — no privilege escalation through role assignment', () => {
  it('a staff admin cannot move a user into a role holding keys the admin lacks (update and create)', async () => {
    const held = new Set<string>((await hr.call('GET', '/api/auth/me')).json.permissions);
    const grants = ['users.view', 'users.edit', 'users.create'].filter((k) => !held.has(k)).map((k) => ({ permissionKey: k, effect: 'grant', reason: 'phase A test' }));
    expect((await owner.call('PUT', `/api/users/${hr.user.id}/permissions`, { overrides: grants })).status).toBe(200);
    const victim = await h.createUser('driver');
    const res = await hr.call('PATCH', `/api/users/${victim.id}`, { roleId: h.roleIds.accountant });
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe('PERMISSION_ESCALATION_FORBIDDEN');
    const [after] = await h.db.select().from(users).where(eq(users.id, victim.id));
    expect(after!.roleId).toBe(h.roleIds.driver);
    const created = await hr.call('POST', '/api/users', { email: 'pa-new-acct@test.dipandjoy.test', fullName: 'New Accountant', roleId: h.roleIds.accountant, locale: 'ar' });
    expect(created.status).toBe(403);
  });

  it('a GM can still assign default staff roles (all keys held by the GM)', async () => {
    const u = await h.createUser('driver');
    expect((await gm.call('PATCH', `/api/users/${u.id}`, { roleId: h.roleIds.sales_cs })).status).toBe(200);
  });

  it('a GM cannot assign a staff role to which the Owner added a GM-excluded key (decision B2)', async () => {
    const acc = (await owner.call('GET', `/api/roles/${h.roleIds.accountant}`)).json.permissionKeys as string[];
    expect((await owner.call('PUT', `/api/roles/${h.roleIds.accountant}/permissions`, { permissionKeys: [...acc, 'accounting.periods.manage'], reason: 'phase A test' })).status).toBe(200);
    const u = await h.createUser('driver');
    const res = await gm.call('PATCH', `/api/users/${u.id}`, { roleId: h.roleIds.accountant });
    expect(res.status).toBe(403);
    expect(res.json.error.details.keys).toContain('accounting.periods.manage');
    // the Owner (wildcard) still can
    expect((await owner.call('PATCH', `/api/users/${u.id}`, { roleId: h.roleIds.accountant })).status).toBe(200);
    expect((await owner.call('PUT', `/api/roles/${h.roleIds.accountant}/permissions`, { permissionKeys: acc, reason: 'phase A test restore' })).status).toBe(200);
  });
});

describe('DJ-AUDIT-0004 — an idempotency key is bound to its request content and its user', () => {
  it('payments: same key + same body replays; different body → 409; another user → 409; nothing extra is stored', async () => {
    const cust = (await sales.call('POST', '/api/customers', { fullName: 'Idem Customer', phonePrimary: '0791234567' })).json.customer.id;
    const k = key();
    const body = { idempotencyKey: k, kind: 'deposit', customerId: cust, paymentMethodId: ctx.cash, amount: '40.000' };
    const first = await acct.call('POST', '/api/payments', body);
    expect(first.status).toBe(201);
    const again = await acct.call('POST', '/api/payments', body);
    expect([again.status, again.json.replay, again.json.paymentId]).toEqual([200, true, first.json.paymentId]);
    const changed = await acct.call('POST', '/api/payments', { ...body, amount: '55.000' });
    expect([changed.status, changed.json.error?.code]).toEqual([409, 'IDEMPOTENCY_KEY_REUSED']);
    const other = await (await h.as('accountant')).call('POST', '/api/payments', body);
    expect([other.status, other.json.error?.code]).toEqual([409, 'IDEMPOTENCY_KEY_REUSED']);
    const count = await h.client.query<{ n: string }>(`select count(*)::text n from payments where customer_id = $1`, [cust]);
    expect(count.rows[0]!.n).toBe('1');
  });

  it('goods receipts: a reused key with different lines is refused, never reported as success', async () => {
    const p = await product('PA-IDEM', '2');
    const k = key();
    expect((await receive(p, '3', '2', 'PA-I1', k)).status).toBe(201);
    const second = await receive(p, '7', '2', 'PA-I2', k);
    expect([second.status, second.json.error?.code]).toEqual([409, 'IDEMPOTENCY_KEY_REUSED']);
    const bal = (await gm.call('GET', '/api/inventory/balances')).json.items.find((b: { productId: string }) => b.productId === p);
    expect(bal.warehouse).toBe('3.0000');
  });
});

describe('DJ-AUDIT-0006 — event custody keeps the cost captured at issue (decision P5-11)', () => {
  it('average cost changes while stock is at the event: consumption at issue cost, custody clears to 0.000', async () => {
    const p = await product('PA-DRIFT', '4');
    await receive(p, '10', '4', 'PA-D1');
    const { orderId } = await acceptedOrder('drift', p, '100', 50, '100.000', '2027-10-16'); // 100 g × 50 = 5 kg
    const cogs0 = await gl('cogs');
    const inv0 = await gl('inventory');
    await prepareAndIssue(orderId); // 5 kg @ 4.000 = 20.000 into custody
    expect(await gl('event_custody', orderId)).toBe('20.000');
    await receive(p, '5', '16', 'PA-D2'); // company average moves to 8.000
    await departAndReturn(orderId, { returnedUsable: '0', consumed: '5', nothingRemainingConfirmed: true });
    expect(await gl('event_custody', orderId)).toBe('0.000');
    expect((Number(await gl('cogs')) - Number(cogs0)).toFixed(3)).toBe('20.000');
    // inventory GL since the baseline: −20.000 issued to the event + 80.000 second receipt = +60.000
    expect((Number(await gl('inventory')) - Number(inv0)).toFixed(3)).toBe('60.000');
    // warehouse holds 5 kg @4 + 5 kg @16 = 100.000, and the company valuation equals that
    const v = await h.client.query<{ q: string; t: string }>(`select quantity_on_hand::text q, total_value::numeric(14,3)::text t from product_valuations where product_id = $1`, [p]);
    expect(v.rows[0]).toEqual({ q: '10.0000', t: '100.000' });
  });

  it('partial usable return goes back at issue cost, custody still clears exactly', async () => {
    const p = await product('PA-DRIFT2', '3');
    await receive(p, '9', '3', 'PA-E1');
    const { orderId } = await acceptedOrder('drift2', p, '100', 30, '90.000', '2027-10-17'); // 3 kg @3 = 9.000
    const waste0 = await gl('waste_expense');
    await prepareAndIssue(orderId);
    await receive(p, '3', '11', 'PA-E2'); // average moves
    await departAndReturn(orderId, { returnedUsable: '1', consumed: '1.5', wasted: '0.5' });
    expect(await gl('event_custody', orderId)).toBe('0.000');
    expect((Number(await gl('waste_expense')) - Number(waste0)).toFixed(3)).toBe('1.500');
  });
});

describe('DJ-AUDIT-0007 — transport costs reach the general ledger and event profit (Scenario A = 130.000)', () => {
  it('Scenario A: revenue 250 − materials 80 − labour 25 − transport 15 = 130.000 in the report AND the ledger', async () => {
    const p = await product('PA-SA', '5');
    await receive(p, '20', '5', 'PA-S1');
    const day = '2027-10-14';
    const { orderId, customer } = await acceptedOrder('sa', p, '160', 100, '250.000', day); // 16 kg × 5 = 80.000
    const dep = await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'deposit', customerId: customer, orderId, paymentMethodId: ctx.cash, amount: '50.000' });
    const emp = await hr.call('POST', '/api/employees', { code: 'PA-E1', fullName: 'Crew', compensationType: 'per_event', perEventRate: '25.000' });
    expect((await gm.call('POST', `/api/orders/${orderId}/assignments`, { employeeId: emp.json.employee.id, assignmentRole: 'server', laborCost: '25.000' })).status).toBe(201);
    await prepareAndIssue(orderId);
    const tr = await ops.call('POST', `/api/orders/${orderId}/transport`, {});
    expect((await ops.call('PATCH', `/api/transport-assignments/${tr.json.item.id}`, { fuelCost: '10.000', otherCost: '5.000' })).status).toBe(200);
    expect(await gl('transport_expense', orderId)).toBe('15.000');
    expect(await gl('accrued_expenses', orderId)).toBe('-15.000');
    await departAndReturn(orderId, { returnedUsable: '0', consumed: '16', nothingRemainingConfirmed: true });
    expect((await ops.call('POST', `/api/events/${orderId}/reconcile`)).status).toBe(200);
    expect((await gm.call('POST', `/api/events/${orderId}/approve`)).json.event.status).toBe('operationally_closed');
    const run = await hr.call('POST', '/api/payroll-runs', { periodStart: '2027-10-01', periodEnd: '2027-10-31' });
    expect((await gm.call('POST', `/api/payroll-runs/${run.json.id}/post`)).status).toBe(200);
    const inv = await acct.call('POST', `/api/orders/${orderId}/invoice`);
    await acct.call('POST', `/api/invoices/${inv.json.invoice.id}/issue`, {});
    expect((await acct.call('POST', `/api/payments/${dep.json.paymentId}/allocate`, { invoiceId: inv.json.invoice.id, amount: '50.000' })).json.invoice.outstanding).toBe('200.000');
    const prof = (await gm.call('GET', `/api/reports/event-profitability?from=${day}&to=${day}`)).json.events.find((e: { orderId: string }) => e.orderId === orderId);
    expect([prof.revenue, prof.materials, prof.labour, prof.transport, prof.profit]).toEqual(['250.000', '80.000', '25.000', '15.000', '130.000']);
    const contribution = await h.client.query<{ x: string }>(
      `select (sum(case when a.account_type='revenue' then l.credit-l.debit else 0 end) - sum(case when a.account_type='expense' then l.debit-l.credit else 0 end))::numeric(14,3)::text x
       from journal_entry_lines l join journal_entries e on e.id=l.journal_entry_id and e.status='posted' join accounts a on a.id=l.account_id where l.order_id = $1`,
      [orderId],
    );
    expect(contribution.rows[0]!.x).toBe('130.000');
  });

  it('changing the cost posts only the difference; cancelling the assignment reverses it; nothing posts twice', async () => {
    const p = await product('PA-TR', '1');
    await receive(p, '5', '1', 'PA-T1');
    const { orderId } = await acceptedOrder('tr', p, '10', 10, '50.000', '2027-10-20');
    const tr = await ops.call('POST', `/api/orders/${orderId}/transport`, {});
    const id = tr.json.item.id;
    await ops.call('PATCH', `/api/transport-assignments/${id}`, { deliveryCost: '12.000' });
    await ops.call('PATCH', `/api/transport-assignments/${id}`, { deliveryCost: '12.000' }); // no change → no entry
    expect(await gl('transport_expense', orderId)).toBe('12.000');
    await ops.call('PATCH', `/api/transport-assignments/${id}`, { deliveryCost: '9.500' });
    expect(await gl('transport_expense', orderId)).toBe('9.500');
    const entries = await h.client.query<{ n: string }>(`select count(*)::text n from journal_entries where source_type = 'transport_assignment' and source_id = $1`, [id]);
    expect(entries.rows[0]!.n).toBe('2');
    expect((await ops.call('POST', `/api/transport-assignments/${id}/cancel`, { reason: 'event cancelled' })).status).toBe(200);
    expect(await gl('transport_expense', orderId)).toBe('0.000');
    expect(await gl('accrued_expenses', orderId)).toBe('0.000');
  });
});

describe('DJ-AUDIT-0027 — nothing can be applied to an invoice beyond its balance', () => {
  async function issuedInvoice(name: string, phone: string, amount: string) {
    const cust = (await sales.call('POST', '/api/customers', { fullName: name, phonePrimary: phone })).json.customer.id;
    const inv = await acct.call('POST', '/api/invoices', { customerId: cust, lines: [{ descriptionAr: 'خدمة', descriptionEn: 'Service', quantity: '1', unitPrice: amount }] });
    await acct.call('POST', `/api/invoices/${inv.json.invoice.id}/issue`, {});
    return { cust, invoiceId: inv.json.invoice.id as string };
  }

  it('deposit allocation above the outstanding amount is refused and nothing changes', async () => {
    const { cust, invoiceId } = await issuedInvoice('Alloc Customer', '0797654321', '50.000');
    const dep = await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'deposit', customerId: cust, paymentMethodId: ctx.cash, amount: '80.000' });
    const over = await acct.call('POST', `/api/payments/${dep.json.paymentId}/allocate`, { invoiceId, amount: '60.000' });
    expect([over.status, over.json.error?.code]).toEqual([409, 'OVERPAYMENT']);
    expect((await acct.call('GET', `/api/invoices/${invoiceId}`)).json.invoice.outstanding).toBe('50.000');
    expect((await acct.call('POST', `/api/payments/${dep.json.paymentId}/allocate`, { invoiceId, amount: '50.000' })).json.invoice.outstanding).toBe('0.000');
  });

  it('a payment allocated above the outstanding amount is refused and not stored', async () => {
    const { cust, invoiceId } = await issuedInvoice('Pay Customer', '0796543210', '30.000');
    const r = await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'payment', customerId: cust, paymentMethodId: ctx.cash, amount: '45.000', allocations: [{ invoiceId, amount: '45.000' }] });
    expect([r.status, r.json.error?.code]).toEqual([409, 'OVERPAYMENT']);
    const n2 = await h.client.query<{ n: string }>(`select count(*)::text n from payments where customer_id = $1`, [cust]);
    expect(n2.rows[0]!.n).toBe('0');
  });

  it('a write-off approved after the customer paid part of the invoice cannot exceed what is still owed', async () => {
    const { cust, invoiceId } = await issuedInvoice('WriteOff Customer', '0795432109', '50.000');
    const req = await acct.call('POST', '/api/receivables/write-offs', { invoiceId, amount: '50.000', reason: 'customer disappeared' });
    expect(req.status).toBe(202);
    // the customer then pays 30.000 before the Owner decides
    expect((await acct.call('POST', '/api/payments', { idempotencyKey: key(), kind: 'payment', customerId: cust, paymentMethodId: ctx.cash, amount: '30.000', allocations: [{ invoiceId, amount: '30.000' }] })).status).toBe(201);
    const decide = await owner.call('POST', `/api/approvals/${req.json.approval.id}/decide`, { decision: 'approve' });
    expect([decide.status, decide.json.error?.code]).toEqual([409, 'OVER_ALLOCATION']);
    const inv = (await acct.call('GET', `/api/invoices/${invoiceId}`)).json.invoice;
    expect([inv.outstanding, inv.amountWrittenOff]).toEqual(['20.000', '0.000']);
    expect(await gl('bad_debt_expense')).toBe('0.000');
  });
});

describe('DJ-AUDIT-0028 — the last active Owner cannot be removed', () => {
  it('an owner-tier administrator cannot deactivate or demote the only wildcard Owner', async () => {
    // Fresh harness: exactly one wildcard Owner exists.
    const h2 = await setup();
    try {
      const sole = await h2.createUser('owner');
      const [adminRole] = await h2.db.insert(roles).values({ key: 'pa_owner_admin', nameAr: 'مدير حسابات', nameEn: 'Owner-tier admin', tier: 'owner' }).returning();
      for (const k of ['users.view', 'users.edit', 'users.deactivate']) await h2.client.query(`insert into role_permissions (role_id, permission_key) values ($1, $2)`, [adminRole!.id, k]);
      const admin = await h2.as('owner', { roleId: adminRole!.id });
      const deact = await admin.call('POST', `/api/users/${sole.id}/deactivate`, { reason: 'phase A test' });
      expect([deact.status, deact.json.error?.code]).toEqual([409, 'LAST_OWNER_PROTECTED']);
      const demote = await admin.call('PATCH', `/api/users/${sole.id}`, { roleId: h2.roleIds.general_manager });
      // refused either by the last-owner guard (409) or by the no-escalation rule (403): both are safe
      expect([403, 409]).toContain(demote.status);
      const [s] = await h2.db.select().from(users).where(eq(users.id, sole.id));
      expect([s!.isActive, s!.roleId]).toEqual([true, h2.roleIds.owner]);
    } finally {
      await h2.close();
    }
  });
});
