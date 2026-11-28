import { journalEntries, journalEntryLines, orders } from '@dj/db';
import { businessDate } from '@dj/shared';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PREREQUISITE_CHECKS } from '../src/lib/order-workflow';
import { monthlyDepreciation } from '../src/routes/operations';
import { setup, type Harness } from './helpers';

type Client = Awaited<ReturnType<Harness['as']>>;
let h: Harness;
let owner: Client;
let gm: Client;
let hr: Client;
let ops: Client;
let acct: Client;
let crew: Client;
let cartTypeId: string;
let customerId: string;
let cash: string;
let n = 0;
const key = () => `hr-key-${Date.now()}-${n++}`;
// 1×1 PNG
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function order(day: string, startHour = 16) {
  const hh = String(startHour).padStart(2, '0');
  const end = String(startHour + 2).padStart(2, '0');
  const o = await gm.call('POST', '/api/orders', { customerId, guestCount: 10, event: { eventDate: day, plannedServiceStartAt: `${day}T${hh}:00:00+03:00`, plannedServiceEndAt: `${day}T${end}:00:00+03:00` }, carts: [{ cartTypeId }] });
  expect(o.status, JSON.stringify(o.json)).toBe(201);
  return o.json.order as { id: string; reference: string; operationalStatus: string };
}
async function balance(systemKey: string) {
  return (await gm.call('GET', '/api/accounts')).json.items.find((a: { systemKey: string }) => a.systemKey === systemKey).balance as string;
}

beforeAll(async () => {
  h = await setup();
  owner = await h.as('owner');
  gm = await h.as('general_manager');
  hr = await h.as('hr_officer');
  ops = await h.as('operations_manager');
  acct = await h.as('accountant');
  crew = await h.as('event_employee');
  cartTypeId = (await gm.call('POST', '/api/cart-types', { code: 'hr-cart', nameAr: 'عربة', nameEn: 'Cart' })).json.item.id;
  customerId = (await gm.call('POST', '/api/customers', { fullName: 'HR Customer', phonePrimary: '0790006666' })).json.customer.id;
  cash = (await gm.call('GET', '/api/payment-methods')).json.methods.find((x: { code: string }) => x.code === 'cash').id;
});
afterAll(async () => h.close());

