import {
  assetCategories,
  assetTransfers,
  depreciationEntries,
  depreciationRuns,
  employees,
  fixedAssets,
  maintenanceRecords,
  maintenanceSchedules,
  orders,
  resourceReservations,
  taskChecklistItems,
  taskComments,
  tasks,
  transportProviders,
  transportationAssignments,
  roles,
  users,
  vehicles,
  workflowTaskTemplates,
} from '@dj/db';
import {
  assetCategorySchema,
  assetDisposalSchema,
  assetSchema,
  assetTransferSchema,
  businessDate,
  depreciationRunSchema,
  divRoundHalfUp,
  hasPermission,
  maintenanceRecordSchema,
  maintenanceScheduleSchema,
  OPERATIONAL_STATUSES,
  parseMoney,
  providerSchema,
  reasonSchema,
  taskCommentSchema,
  taskSchema,
  taskUpdateSchema,
  toDecimalString,
  transportAssignmentSchema,
  transportUpdateSchema,
  vehicleSchema,
  vehicleStatusSchema,
  workflowTemplateSchema,
  type OperationalStatus,
} from '@dj/shared';
import { and, asc, desc, eq, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import type { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { createApproval, registerApprovalExecutor } from '../lib/approvals';
import { audit } from '../lib/audit';
import { ApiError, forbidden, notFound, parseJson, parseValue, uuidParam } from '../lib/errors';
import { registerTransitionHook } from '../lib/order-workflow';
import { postJournal, syncTransportCostJournal } from '../lib/posting';
import { perm, route } from '../lib/registry';
import type { Tx } from '../lib/stock';
import { orderWindow, reserveEmployee } from './hr';

const s = toDecimalString;
const m = parseMoney;
const lastDay = (ym: string) => { const [y, mo] = ym.split('-').map(Number) as [number, number]; return `${ym}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, '0')}`; };
const monthsBetween = (from: string, to: string) => { const [a, b] = [from.split('-').map(Number), to.split('-').map(Number)] as [number[], number[]]; return (b[0]! - a[0]!) * 12 + (b[1]! - a[1]!); };

/** Straight-line monthly charge, never exceeding what remains depreciable (spec §22). */
export function monthlyDepreciation(cost: bigint, residual: bigint, lifeMonths: number, accumulated: bigint) {
  const base = cost - residual;
  if (base <= 0n || accumulated >= base) return 0n;
  const charge = divRoundHalfUp(base, BigInt(lifeMonths));
  return charge > base - accumulated ? base - accumulated : charge;
}

// ───────────── Workflow-generated tasks (dedupe per template × order) ─────────────
async function generateWorkflowTasks(tx: Tx, order: typeof orders.$inferSelect, status: OperationalStatus) {
  const tpls = await tx.select().from(workflowTaskTemplates).where(and(eq(workflowTaskTemplates.triggerStatus, status), eq(workflowTaskTemplates.isActive, true)));
  for (const t of tpls) {
    const [assignee] = t.assigneeRoleId ? await tx.select({ id: users.id }).from(users).where(and(eq(users.roleId, t.assigneeRoleId), eq(users.isActive, true))).orderBy(asc(users.createdAt)).limit(1) : [];
    await tx.insert(tasks).values({ title: `${t.titleEn} · ${order.reference}`, description: t.descriptionEn ?? t.titleAr, kind: 'event', orderId: order.id, relatedType: 'order', relatedId: order.id, assignedUserId: assignee?.id ?? null, isMandatory: t.isMandatory, dueAt: new Date(Date.now() + t.dueOffsetMinutes * 60_000), workflowTemplateId: t.id, dedupeKey: `wf:${t.id}:${order.id}` }).onConflictDoNothing();
  }
}
for (const st of OPERATIONAL_STATUSES) registerTransitionHook(st, (tx, o) => generateWorkflowTasks(tx, o, st));

// Asset disposal executes only on approval by a different holder of assets.dispose.
registerApprovalExecutor('asset_disposal', async (c, tx, approval) => {
  const p = approval.payload as { assetId: string; disposedOn: string; proceeds: string; reason: string; paymentAccountKey?: string };
  const [a] = await tx.select().from(fixedAssets).where(eq(fixedAssets.id, p.assetId)).for('update');
  if (!a) throw notFound();
  if (a.status === 'disposed') throw new ApiError(409, 'ASSET_NOT_ACTIVE');
  const cost = m(a.acquisitionCost);
  const accum = m(a.accumulatedDepreciation);
  const proceeds = m(p.proceeds);
  const book = cost - accum;
  const gain = proceeds - book;
  await postJournal(tx, {
    entryDate: p.disposedOn,
    description: `Disposal of ${a.assetCode}: ${p.reason}`,
    sourceType: 'asset_disposal',
    sourceId: a.id,
    idempotencyKey: `asset_disposal:${a.id}`,
    postedBy: c.get('auth').user.id,
    lines: [
      { account: { key: 'accumulated_depreciation' }, debit: accum },
      { account: { key: 'cash' }, debit: proceeds },
      { account: { key: 'asset_disposal_loss' }, debit: gain < 0n ? -gain : 0n },
      { account: { key: 'asset_disposal_gain' }, credit: gain > 0n ? gain : 0n },
      { account: { key: 'fixed_assets' }, credit: cost },
    ].map((l) => ({ ...l })),
  });
  await tx.update(fixedAssets).set({ status: 'disposed', disposedOn: p.disposedOn, disposalProceeds: p.proceeds, updatedAt: new Date() }).where(eq(fixedAssets.id, a.id));
  await audit(c, { action: 'asset.disposed', entityType: 'fixed_asset', entityId: a.id, summary: p.reason, metadata: { proceeds: p.proceeds, bookValue: s(book) } }, tx);
});

export function registerOperationsRoutes(app: Hono<AppEnv>) {
  // ───────────── Transport ─────────────
  route(app, 'GET', '/api/transport', perm('transportation.view'), async (c) => {
    const db = c.get('db');
    return c.json({ vehicles: await db.select().from(vehicles).where(isNull(vehicles.deletedAt)).orderBy(asc(vehicles.code)), providers: await db.select().from(transportProviders).where(isNull(transportProviders.deletedAt)).orderBy(asc(transportProviders.name)) });
  });
  route(app, 'POST', '/api/transport-providers', perm('transportation.vehicles.manage'), async (c) => {
    const input = await parseJson(c, providerSchema);
    const [row] = await c.get('db').insert(transportProviders).values(input).returning();
    await audit(c, { action: 'transport.provider_created', entityType: 'transport_provider', entityId: row!.id });
    return c.json({ item: row }, 201);
  });
  route(app, 'POST', '/api/vehicles', perm('transportation.vehicles.manage'), async (c) => {
    const input = await parseJson(c, vehicleSchema);
    const [row] = await c.get('db').insert(vehicles).values({ ...input, providerId: input.providerId ?? null }).returning();
    await audit(c, { action: 'transport.vehicle_created', entityType: 'vehicle', entityId: row!.id, metadata: { code: input.code } });
    return c.json({ item: row }, 201);
  });
  route(app, 'POST', '/api/vehicles/:id/status', perm('transportation.vehicles.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, vehicleStatusSchema);
    const [row] = await c.get('db').update(vehicles).set({ status: input.status, updatedAt: new Date() }).where(eq(vehicles.id, id)).returning();
    if (!row) throw notFound();
    await audit(c, { action: 'transport.vehicle_status', entityType: 'vehicle', entityId: id, summary: input.reason, metadata: { status: input.status } });
    return c.json({ item: row });
  });
  route(app, 'GET', '/api/orders/:id/transport', perm('transportation.view'), async (c) => {
    const orderId = uuidParam(c, 'id');
    const rows = await c.get('db').select({ t: transportationAssignments, vehicle: vehicles.code, provider: transportProviders.name, driver: employees.fullName }).from(transportationAssignments).leftJoin(vehicles, eq(vehicles.id, transportationAssignments.vehicleId)).leftJoin(transportProviders, eq(transportProviders.id, transportationAssignments.providerId)).leftJoin(employees, eq(employees.id, transportationAssignments.driverEmployeeId)).where(eq(transportationAssignments.orderId, orderId)).orderBy(asc(transportationAssignments.createdAt));
    return c.json({ items: rows.map((r) => ({ ...r.t, vehicleCode: r.vehicle, providerName: r.provider, driverName: r.driver })) });
  });
  route(app, 'POST', '/api/orders/:id/transport', perm('transportation.manage'), async (c) => {
    const orderId = uuidParam(c, 'id');
    const input = await parseJson(c, transportAssignmentSchema);
    const actorId = c.get('auth').user.id;
    const row = await c.get('db').transaction(async (tx) => {
      const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
      if (!o) throw notFound();
      if (['cancelled', 'operationally_closed'].includes(o.operationalStatus)) throw new ApiError(409, 'STAGE_NOT_ALLOWED', { status: o.operationalStatus });
      const w = await orderWindow(tx, orderId);
      const startsAt = input.plannedDepartureAt ? new Date(input.plannedDepartureAt) : w.startsAt;
      const endsAt = input.plannedReturnAt ? new Date(input.plannedReturnAt) : w.endsAt;
      let reservationId: string | null = null;
      if (input.vehicleId) {
        const [v] = await tx.select().from(vehicles).where(eq(vehicles.id, input.vehicleId));
        if (!v || v.deletedAt || v.status === 'retired' || v.status === 'under_maintenance') throw new ApiError(409, 'CART_UNIT_UNAVAILABLE', { vehicle: v?.code, status: v?.status });
        // Exclusion constraint → RESOURCE_CONFLICT when the vehicle is already booked in this window.
        const [r] = await tx.insert(resourceReservations).values({ resourceType: 'vehicle', resourceId: v.id, orderId, purpose: 'event', status: 'confirmed', startsAt, endsAt, createdBy: actorId }).returning();
        reservationId = r!.id;
      }
      if (input.driverEmployeeId) await reserveEmployee(tx, input.driverEmployeeId, orderId, actorId);
      const [t] = await tx.insert(transportationAssignments).values({ orderId, vehicleId: input.vehicleId ?? null, providerId: input.providerId ?? null, driverEmployeeId: input.driverEmployeeId ?? null, reservationId, plannedDepartureAt: startsAt, plannedReturnAt: endsAt, notes: input.notes ?? null }).returning();
      await audit(c, { action: 'transport.assigned', entityType: 'order', entityId: orderId, metadata: { vehicleId: input.vehicleId ?? null, driver: input.driverEmployeeId ?? null } }, tx);
      return t!;
    });
    return c.json({ item: row }, 201);
  });
  route(app, 'PATCH', '/api/transport-assignments/:id', perm('transportation.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, transportUpdateSchema);
    const row = await c.get('db').transaction(async (tx) => {
      const [locked] = await tx.select({ id: transportationAssignments.id }).from(transportationAssignments).where(eq(transportationAssignments.id, id)).for('update');
      if (!locked) throw notFound();
      const [u] = await tx.update(transportationAssignments).set({ ...input, actualDepartureAt: input.actualDepartureAt ? new Date(input.actualDepartureAt) : input.actualDepartureAt === null ? null : undefined, actualReturnAt: input.actualReturnAt ? new Date(input.actualReturnAt) : input.actualReturnAt === null ? null : undefined, updatedAt: new Date() }).where(eq(transportationAssignments.id, id)).returning();
      if (!u) throw notFound();
      // DJ-AUDIT-0007: recorded transport costs reach the ledger in the same transaction.
      const journal = await syncTransportCostJournal(tx, id, c.get('auth').user.id);
      await audit(c, { action: 'transport.updated', entityType: 'order', entityId: u.orderId, metadata: { fields: Object.keys(input), journal: journal?.entryNumber ?? null } }, tx);
      return u;
    });
    return c.json({ item: row });
  });
  route(app, 'POST', '/api/transport-assignments/:id/cancel', perm('transportation.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const { reason } = await parseJson(c, reasonSchema);
    await c.get('db').transaction(async (tx) => {
      const [t] = await tx.select().from(transportationAssignments).where(eq(transportationAssignments.id, id)).for('update');
      if (!t) throw notFound();
      // DJ-AUDIT-0007: a cancelled assignment carries no cost; its posted cost is reversed by a new entry.
      // The previous amounts stay in the audit record below and in the posted journal history.
      await tx.update(transportationAssignments).set({ fuelCost: '0', deliveryCost: '0', otherCost: '0', updatedAt: new Date() }).where(eq(transportationAssignments.id, id));
      await syncTransportCostJournal(tx, id, c.get('auth').user.id);
      if (t.reservationId) await tx.update(resourceReservations).set({ status: 'cancelled', releasedAt: new Date(), releasedBy: c.get('auth').user.id, releaseReason: reason, updatedAt: new Date() }).where(and(eq(resourceReservations.id, t.reservationId), inArray(resourceReservations.status, ['hold', 'confirmed'])));
      await audit(c, { action: 'transport.cancelled', entityType: 'order', entityId: t.orderId, summary: reason, before: { fuelCost: t.fuelCost, deliveryCost: t.deliveryCost, otherCost: t.otherCost } }, tx);
    });
    return c.json({ ok: true });
  });

  // ───────────── Fixed assets ─────────────
  route(app, 'GET', '/api/asset-categories', perm('assets.view'), async (c) => c.json({ items: await c.get('db').select().from(assetCategories).orderBy(asc(assetCategories.code)) }));
  route(app, 'POST', '/api/asset-categories', perm('assets.manage'), async (c) => {
    const input = await parseJson(c, assetCategorySchema);
    const [row] = await c.get('db').insert(assetCategories).values(input).returning();
    await audit(c, { action: 'asset.category_created', entityType: 'asset_category', entityId: row!.id, metadata: { code: input.code } });
    return c.json({ item: row }, 201);
  });
  route(app, 'GET', '/api/assets', perm('assets.view'), async (c) => {
    const rows = await c.get('db').select({ a: fixedAssets, catAr: assetCategories.nameAr, catEn: assetCategories.nameEn, custodian: employees.fullName }).from(fixedAssets).innerJoin(assetCategories, eq(assetCategories.id, fixedAssets.categoryId)).leftJoin(employees, eq(employees.id, fixedAssets.custodianEmployeeId)).where(isNull(fixedAssets.deletedAt)).orderBy(asc(fixedAssets.assetCode));
    const due = await c.get('db').select().from(maintenanceSchedules).where(and(eq(maintenanceSchedules.isActive, true), lte(maintenanceSchedules.nextDueOn, businessDate(new Date(Date.now() + 7 * 86_400_000)))));
    return c.json({ items: rows.map((r) => ({ ...r.a, categoryAr: r.catAr, categoryEn: r.catEn, custodianName: r.custodian, bookValue: s(m(r.a.acquisitionCost) - m(r.a.accumulatedDepreciation)), maintenanceDue: due.filter((d) => d.assetId === r.a.id).map((d) => ({ title: d.title, nextDueOn: d.nextDueOn })) })) });
  });
  route(app, 'GET', '/api/assets/:id', perm('assets.view'), async (c) => {
    const id = uuidParam(c, 'id');
    const db = c.get('db');
    const [a] = await db.select().from(fixedAssets).where(eq(fixedAssets.id, id));
    if (!a) throw notFound();
    return c.json({
      asset: { ...a, bookValue: s(m(a.acquisitionCost) - m(a.accumulatedDepreciation)) },
      maintenance: await db.select().from(maintenanceRecords).where(eq(maintenanceRecords.assetId, id)).orderBy(desc(maintenanceRecords.reportedAt)),
      schedules: await db.select().from(maintenanceSchedules).where(eq(maintenanceSchedules.assetId, id)),
      transfers: await db.select().from(assetTransfers).where(eq(assetTransfers.assetId, id)).orderBy(desc(assetTransfers.transferredAt)),
      depreciation: await db.select({ e: depreciationEntries, month: depreciationRuns.periodMonth }).from(depreciationEntries).innerJoin(depreciationRuns, eq(depreciationRuns.id, depreciationEntries.runId)).where(eq(depreciationEntries.assetId, id)).orderBy(desc(depreciationRuns.periodMonth)),
    });
  });
  route(app, 'POST', '/api/assets', perm('assets.manage'), async (c) => {
    const input = await parseJson(c, assetSchema);
    const row = await c.get('db').transaction(async (tx) => {
      const [cat] = await tx.select().from(assetCategories).where(eq(assetCategories.id, input.categoryId));
      if (!cat) throw notFound();
      const { funding, ...rest } = input;
      const [a] = await tx.insert(fixedAssets).values({ ...rest, usefulLifeMonths: input.usefulLifeMonths ?? cat.defaultUsefulLifeMonths, cartUnitId: input.cartUnitId ?? null, vehicleId: input.vehicleId ?? null, custodianEmployeeId: input.custodianEmployeeId ?? null }).returning();
      await postJournal(tx, { entryDate: input.purchaseDate > businessDate(new Date()) ? businessDate(new Date()) : input.purchaseDate, description: `Asset ${input.assetCode} ${input.name}`, sourceType: 'fixed_asset', sourceId: a!.id, idempotencyKey: `fixed_asset:${a!.id}`, postedBy: c.get('auth').user.id, lines: [{ account: { key: 'fixed_assets' }, debit: m(input.acquisitionCost) }, { account: { key: funding }, credit: m(input.acquisitionCost) }] });
      await audit(c, { action: 'asset.created', entityType: 'fixed_asset', entityId: a!.id, metadata: { code: input.assetCode, cost: input.acquisitionCost, funding } }, tx);
      return a!;
    });
    return c.json({ item: row }, 201);
  });
  route(app, 'POST', '/api/assets/:id/transfer', perm('assets.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, assetTransferSchema);
    const row = await c.get('db').transaction(async (tx) => {
      const [a] = await tx.select().from(fixedAssets).where(eq(fixedAssets.id, id)).for('update');
      if (!a || a.status === 'disposed') throw new ApiError(409, 'ASSET_NOT_ACTIVE');
      const [t] = await tx.insert(assetTransfers).values({ assetId: id, fromLocation: a.location, toLocation: input.toLocation ?? a.location, fromCustodianId: a.custodianEmployeeId, toCustodianId: input.toCustodianId === undefined ? a.custodianEmployeeId : input.toCustodianId, transferredBy: c.get('auth').user.id, notes: input.notes ?? null }).returning();
      await tx.update(fixedAssets).set({ location: t!.toLocation, custodianEmployeeId: t!.toCustodianId, updatedAt: new Date() }).where(eq(fixedAssets.id, id));
      await audit(c, { action: 'asset.transferred', entityType: 'fixed_asset', entityId: id, metadata: { to: t!.toLocation, custodian: t!.toCustodianId } }, tx);
      return t!;
    });
    return c.json({ item: row }, 201);
  });
  route(app, 'POST', '/api/assets/:id/dispose', perm('assets.dispose'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, assetDisposalSchema);
    const approval = await c.get('db').transaction(async (tx) => {
      const [a] = await tx.select().from(fixedAssets).where(eq(fixedAssets.id, id));
      if (!a || a.status === 'disposed') throw new ApiError(409, 'ASSET_NOT_ACTIVE');
      return createApproval(c, tx, { requestType: 'asset_disposal', entityType: 'fixed_asset', entityId: id, requiredPermission: 'assets.dispose', reason: input.reason, payload: { assetId: id, assetCode: a.assetCode, ...input } });
    });
    return c.json({ approval }, 202);
  });
  route(app, 'POST', '/api/assets/:id/maintenance', perm('assets.maintenance.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, maintenanceRecordSchema);
    const row = await c.get('db').transaction(async (tx) => {
      const [a] = await tx.select().from(fixedAssets).where(eq(fixedAssets.id, id)).for('update');
      if (!a || a.status === 'disposed') throw new ApiError(409, 'ASSET_NOT_ACTIVE');
      const [r] = await tx.insert(maintenanceRecords).values({ assetId: id, kind: input.kind, description: input.description, relatedOrderId: input.relatedOrderId ?? null, vendor: input.vendor ?? null, cost: input.cost, reportedBy: c.get('auth').user.id, completedAt: input.completed ? new Date() : null }).returning();
      await tx.update(fixedAssets).set({ status: input.completed ? 'active' : 'under_maintenance', updatedAt: new Date() }).where(eq(fixedAssets.id, id));
      await audit(c, { action: 'asset.maintenance_recorded', entityType: 'fixed_asset', entityId: id, metadata: { kind: input.kind, cost: input.cost } }, tx);
      return r!;
    });
    return c.json({ item: row }, 201);
  });
  route(app, 'POST', '/api/maintenance-records/:id/complete', perm('assets.maintenance.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const row = await c.get('db').transaction(async (tx) => {
      const [r] = await tx.update(maintenanceRecords).set({ completedAt: new Date() }).where(and(eq(maintenanceRecords.id, id), isNull(maintenanceRecords.completedAt))).returning();
      if (!r) throw notFound();
      const open = await tx.select({ id: maintenanceRecords.id }).from(maintenanceRecords).where(and(eq(maintenanceRecords.assetId, r.assetId), isNull(maintenanceRecords.completedAt)));
      if (!open.length) await tx.update(fixedAssets).set({ status: 'active', updatedAt: new Date() }).where(and(eq(fixedAssets.id, r.assetId), ne(fixedAssets.status, 'disposed')));
      await audit(c, { action: 'asset.maintenance_completed', entityType: 'fixed_asset', entityId: r.assetId }, tx);
      return r;
    });
    return c.json({ item: row });
  });
  route(app, 'POST', '/api/assets/:id/maintenance-schedules', perm('assets.maintenance.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, maintenanceScheduleSchema);
    const [row] = await c.get('db').insert(maintenanceSchedules).values({ ...input, assetId: id }).returning();
    await audit(c, { action: 'asset.maintenance_scheduled', entityType: 'fixed_asset', entityId: id, metadata: { title: input.title } });
    return c.json({ item: row }, 201);
  });

  /** Monthly straight-line depreciation for every active asset; once per month; posts one balanced entry. */
  route(app, 'POST', '/api/depreciation-runs', perm('assets.depreciation.run'), async (c) => {
    const { periodMonth } = await parseJson(c, depreciationRunSchema);
    const out = await c.get('db').transaction(async (tx) => {
      const month = `${periodMonth}-01`;
      const [exists] = await tx.select().from(depreciationRuns).where(and(eq(depreciationRuns.periodMonth, month), ne(depreciationRuns.status, 'cancelled')));
      if (exists) throw new ApiError(409, 'DEPRECIATION_EXISTS');
      const end = lastDay(periodMonth);
      const [run] = await tx.insert(depreciationRuns).values({ periodMonth: month, status: 'posted', postedAt: new Date(), postedBy: c.get('auth').user.id }).returning();
      const assets = await tx.select().from(fixedAssets).where(and(isNull(fixedAssets.deletedAt), ne(fixedAssets.status, 'disposed'), lte(fixedAssets.purchaseDate, end)));
      const lines: Parameters<typeof postJournal>[1]['lines'] = [];
      let total = 0n;
      for (const a of assets) {
        // Depreciation starts the month after purchase (configurable later with the accountant).
        if (monthsBetween(a.purchaseDate, end) < 1) continue;
        const amt = monthlyDepreciation(m(a.acquisitionCost), m(a.residualValue), a.usefulLifeMonths, m(a.accumulatedDepreciation));
        if (amt === 0n) continue;
        await tx.insert(depreciationEntries).values({ runId: run!.id, assetId: a.id, amount: s(amt) });
        await tx.update(fixedAssets).set({ accumulatedDepreciation: s(m(a.accumulatedDepreciation) + amt), updatedAt: new Date() }).where(eq(fixedAssets.id, a.id));
        lines.push({ account: { key: 'depreciation_expense' }, debit: amt, description: a.assetCode });
        total += amt;
      }
      if (total > 0n) {
        lines.push({ account: { key: 'accumulated_depreciation' }, credit: total });
        await postJournal(tx, { entryDate: end, description: `Depreciation ${periodMonth}`, sourceType: 'depreciation_run', sourceId: run!.id, idempotencyKey: `depreciation:${periodMonth}`, postedBy: c.get('auth').user.id, lines });
      }
      await audit(c, { action: 'asset.depreciation_run', entityType: 'depreciation_run', entityId: run!.id, metadata: { periodMonth, total: s(total), assets: lines.length - (total > 0n ? 1 : 0) } }, tx);
      return { runId: run!.id, total: s(total) };
    });
    return c.json(out, 201);
  });

  // ───────────── Tasks ─────────────
  /** Names only — lets task managers pick an assignee / role without user-administration keys. */
  route(app, 'GET', '/api/tasks/assignees', perm('tasks.manage'), async (c) => {
    const db = c.get('db');
    return c.json({ users: await db.select({ id: users.id, fullName: users.fullName }).from(users).where(eq(users.isActive, true)).orderBy(asc(users.fullName)), roles: await db.select({ id: roles.id, key: roles.key, nameAr: roles.nameAr, nameEn: roles.nameEn }).from(roles).orderBy(asc(roles.sortOrder)) });
  });
  route(app, 'GET', '/api/tasks', perm('tasks.view_own'), async (c) => {
    const q = parseValue(z.object({ scope: z.enum(['mine', 'all']).default('mine'), status: z.string().max(20).optional(), orderId: z.uuid().optional() }), c.req.query());
    const all = q.scope === 'all';
    if (all && !hasPermission(c.get('auth').actor, 'tasks.view_all')) throw forbidden('FORBIDDEN', { permission: 'tasks.view_all' });
    const me = c.get('auth').user.id;
    const rows = await c.get('db').select({ t: tasks, assignee: users.fullName, ref: orders.reference }).from(tasks).leftJoin(users, eq(users.id, tasks.assignedUserId)).leftJoin(orders, eq(orders.id, tasks.orderId)).where(and(all ? undefined : or(eq(tasks.assignedUserId, me), eq(tasks.createdBy, me)), q.status ? eq(tasks.status, q.status as never) : undefined, q.orderId ? eq(tasks.orderId, q.orderId) : undefined)).orderBy(sql`${tasks.dueAt} ASC NULLS LAST`, desc(tasks.createdAt)).limit(300);
    return c.json({ items: rows.map((r) => ({ ...r.t, assigneeName: r.assignee, orderReference: r.ref })) });
  });
  route(app, 'GET', '/api/tasks/:id', perm('tasks.view_own'), async (c) => {
    const id = uuidParam(c, 'id');
    const db = c.get('db');
    const [t] = await db.select().from(tasks).where(eq(tasks.id, id));
    if (!t) throw notFound();
    const me = c.get('auth').user.id;
    if (t.assignedUserId !== me && t.createdBy !== me && !hasPermission(c.get('auth').actor, 'tasks.view_all')) throw forbidden('FORBIDDEN', { permission: 'tasks.view_all' });
    return c.json({ task: t, checklist: await db.select().from(taskChecklistItems).where(eq(taskChecklistItems.taskId, id)).orderBy(asc(taskChecklistItems.sortOrder)), comments: await db.select({ cm: taskComments, name: users.fullName }).from(taskComments).leftJoin(users, eq(users.id, taskComments.userId)).where(eq(taskComments.taskId, id)).orderBy(asc(taskComments.createdAt)) });
  });
  route(app, 'POST', '/api/tasks', perm('tasks.create'), async (c) => {
    const input = await parseJson(c, taskSchema);
    // Assigning to someone else is a manager action.
    if (input.assignedUserId && input.assignedUserId !== c.get('auth').user.id && !hasPermission(c.get('auth').actor, 'tasks.manage')) throw forbidden('FORBIDDEN', { permission: 'tasks.manage' });
    if (input.isMandatory && !hasPermission(c.get('auth').actor, 'tasks.manage')) throw forbidden('FORBIDDEN', { permission: 'tasks.manage' });
    const row = await c.get('db').transaction(async (tx) => {
      const { checklist, ...rest } = input;
      const [t] = await tx.insert(tasks).values({ ...rest, assignedUserId: input.assignedUserId ?? c.get('auth').user.id, orderId: input.orderId ?? null, relatedType: input.orderId ? 'order' : null, relatedId: input.orderId ?? null, dueAt: input.dueAt ? new Date(input.dueAt) : null, createdBy: c.get('auth').user.id }).returning();
      if (checklist.length) await tx.insert(taskChecklistItems).values(checklist.map((label, i) => ({ taskId: t!.id, label, sortOrder: i })));
      await audit(c, { action: 'task.created', entityType: 'task', entityId: t!.id, metadata: { orderId: input.orderId ?? null, mandatory: input.isMandatory } }, tx);
      return t!;
    });
    return c.json({ task: row }, 201);
  });
  route(app, 'PATCH', '/api/tasks/:id', perm('tasks.view_own'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, taskUpdateSchema);
    const row = await c.get('db').transaction(async (tx) => {
      const [t] = await tx.select().from(tasks).where(eq(tasks.id, id)).for('update');
      if (!t) throw notFound();
      const me = c.get('auth').user.id;
      const manager = hasPermission(c.get('auth').actor, 'tasks.manage');
      // Assignees may move their own task's status; everything else (reassign, cancel mandatory) is a manager action.
      const onlyStatus = Object.keys(input).every((k) => k === 'status');
      if (!manager && !(t.assignedUserId === me && onlyStatus)) throw forbidden('FORBIDDEN', { permission: 'tasks.manage' });
      if (t.isMandatory && input.status === 'cancelled' && !manager) throw forbidden('FORBIDDEN', { permission: 'tasks.manage' });
      const [u] = await tx.update(tasks).set({ ...input, dueAt: input.dueAt ? new Date(input.dueAt) : input.dueAt === null ? null : undefined, completedAt: input.status === 'completed' ? new Date() : input.status ? null : undefined, updatedAt: new Date() }).where(eq(tasks.id, id)).returning();
      await audit(c, { action: 'task.updated', entityType: 'task', entityId: id, metadata: { fields: Object.keys(input), status: input.status } }, tx);
      return u!;
    });
    return c.json({ task: row });
  });
  route(app, 'POST', '/api/task-checklist-items/:id/toggle', perm('tasks.view_own'), async (c) => {
    const id = uuidParam(c, 'id');
    const row = await c.get('db').transaction(async (tx) => {
      const [i] = await tx.select({ i: taskChecklistItems, t: tasks }).from(taskChecklistItems).innerJoin(tasks, eq(tasks.id, taskChecklistItems.taskId)).where(eq(taskChecklistItems.id, id)).for('update');
      if (!i) throw notFound();
      if (i.t.assignedUserId !== c.get('auth').user.id && !hasPermission(c.get('auth').actor, 'tasks.manage')) throw forbidden('FORBIDDEN', { permission: 'tasks.manage' });
      const [u] = await tx.update(taskChecklistItems).set({ isDone: !i.i.isDone, doneBy: i.i.isDone ? null : c.get('auth').user.id, doneAt: i.i.isDone ? null : new Date() }).where(eq(taskChecklistItems.id, id)).returning();
      return u!;
    });
    return c.json({ item: row });
  });
  route(app, 'POST', '/api/tasks/:id/comments', perm('tasks.view_own'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, taskCommentSchema);
    const [t] = await c.get('db').select().from(tasks).where(eq(tasks.id, id));
    if (!t) throw notFound();
    const me = c.get('auth').user.id;
    if (t.assignedUserId !== me && t.createdBy !== me && !hasPermission(c.get('auth').actor, 'tasks.view_all')) throw forbidden('FORBIDDEN', { permission: 'tasks.view_all' });
    const [row] = await c.get('db').insert(taskComments).values({ taskId: id, userId: me, body: input.body }).returning();
    return c.json({ item: row }, 201);
  });
  route(app, 'GET', '/api/workflow-task-templates', perm('tasks.templates.manage'), async (c) => c.json({ items: await c.get('db').select().from(workflowTaskTemplates).orderBy(asc(workflowTaskTemplates.triggerStatus)) }));
  route(app, 'POST', '/api/workflow-task-templates', perm('tasks.templates.manage'), async (c) => {
    const input = await parseJson(c, workflowTemplateSchema);
    if (!(OPERATIONAL_STATUSES as readonly string[]).includes(input.triggerStatus)) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'triggerStatus', code: 'invalid' }]);
    const [row] = await c.get('db').insert(workflowTaskTemplates).values({ ...input, assigneeRoleId: input.assigneeRoleId ?? null }).returning();
    await audit(c, { action: 'task.template_created', entityType: 'workflow_task_template', entityId: row!.id, metadata: { trigger: input.triggerStatus } });
    return c.json({ item: row }, 201);
  });
  route(app, 'PATCH', '/api/workflow-task-templates/:id', perm('tasks.templates.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, workflowTemplateSchema.partial());
    const [row] = await c.get('db').update(workflowTaskTemplates).set({ ...input, updatedAt: new Date() }).where(eq(workflowTaskTemplates.id, id)).returning();
    if (!row) throw notFound();
    await audit(c, { action: 'task.template_updated', entityType: 'workflow_task_template', entityId: id, metadata: { fields: Object.keys(input) } });
    return c.json({ item: row });
  });
}