describe('employees & sensitive documents', () => {
  let empId: string;
  it('compensation is hidden without employees.view_compensation and cannot be set without it', async () => {
    const e = await hr.call('POST', '/api/employees', { code: 'E-001', fullName: 'Salma Salaried', compensationType: 'monthly_salary', baseSalary: '600.000', userId: crew.user.id });
    expect(e.status, JSON.stringify(e.json)).toBe(201);
    empId = e.json.employee.id;
    expect(e.json.employee.baseSalary).toBe('600.000');
    const asOps = (await ops.call('GET', '/api/employees')).json.items.find((x: { id: string }) => x.id === empId);
    expect(asOps).toMatchObject({ baseSalary: null, compensationHidden: true });
    expect((await ops.call('GET', `/api/employees/${empId}`)).json.compensationItems).toEqual([]);
    expect((await ops.call('PATCH', `/api/employees/${empId}`, { baseSalary: '900.000' })).status).toBe(403);
    expect((await crew.call('GET', '/api/employees')).status).toBe(403);
    expect((await hr.call('PATCH', `/api/employees/${empId}`, { employmentStatus: 'suspended' })).json.error.code).toBe('REASON_REQUIRED');
  });

  it('documents go to the private bucket; download needs a short-lived link bound to the user, with the permission re-checked', async () => {
    expect((await hr.call('POST', `/api/employees/${empId}/documents`, { documentType: 'national_id', filename: 'id.png', mimeType: 'application/pdf', contentBase64: PNG })).json.error.code).toBe('FILE_TYPE_NOT_ALLOWED');
    const up = await hr.call('POST', `/api/employees/${empId}/documents`, { documentType: 'national_id', filename: 'id.png', mimeType: 'image/png', contentBase64: PNG, expiresOn: '2030-01-01' });
    expect(up.status, JSON.stringify(up.json)).toBe(201);
    const docs = (await hr.call('GET', `/api/employees/${empId}`)).json.documents;
    expect(docs[0]).toMatchObject({ documentType: 'national_id', mimeType: 'image/png' });
    expect(JSON.stringify(docs)).not.toMatch(/objectKey|employees\//);
    expect((await ops.call('POST', `/api/employee-documents/${docs[0].id}/link`)).status).toBe(403);
    const link = await hr.call('POST', `/api/employee-documents/${docs[0].id}/link`);
    expect(link.json.url).toMatch(/^\/api\/files\//);
    const dl = await hr.call('GET', link.json.url);
    expect(dl.status).toBe(200);
    expect(dl.headers.get('cache-control')).toContain('no-store');
    expect(dl.headers.get('content-disposition')).toContain('attachment');
    // a link is bound to the user who requested it
    expect((await gm.call('GET', link.json.url)).status).toBe(403);
    // tampered signature
    expect((await hr.call('GET', `${link.json.url.slice(0, -3)}abc`)).status).toBe(404);
    // unauthenticated
    expect((await h.request('GET', link.json.url)).status).toBe(401);
    // soft delete needs a reason and keeps the record
    expect((await hr.call('POST', `/api/employee-documents/${docs[0].id}/delete`, { reason: 'replaced by new scan' })).status).toBe(200);
    expect((await hr.call('GET', `/api/employees/${empId}`)).json.documents).toHaveLength(0);
  });
});

describe('assignments, leave and transport conflicts', () => {
  it('the same person / vehicle cannot be booked on overlapping events; approved leave blocks assignment', async () => {
    const emp = (await hr.call('POST', '/api/employees', { code: 'E-002', fullName: 'Pete PerEvent', compensationType: 'per_event', perEventRate: '25.000' })).json.employee.id;
    const o1 = await order('2027-10-01', 16);
    const o2 = await order('2027-10-01', 17);
    expect((await ops.call('POST', `/api/orders/${o1.id}/assignments`, { employeeId: emp, assignmentRole: 'server' })).status).toBe(201);
    expect((await ops.call('POST', `/api/orders/${o1.id}/assignments`, { employeeId: emp, assignmentRole: 'server' })).status).toBe(409);
    expect((await ops.call('POST', `/api/orders/${o2.id}/assignments`, { employeeId: emp, assignmentRole: 'server' })).json.error.code).toBe('RESOURCE_CONFLICT');
    // labour cost is confidential
    expect((await ops.call('POST', `/api/orders/${o2.id}/assignments`, { employeeId: emp, assignmentRole: 'server', laborCost: '30.000' })).status).toBe(403);
    const v = (await ops.call('POST', '/api/vehicles', { code: 'VAN-1', plateNumber: '12-34567' })).json.item.id;
    expect((await ops.call('POST', `/api/orders/${o1.id}/transport`, { vehicleId: v })).status).toBe(201);
    expect((await ops.call('POST', `/api/orders/${o2.id}/transport`, { vehicleId: v })).json.error.code).toBe('RESOURCE_CONFLICT');
    // leave: requested by HR for the employee, approved, then blocks a new assignment on that day
    const leave = await hr.call('POST', '/api/leave-requests', { employeeId: emp, leaveType: 'annual', startDate: '2027-10-05', endDate: '2027-10-06' });
    expect(leave.status).toBe(201);
    expect((await ops.call('POST', `/api/leave-requests/${leave.json.item.id}/decide`, { decision: 'approve' })).json.item.status).toBe('approved');
    const o3 = await order('2027-10-05');
    expect((await ops.call('POST', `/api/orders/${o3.id}/assignments`, { employeeId: emp, assignmentRole: 'server' })).json.error.code).toBe('LEAVE_CONFLICT');
    // and leave cannot be approved over an existing assignment
    const l2 = await hr.call('POST', '/api/leave-requests', { employeeId: emp, leaveType: 'annual', startDate: '2027-10-01', endDate: '2027-10-01' });
    expect((await ops.call('POST', `/api/leave-requests/${l2.json.item.id}/decide`, { decision: 'approve' })).json.error.code).toBe('LEAVE_CONFLICT');
  });

  it('crew members see their own assignments and record their own attendance', async () => {
    const mine = await crew.call('GET', '/api/me/assignments');
    expect(mine.status).toBe(200);
    expect((await crew.call('POST', '/api/me/attendance/check-in')).status).toBe(200);
    expect((await crew.call('POST', '/api/me/attendance/check-in')).json.error.code).toBe('ALREADY_CHECKED_IN');
    expect((await crew.call('POST', '/api/me/attendance/check-out')).status).toBe(200);
    expect((await crew.call('GET', '/api/attendance')).status).toBe(403);
  });
});

describe('payroll', () => {
  it('monthly + per-event payroll: advances recovered, event labour on the order, balanced posting by a second person, paid once', async () => {
    const pe = (await hr.call('POST', '/api/employees', { code: 'E-003', fullName: 'Paul PerEvent', compensationType: 'per_event', perEventRate: '20.000' })).json.employee.id;
    const mo = (await hr.call('POST', '/api/employees', { code: 'E-004', fullName: 'Mona Monthly', compensationType: 'monthly_salary', baseSalary: '500.000' })).json.employee.id;
    await hr.call('POST', `/api/employees/${mo}/compensation-items`, { kind: 'allowance', name: 'Transport', amount: '50.000' });
    await hr.call('POST', `/api/employees/${mo}/compensation-items`, { kind: 'deduction', name: 'Social security', amount: '37.500' });
    expect((await hr.call('POST', '/api/employee-advances', { idempotencyKey: key(), employeeId: mo, amount: '100.000', paymentMethodId: cash })).status).toBe(201);
    const ev1 = await order('2027-11-03');
    const ev2 = await order('2027-11-10');
    await ops.call('POST', `/api/orders/${ev1.id}/assignments`, { employeeId: pe, assignmentRole: 'server' });
    await ops.call('POST', `/api/orders/${ev2.id}/assignments`, { employeeId: pe, assignmentRole: 'server' });
    const run = await hr.call('POST', '/api/payroll-runs', { periodStart: '2027-11-01', periodEnd: '2027-11-30' });
    expect(run.status, JSON.stringify(run.json)).toBe(201);
    expect((await hr.call('POST', '/api/payroll-runs', { periodStart: '2027-11-15', periodEnd: '2027-12-14' })).json.error.code).toBe('PAYROLL_PERIOD_OVERLAP');
    const d = (await hr.call('GET', `/api/payroll-runs/${run.json.id}`)).json;
    const line = (code: string) => d.lines.find((l: { employeeCode: string }) => l.employeeCode === code);
    expect(line('E-003')).toMatchObject({ grossPay: '40.000', netPay: '40.000', eventLaborAllocated: '40.000' });
    // 500 + 50 − 37.500 = 512.500; advance 100 recovered → net 412.500
    expect(line('E-004')).toMatchObject({ grossPay: '500.000', allowances: '50.000', deductions: '37.500', advancesRecovered: '100.000', netPay: '412.500' });
    expect((await hr.call('POST', `/api/payroll-runs/${run.json.id}/post`)).status).toBe(403); // HR lacks payroll.post
    expect((await gm.call('POST', `/api/payroll-runs/${run.json.id}/post`)).status).toBe(200);
    const [je] = await h.db.select().from(journalEntries).where(eq(journalEntries.idempotencyKey, `payroll:${run.json.id}`));
    const jl = await h.db.select().from(journalEntryLines).where(eq(journalEntryLines.journalEntryId, je!.id));
    const sum = (k: 'debit' | 'credit') => jl.reduce((a, l) => a + Number(l[k]), 0);
    expect(sum('debit')).toBeCloseTo(sum('credit'), 3);
    expect(jl.filter((l) => l.orderId).map((l) => [l.orderId, l.debit]).sort()).toEqual([[ev1.id, '20.000'], [ev2.id, '20.000']].sort());
    expect(await balance('employee_advances')).toBe('0.000');
    const k = key();
    expect((await gm.call('POST', `/api/payroll-runs/${run.json.id}/pay`, { idempotencyKey: k, paymentMethodId: cash })).json.total).toBe('1052.500'); // 40 + 412.500 + E-001's 600
    expect((await gm.call('POST', `/api/payroll-runs/${run.json.id}/pay`, { idempotencyKey: k, paymentMethodId: cash })).json.replay).toBe(true);
    expect((await gm.call('POST', `/api/payroll-runs/${run.json.id}/pay`, { idempotencyKey: key(), paymentMethodId: cash })).status).toBe(409);
    expect(await balance('payroll_liabilities')).toBe('37.500'); // deductions remain owed
  });
});

describe('assets & depreciation', () => {
  it('straight-line math never exceeds the depreciable base', () => {
    expect(monthlyDepreciation(1200_000n, 0n, 12, 0n)).toBe(100_000n);
    expect(monthlyDepreciation(1000_000n, 100_000n, 36, 0n)).toBe(25_000n);
    expect(monthlyDepreciation(1000_000n, 100_000n, 36, 890_000n)).toBe(10_000n);
    expect(monthlyDepreciation(1000_000n, 100_000n, 36, 900_000n)).toBe(0n);
  });

  it('acquisition and monthly depreciation post balanced entries; one run per month; disposal needs a second person', async () => {
    const cat = (await gm.call('POST', '/api/asset-categories', { code: 'carts', nameAr: 'عربات', nameEn: 'Carts', defaultUsefulLifeMonths: 60 })).json.item.id;
    const a = await gm.call('POST', '/api/assets', { assetCode: 'FA-001', categoryId: cat, name: 'Chocolate cart', purchaseDate: '2026-01-15', acquisitionCost: '1200.000', residualValue: '0', usefulLifeMonths: 12 });
    expect(a.status, JSON.stringify(a.json)).toBe(201);
    expect(await balance('fixed_assets')).toBe('1200.000');
    const ym = businessDate(new Date()).slice(0, 7);
    const run = await acct.call('POST', '/api/depreciation-runs', { periodMonth: ym });
    expect(run.status, JSON.stringify(run.json)).toBe(201);
    expect(run.json.total).toBe('100.000');
    expect((await acct.call('POST', '/api/depreciation-runs', { periodMonth: ym })).json.error.code).toBe('DEPRECIATION_EXISTS');
    expect(await balance('accumulated_depreciation')).toBe('-100.000');
    expect((await gm.call('GET', `/api/assets/${a.json.item.id}`)).json.asset.bookValue).toBe('1100.000');
    const disp = await gm.call('POST', `/api/assets/${a.json.item.id}/dispose`, { disposedOn: businessDate(new Date()), proceeds: '1000.000', reason: 'sold to a partner' });
    expect(disp.status).toBe(202);
    expect((await gm.call('POST', `/api/approvals/${disp.json.approval.id}/decide`, { decision: 'approve' })).json.error.code).toBe('SELF_APPROVAL_FORBIDDEN');
    expect((await owner.call('POST', `/api/approvals/${disp.json.approval.id}/decide`, { decision: 'approve' })).status).toBe(200);
    expect(await balance('fixed_assets')).toBe('0.000');
    expect(await balance('asset_disposal_loss')).toBe('100.000');
    const tb = (await acct.call('GET', '/api/reports/trial-balance')).json;
    expect(tb.balanced).toBe(true);
  });
});

describe('tasks', () => {
  it('own vs all; assignee may move status only; workflow templates create deduplicated tasks; mandatory tasks block closure', async () => {
    const t = await ops.call('POST', '/api/tasks', { title: 'Call venue', assignedUserId: crew.user.id, checklist: ['confirm parking'] });
    expect(t.status).toBe(201);
    expect((await crew.call('GET', '/api/tasks')).json.items.map((x: { id: string }) => x.id)).toContain(t.json.task.id);
    expect((await crew.call('GET', '/api/tasks?scope=all')).status).toBe(403);
    expect((await crew.call('PATCH', `/api/tasks/${t.json.task.id}`, { status: 'completed' })).json.task.status).toBe('completed');
    expect((await crew.call('PATCH', `/api/tasks/${t.json.task.id}`, { assignedUserId: ops.user.id })).status).toBe(403);
    expect((await crew.call('POST', '/api/tasks', { title: 'x', isMandatory: true })).status).toBe(403);

    const roleId = h.roleIds.event_employee;
    expect((await ops.call('POST', '/api/workflow-task-templates', { triggerStatus: 'quotation_prepared', titleAr: 'تجهيز', titleEn: 'Prepare quote follow-up', assigneeRoleId: roleId, isMandatory: true })).status).toBe(201);
    const o = await order('2027-12-01');
    // fire the hook twice (draft → quotation_prepared is gated, so drive the hook directly through the workflow registry)
    const [row] = await h.db.select().from(orders).where(eq(orders.id, o.id));
    const { transitionHooksFor } = await import('../src/lib/order-workflow');
    for (let i = 0; i < 2; i++) await h.db.transaction(async (tx) => { for (const hook of transitionHooksFor('quotation_prepared')) await hook(tx, row!, null); });
    const wf = (await ops.call('GET', `/api/tasks?scope=all&orderId=${o.id}`)).json.items;
    expect(wf).toHaveLength(1);
    expect(wf[0]).toMatchObject({ isMandatory: true, kind: 'event' });
    const check = PREREQUISITE_CHECKS.mandatory_tasks_complete!;
    expect(await check(h.db as never, row! as never)).toBe(false);
    await ops.call('PATCH', `/api/tasks/${wf[0].id}`, { status: 'completed' });
    expect(await check(h.db as never, row! as never)).toBe(true);
    const leftovers = await h.db.execute(sql`select count(*)::int as n from tasks where order_id = ${o.id}`);
    expect((leftovers.rows[0] as { n: number }).n).toBe(1);
  });
});
