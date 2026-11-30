import type { Database } from '@dj/db';
import {
  cartTypes,
  cartUnitStatusHistory,
  cartUnits,
  checklistInstanceItems,
  checklistInstances,
  checklistTemplateItems,
  checklistTemplateVersions,
  checklistTemplates,
  customers,
  eventMaterialIssueLines,
  eventMaterialIssues,
  eventMaterialLines,
  eventMaterialReturnLines,
  eventMaterialReturns,
  events,
  inventoryBatches,
  inventoryLocations,
  orderCarts,
  orderItems,
  orderStatusHistory,
  orders,
  products,
  stockBalances,
  stockMovements,
  stockReservations,
  tasks,
  units,
  users,
} from '@dj/db';
import {
  addQty,
  checklistTemplateSchema,
  checklistVersionSchema,
  compareQty,
  completeItemSchema,
  executionEventSchema,
  executionNotesSchema,
  formatQty,
  hasPermission,
  issueMaterialsSchema,
  maskPhone,
  parseQty,
  reasonSchema,
  returnMaterialsSchema,
  subQty,
  toDecimalString,
  type OperationalStatus,
} from '@dj/shared';
import { and, asc, desc, eq, gt, inArray, isNull, ne, notInArray, or, sql } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import type { AppEnv } from '../env';
import { audit } from '../lib/audit';
import { convertQuantity } from '../lib/costing';
import { ApiError, forbidden, notFound, parseJson, uuidParam } from '../lib/errors';
import { once } from '../lib/idempotency';
import { lockOrder, registerPrerequisite, registerTransitionGuard, registerTransitionHook, transitionOrder } from '../lib/order-workflow';
import { perm, route } from '../lib/registry';
import { nextNumber } from '../lib/sequences';
import { fefoPlan, locationByCode, postMovement, type Tx } from '../lib/stock';
import { rememberLocation } from '../lib/lookups';
import { decodeRow, jsonColumns } from '../lib/json-rows';

const EXECUTION_STATUSES: OperationalStatus[] = ['confirmed', 'scheduled', 'preparing', 'ready_for_departure', 'departed', 'at_venue', 'in_service', 'service_completed', 'returning', 'returned', 'under_reconciliation', 'awaiting_manager_approval'];

// ───────────── Prerequisites, guards and hooks (state machine integration) ─────────────
async function stockTrackedItemCount(tx: Pick<Database, 'select'>, orderId: string) {
  const rows = await tx.select({ id: orderItems.id }).from(orderItems).innerJoin(products, eq(products.id, orderItems.productId)).where(and(eq(orderItems.orderId, orderId), eq(products.isStockTracked, true)));
  return rows.length;
}

registerPrerequisite('materials_issued', async (tx, order) => {
  const lines = await tx.select().from(eventMaterialLines).where(eq(eventMaterialLines.orderId, order.id));
  if (!lines.length) return (await stockTrackedItemCount(tx, order.id)) === 0;
  return lines.every((l) => compareQty(l.issuedQuantity, l.plannedQuantity) >= 0);
});
registerPrerequisite('departure_checklist_complete', async (tx, order) => {
  const inst = await tx.select().from(checklistInstances).where(and(eq(checklistInstances.orderId, order.id), eq(checklistInstances.stage, 'departure')));
  if (!inst.length) return false; // a departure checklist is mandatory (spec §10 step 9)
  const items = await tx.select().from(checklistInstanceItems).where(inArray(checklistInstanceItems.instanceId, inst.map((i) => i.id)));
  return items.filter((i) => i.isMandatory).every((i) => i.completedAt && (!i.requiresManagerApproval || i.approvedAt));
});
registerPrerequisite('returns_recorded', async (tx, order) => {
  const lines = await tx.select().from(eventMaterialLines).where(eq(eventMaterialLines.orderId, order.id));
  return lines.every((l) => compareQty(addQty(l.issuedQuantity, l.additionalIssuedQuantity), '0') === 0 || !!l.reconciledAt);
});
registerPrerequisite('reconciliation_balanced', async (tx, order) => {
  const lines = await tx.select().from(eventMaterialLines).where(eq(eventMaterialLines.orderId, order.id));
  if (lines.some((l) => compareQty(addQty(l.issuedQuantity, l.additionalIssuedQuantity), '0') > 0 && !l.reconciledAt)) return false;
  const [custody] = await tx.select().from(inventoryLocations).where(eq(inventoryLocations.orderId, order.id));
  if (!custody) return true;
  const left = await tx.select({ id: stockBalances.id }).from(stockBalances).where(and(eq(stockBalances.locationId, custody.id), gt(stockBalances.onHand, '0')));
  return left.length === 0;
});
registerPrerequisite('mandatory_tasks_complete', async (tx, order) => {
  const open = await tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.orderId, order.id), eq(tasks.isMandatory, true), notInArray(tasks.status, ['completed', 'cancelled'])));
  return open.length === 0;
});
// Four-eyes: the manager approving closure must not be the person who submitted the reconciliation.
registerTransitionGuard('operationally_closed', async (tx, order, actorId) => {
  const [h] = await tx.select().from(orderStatusHistory).where(and(eq(orderStatusHistory.orderId, order.id), eq(orderStatusHistory.toStatus, 'awaiting_manager_approval'))).orderBy(desc(orderStatusHistory.changedAt)).limit(1);
  return h && h.changedBy === actorId ? 'APPROVER_MUST_DIFFER' : null;
});
async function setUnitsStatus(tx: Tx, orderId: string, to: 'deployed' | 'cleaning', actorId: string | null) {
  const carts = await tx.select({ unitId: orderCarts.cartUnitId }).from(orderCarts).where(eq(orderCarts.orderId, orderId));
  for (const { unitId } of carts) {
    if (!unitId) continue;
    const [u] = await tx.select().from(cartUnits).where(eq(cartUnits.id, unitId));
    if (!u || u.status === to || u.status === 'retired') continue;
    await tx.update(cartUnits).set({ status: to }).where(eq(cartUnits.id, unitId));
    await tx.insert(cartUnitStatusHistory).values({ cartUnitId: unitId, fromStatus: u.status, toStatus: to, reason: `order ${orderId} ${to}`, changedBy: actorId });
  }
}
registerTransitionHook('departed', (tx, o, a) => setUnitsStatus(tx, o.id, 'deployed', a));
registerTransitionHook('returned', (tx, o, a) => setUnitsStatus(tx, o.id, 'cleaning', a));

// ───────────── Helpers ─────────────
async function ensureCustody(tx: Tx, order: typeof orders.$inferSelect) {
  const [l] = await tx.select().from(inventoryLocations).where(eq(inventoryLocations.orderId, order.id));
  if (l) return rememberLocation(tx, l);
  const [created] = await tx.insert(inventoryLocations).values({ code: `EVT-${order.reference}`, nameAr: `عهدة ${order.reference}`, nameEn: `Custody ${order.reference}`, locationType: 'event_custody', orderId: order.id }).returning();
  return rememberLocation(tx, created!);
}

/** Allocate a quantity from a location's batches (earliest expiry first). */
async function allocate(tx: Tx, productId: string, locationId: string, quantity: string) {
  const rows = await tx.select({ b: stockBalances, exp: inventoryBatches.expiryDate }).from(stockBalances).leftJoin(inventoryBatches, eq(inventoryBatches.id, stockBalances.batchId)).where(and(eq(stockBalances.productId, productId), eq(stockBalances.locationId, locationId), gt(stockBalances.onHand, '0'))).orderBy(sql`${inventoryBatches.expiryDate} ASC NULLS LAST`);
  let remaining = parseQty(quantity);
  const out: { batchId: string | null; quantity: string }[] = [];
  for (const r of rows) {
    if (remaining <= 0n) break;
    const take = parseQty(r.b.onHand) < remaining ? parseQty(r.b.onHand) : remaining;
    out.push({ batchId: r.b.batchId, quantity: formatQty(take) });
    remaining -= take;
  }
  if (remaining > 0n) throw new ApiError(409, 'INSUFFICIENT_STOCK', { productId, shortBy: formatQty(remaining), location: 'event_custody' });
  return out;
}

async function eventDto(c: Context<AppEnv>, orderId: string) {
  const db = c.get('db');
  const actor = c.get('auth').actor;
  // ONE round trip (Step 2): order + event + customer, with carts, checklists (+ items) and materials as nested JSON
  // decoded column by column (same values as the previous separate selects; see test/events-dto.test.ts).
  const [row] = await db
    .select({
      o: orders,
      ev: events,
      cu: customers,
      cartsJson: sql<{ oc: Record<string, unknown>; typeAr: string; typeEn: string; unitCode: string | null }[]>`(select coalesce(json_agg(json_build_object('oc', ${jsonColumns(orderCarts, 'oc')}, 'typeAr', ct.name_ar, 'typeEn', ct.name_en, 'unitCode', cu2.asset_code) order by oc.sort_order, oc.id), '[]'::json)
        from ${orderCarts} oc join ${cartTypes} ct on ct.id = oc.cart_type_id left join ${cartUnits} cu2 on cu2.id = oc.cart_unit_id where oc.order_id = ${orders.id})`,
      instJson: sql<Record<string, unknown>[]>`(select coalesce(json_agg(${jsonColumns(checklistInstances, 'ci')} order by ci.created_at), '[]'::json) from ${checklistInstances} ci where ci.order_id = ${orders.id})`,
      itemsJson: sql<{ i: Record<string, unknown>; completedName: string | null }[]>`(select coalesce(json_agg(json_build_object('i', ${jsonColumns(checklistInstanceItems, 'cii')}, 'completedName', u.full_name) order by cii.sort_order), '[]'::json)
        from ${checklistInstanceItems} cii join ${checklistInstances} ci2 on ci2.id = cii.instance_id left join ${users} u on u.id = cii.completed_by where ci2.order_id = ${orders.id})`,
      matsJson: sql<{ m: Record<string, unknown>; sku: string; nameAr: string; nameEn: string; unitCode: string }[]>`(select coalesce(json_agg(json_build_object('m', ${jsonColumns(eventMaterialLines, 'ml')}, 'sku', p.sku, 'nameAr', p.name_ar, 'nameEn', p.name_en, 'unitCode', un.code) order by p.sku), '[]'::json)
        from ${eventMaterialLines} ml join ${products} p on p.id = ml.product_id join ${units} un on un.id = ml.unit_id where ml.order_id = ${orders.id})`,
    })
    .from(orders)
    .innerJoin(events, eq(events.orderId, orders.id))
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .where(eq(orders.id, orderId));
  if (!row) throw notFound();
  const carts = row.cartsJson.map((x) => ({ oc: decodeRow(orderCarts, x.oc), typeAr: x.typeAr, typeEn: x.typeEn, unitCode: x.unitCode }));
  const inst = row.instJson.map((x) => decodeRow(checklistInstances, x));
  const items = row.itemsJson.map((x) => ({ i: decodeRow(checklistInstanceItems, x.i), completedName: x.completedName }));
  const mats = row.matsJson.map((x) => ({ m: decodeRow(eventMaterialLines, x.m), sku: x.sku, nameAr: x.nameAr, nameEn: x.nameEn, unitCode: x.unitCode }));
  const showCost = hasPermission(actor, 'pricing.view_costs');
  const fullContact = hasPermission(actor, 'customers.view_contact');
  return {
    orderId,
    reference: row.o.reference,
    status: row.o.operationalStatus,
    customerName: row.cu.fullName,
    customerPhone: fullContact ? row.cu.phonePrimary : maskPhone(row.cu.phonePrimary),
    venue: { name: row.o.venueName, address: row.o.address, city: row.o.city, area: row.o.area, contactName: row.o.venueContactName, contactPhone: row.o.venueContactPhone },
    guests: row.o.guestCount,
    specialInstructions: row.o.specialInstructions,
    allergyNotes: row.o.allergyNotes,
    event: row.ev,
    carts: carts.map((x) => ({ id: x.oc.id, typeAr: x.typeAr, typeEn: x.typeEn, unitCode: x.unitCode, staffCount: x.oc.staffCount })),
    checklists: inst.map((x) => ({ ...x, items: items.filter((i) => i.i.instanceId === x.id).map((i) => ({ ...i.i, completedByName: i.completedName })) })),
    materials: mats.map((m) => ({ ...m.m, unitCost: showCost ? m.m.unitCost : null, sku: m.sku, nameAr: m.nameAr, nameEn: m.nameEn, unitCode: m.unitCode })),
  };
}

async function refreshInstanceStatus(tx: Tx, instanceId: string) {
  const items = await tx.select().from(checklistInstanceItems).where(eq(checklistInstanceItems.instanceId, instanceId));
  const mandatory = items.filter((i) => i.isMandatory);
  const completed = mandatory.every((i) => i.completedAt);
  const approved = completed && mandatory.every((i) => !i.requiresManagerApproval || i.approvedAt);
  await tx.update(checklistInstances).set({ status: approved ? 'approved' : completed ? 'completed' : 'open', completedAt: completed ? new Date() : null, updatedAt: new Date() }).where(eq(checklistInstances.id, instanceId));
}

const EXEC_MAP: Record<string, { to?: OperationalStatus; field?: keyof typeof events.$inferInsert; requires?: OperationalStatus }> = {
  departed: { to: 'departed', field: 'actualDepartureAt' },
  arrived: { to: 'at_venue', field: 'actualArrivalAt' },
  setup_completed: { field: 'setupCompletedAt', requires: 'at_venue' },
  service_started: { to: 'in_service', field: 'actualServiceStartAt' },
  service_ended: { to: 'service_completed', field: 'actualServiceEndAt' },
  returning: { to: 'returning' },
  returned: { to: 'returned', field: 'actualReturnAt' },
};

export function registerEventRoutes(app: Hono<AppEnv>) {
  // ───────────── Checklist templates (versioned) ─────────────
  route(app, 'GET', '/api/checklist-templates', perm('checklists.templates.manage'), async (c) => {
    const db = c.get('db');
    const ts = await db.select({ t: checklistTemplates, typeAr: cartTypes.nameAr, typeEn: cartTypes.nameEn }).from(checklistTemplates).leftJoin(cartTypes, eq(cartTypes.id, checklistTemplates.cartTypeId)).where(ne(checklistTemplates.code, 'SYS_SUPPLIES')).orderBy(asc(checklistTemplates.stage), asc(checklistTemplates.code));
    const vs = await db.select().from(checklistTemplateVersions).where(eq(checklistTemplateVersions.isActive, true));
    const items = vs.length ? await db.select().from(checklistTemplateItems).where(inArray(checklistTemplateItems.templateVersionId, vs.map((v) => v.id))).orderBy(asc(checklistTemplateItems.sortOrder)) : [];
    return c.json({ items: ts.map((r) => { const v = vs.find((x) => x.templateId === r.t.id); return { ...r.t, cartType: r.t.cartTypeId ? { nameAr: r.typeAr, nameEn: r.typeEn } : null, activeVersion: v ? { ...v, items: items.filter((i) => i.templateVersionId === v.id) } : null }; }) });
  });
  route(app, 'POST', '/api/checklist-templates', perm('checklists.templates.manage'), async (c) => {
    const input = await parseJson(c, checklistTemplateSchema);
    const row = await c.get('db').transaction(async (tx) => {
      const [tpl] = await tx.insert(checklistTemplates).values({ code: input.code, cartTypeId: input.cartTypeId ?? null, stage: input.stage, nameAr: input.nameAr, nameEn: input.nameEn }).returning();
      const [v] = await tx.insert(checklistTemplateVersions).values({ templateId: tpl!.id, version: 1, isActive: true, createdBy: c.get('auth').user.id }).returning();
      await tx.insert(checklistTemplateItems).values(input.items.map((i, idx) => ({ ...i, templateVersionId: v!.id, sortOrder: idx })));
      await audit(c, { action: 'checklist_template.created', entityType: 'checklist_template', entityId: tpl!.id, metadata: { code: input.code, stage: input.stage, items: input.items.length } }, tx);
      return tpl!;
    });
    return c.json({ item: row }, 201);
  });
  route(app, 'POST', '/api/checklist-templates/:id/versions', perm('checklists.templates.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, checklistVersionSchema);
    const v = await c.get('db').transaction(async (tx) => {
      const [tpl] = await tx.select().from(checklistTemplates).where(eq(checklistTemplates.id, id));
      if (!tpl) throw notFound();
      const [{ n }] = (await tx.select({ n: sql<number>`coalesce(max(${checklistTemplateVersions.version}), 0)` }).from(checklistTemplateVersions).where(eq(checklistTemplateVersions.templateId, id))) as [{ n: number }];
      await tx.update(checklistTemplateVersions).set({ isActive: false }).where(eq(checklistTemplateVersions.templateId, id));
      const [nv] = await tx.insert(checklistTemplateVersions).values({ templateId: id, version: Number(n) + 1, isActive: true, createdBy: c.get('auth').user.id }).returning();
      await tx.insert(checklistTemplateItems).values(input.items.map((i, idx) => ({ ...i, templateVersionId: nv!.id, sortOrder: idx })));
      await audit(c, { action: 'checklist_template.version_created', entityType: 'checklist_template', entityId: id, metadata: { version: nv!.version } }, tx);
      return nv!;
    });
    return c.json({ item: v }, 201);
  });

  // ───────────── Event board & detail (works with events.view, no order financials) ─────────────
  route(app, 'GET', '/api/events', perm('events.view'), async (c) => {
    const rows = await c
      .get('db')
      .select({ orderId: orders.id, reference: orders.reference, status: orders.operationalStatus, customerName: customers.fullName, venueName: orders.venueName, city: orders.city, start: events.plannedServiceStartAt, end: events.plannedServiceEndAt })
      .from(orders)
      .innerJoin(events, eq(events.orderId, orders.id))
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .where(inArray(orders.operationalStatus, EXECUTION_STATUSES))
      .orderBy(asc(events.plannedServiceStartAt))
      .limit(200);
    return c.json({ items: rows });
  });
  route(app, 'GET', '/api/events/:orderId', perm('events.view'), async (c) => c.json({ event: await eventDto(c, uuidParam(c, 'orderId')) }));

  route(app, 'POST', '/api/events/:orderId/checklists/generate', perm('events.prepare'), async (c) => {
    const orderId = uuidParam(c, 'orderId');
    const created = await c.get('db').transaction(async (tx) => {
      const order = await lockOrder(tx, orderId);
      if (!EXECUTION_STATUSES.includes(order.operationalStatus)) throw new ApiError(409, 'STAGE_NOT_ALLOWED', { status: order.operationalStatus });
      const typeIds = (await tx.select({ id: orderCarts.cartTypeId }).from(orderCarts).where(eq(orderCarts.orderId, orderId))).map((r) => r.id);
      const tpls = await tx.select({ t: checklistTemplates, v: checklistTemplateVersions }).from(checklistTemplates).innerJoin(checklistTemplateVersions, and(eq(checklistTemplateVersions.templateId, checklistTemplates.id), eq(checklistTemplateVersions.isActive, true))).where(and(eq(checklistTemplates.isActive, true), typeIds.length ? or(isNull(checklistTemplates.cartTypeId), inArray(checklistTemplates.cartTypeId, typeIds)) : isNull(checklistTemplates.cartTypeId)));
      let n = 0;
      for (const { t, v } of tpls) {
        const [inst] = await tx.insert(checklistInstances).values({ orderId, templateVersionId: v.id, stage: t.stage }).onConflictDoNothing().returning();
        if (!inst) continue; // already copied — templates are copied once, so later edits never change this order
        const ti = await tx.select().from(checklistTemplateItems).where(eq(checklistTemplateItems.templateVersionId, v.id));
        if (ti.length) await tx.insert(checklistInstanceItems).values(ti.map((i) => ({ instanceId: inst.id, templateItemId: i.id, sortOrder: i.sortOrder, labelAr: i.labelAr, labelEn: i.labelEn, itemType: i.itemType, isMandatory: i.isMandatory, requiresManagerApproval: i.requiresManagerApproval })));
        n++;
      }
      await audit(c, { action: 'event.checklists_generated', entityType: 'order', entityId: orderId, metadata: { created: n } }, tx);
      return n;
    });
    return c.json({ created, event: await eventDto(c, orderId) });
  });

  route(app, 'POST', '/api/checklist-items/:id/complete', perm('checklists.complete'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, completeItemSchema);
    const orderId = await c.get('db').transaction(async (tx) => {
      const [item] = await tx.select({ i: checklistInstanceItems, inst: checklistInstances }).from(checklistInstanceItems).innerJoin(checklistInstances, eq(checklistInstances.id, checklistInstanceItems.instanceId)).where(eq(checklistInstanceItems.id, id)).for('update');
      if (!item) throw notFound();
      if (item.i.approvedAt) throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { reason: 'approved' });
      const [o] = await tx.select({ s: orders.operationalStatus }).from(orders).where(eq(orders.id, item.inst.orderId));
      if (!o || ['cancelled', 'operationally_closed'].includes(o.s)) throw new ApiError(409, 'STAGE_NOT_ALLOWED', { status: o?.s });
      const t = item.i.itemType;
      const ok = t === 'checkbox' ? input.checked === true : t === 'quantity' ? !!input.quantity : t === 'text' ? !!input.text : !!(input.attachmentId || input.note);
      if (!ok) throw new ApiError(400, 'ITEM_VALUE_REQUIRED', { itemType: t });
      await tx.update(checklistInstanceItems).set({ value: input, attachmentId: input.attachmentId ?? null, completedBy: c.get('auth').user.id, completedAt: new Date() }).where(eq(checklistInstanceItems.id, id));
      await refreshInstanceStatus(tx, item.inst.id);
      await audit(c, { action: 'checklist.item_completed', entityType: 'order', entityId: item.inst.orderId, metadata: { itemId: id, stage: item.inst.stage, label: item.i.labelEn } }, tx);
      return item.inst.orderId;
    });
    return c.json({ event: await eventDto(c, orderId) });
  });

  route(app, 'POST', '/api/checklist-items/:id/approve', perm('checklists.approve'), async (c) => {
    const id = uuidParam(c, 'id');
    const orderId = await c.get('db').transaction(async (tx) => {
      const [item] = await tx.select({ i: checklistInstanceItems, inst: checklistInstances }).from(checklistInstanceItems).innerJoin(checklistInstances, eq(checklistInstances.id, checklistInstanceItems.instanceId)).where(eq(checklistInstanceItems.id, id)).for('update');
      if (!item) throw notFound();
      if (!item.i.requiresManagerApproval || !item.i.completedAt) throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { reason: 'not_completed_or_no_approval_needed' });
      if (item.i.completedBy === c.get('auth').user.id) throw forbidden('SELF_APPROVAL_FORBIDDEN');
      await tx.update(checklistInstanceItems).set({ approvedBy: c.get('auth').user.id, approvedAt: new Date() }).where(eq(checklistInstanceItems.id, id));
      await refreshInstanceStatus(tx, item.inst.id);
      await audit(c, { action: 'checklist.item_approved', entityType: 'order', entityId: item.inst.orderId, metadata: { itemId: id } }, tx);
      return item.inst.orderId;
    });
    return c.json({ event: await eventDto(c, orderId) });
  });

  // ───────────── Materials: plan → issue → return/reconcile ─────────────
  route(app, 'POST', '/api/events/:orderId/materials/plan', perm('events.prepare'), async (c) => {
    const orderId = uuidParam(c, 'orderId');
    await c.get('db').transaction(async (tx) => {
      const order = await lockOrder(tx, orderId);
      if (!['confirmed', 'scheduled', 'preparing'].includes(order.operationalStatus)) throw new ApiError(409, 'STAGE_NOT_ALLOWED', { status: order.operationalStatus });
      const items = await tx.select({ i: orderItems, p: products }).from(orderItems).innerJoin(products, eq(products.id, orderItems.productId)).where(and(eq(orderItems.orderId, orderId), eq(products.isStockTracked, true)));
      const planned = new Map<string, { qty: string; unitId: string }>();
      for (const { i, p } of items) {
        const q = await convertQuantity(tx, p.id, i.quantity, i.unitId, p.inventoryUnitId);
        if (q === null) throw new ApiError(400, 'UNIT_CONVERSION_MISSING', { productId: p.id });
        planned.set(p.id, { qty: addQty(planned.get(p.id)?.qty ?? '0', q), unitId: p.inventoryUnitId });
      }
      for (const [productId, v] of planned) {
        const [existing] = await tx.select().from(eventMaterialLines).where(and(eq(eventMaterialLines.orderId, orderId), eq(eventMaterialLines.productId, productId), isNull(eventMaterialLines.batchId)));
        if (existing) await tx.update(eventMaterialLines).set({ plannedQuantity: v.qty, updatedAt: new Date() }).where(eq(eventMaterialLines.id, existing.id));
        else await tx.insert(eventMaterialLines).values({ orderId, productId, unitId: v.unitId, plannedQuantity: v.qty });
      }
      await audit(c, { action: 'event.materials_planned', entityType: 'order', entityId: orderId, metadata: { products: planned.size } }, tx);
    });
    return c.json({ event: await eventDto(c, orderId) });
  });

  route(app, 'POST', '/api/events/:orderId/materials/issue', perm('events.materials.issue'), async (c) => {
    const orderId = uuidParam(c, 'orderId');
    const input = await parseJson(c, issueMaterialsSchema);
    const actorId = c.get('auth').user.id;
    const out = await c.get('db').transaction((tx) =>
      once(tx, 'material_issue', input.idempotencyKey, actorId, { path: c.req.path, body: input }, async () => {
        const order = await lockOrder(tx, orderId);
        const allowed = input.kind === 'planned' ? ['preparing'] : ['preparing', 'ready_for_departure', 'departed', 'at_venue', 'in_service'];
        if (!allowed.includes(order.operationalStatus)) throw new ApiError(409, 'STAGE_NOT_ALLOWED', { status: order.operationalStatus });
        const main = await locationByCode(tx, 'MAIN');
        const custody = await ensureCustody(tx, order);
        const lines = await tx.select().from(eventMaterialLines).where(eq(eventMaterialLines.orderId, orderId));
        const todo: { line: typeof eventMaterialLines.$inferSelect; qty: string }[] = [];
        if (input.kind === 'planned') {
          for (const l of lines) {
            const remaining = subQty(l.plannedQuantity, l.issuedQuantity);
            if (compareQty(remaining, '0') > 0) todo.push({ line: l, qty: remaining });
          }
        } else {
          for (const x of input.lines) {
            let [l] = lines.filter((y) => y.productId === x.productId && !y.batchId);
            if (!l) {
              const [p] = await tx.select().from(products).where(eq(products.id, x.productId));
              if (!p) throw notFound();
              [l] = await tx.insert(eventMaterialLines).values({ orderId, productId: p.id, unitId: p.inventoryUnitId }).returning();
            }
            todo.push({ line: l!, qty: x.quantity });
          }
        }
        if (!todo.length) return { issueId: null, lines: 0 };
        const number = await nextNumber(tx, { key: 'material_issue', prefix: 'ISS', yearly: true });
        const [doc] = await tx.insert(eventMaterialIssues).values({ number, orderId, kind: input.kind, responsibleUserId: actorId, idempotencyKey: `iss:${input.idempotencyKey}`, postedBy: actorId }).returning();
        let n = 0;
        for (const t of todo) {
          for (const alloc of await fefoPlan(tx, t.line.productId, main.id, t.qty)) {
            const mv = await postMovement(tx, { type: 'event_issuance', productId: t.line.productId, batchId: alloc.batchId, fromLocationId: main.id, toLocationId: custody.id, quantity: alloc.quantity, sourceType: 'event_material_issue', sourceId: doc!.id, idempotencyKey: `iss:${doc!.id}:${n}`, postedBy: actorId });
            await tx.insert(eventMaterialIssueLines).values({ issueId: doc!.id, materialLineId: t.line.id, batchId: alloc.batchId, quantity: alloc.quantity, unitCost: mv.unitCost, stockMovementId: mv.id });
            n++;
          }
          const [fresh] = await tx.select().from(eventMaterialLines).where(eq(eventMaterialLines.id, t.line.id));
          await tx.update(eventMaterialLines).set(input.kind === 'planned' ? { issuedQuantity: addQty(fresh!.issuedQuantity, t.qty), updatedAt: new Date() } : { additionalIssuedQuantity: addQty(fresh!.additionalIssuedQuantity, t.qty), updatedAt: new Date() }).where(eq(eventMaterialLines.id, t.line.id));
        }
        if (input.kind === 'planned') await tx.update(stockReservations).set({ status: 'fulfilled', updatedAt: new Date() }).where(and(eq(stockReservations.orderId, orderId), eq(stockReservations.status, 'active')));
        await audit(c, { action: 'event.materials_issued', entityType: 'order', entityId: orderId, metadata: { number, kind: input.kind, movements: n } }, tx);
        return { issueId: doc!.id, lines: n };
      }),
    );
    return c.json({ ...out.result, replay: out.replay, event: await eventDto(c, orderId) });
  });

  route(app, 'POST', '/api/events/:orderId/materials/return', perm('events.materials.return'), async (c) => {
    const orderId = uuidParam(c, 'orderId');
    const input = await parseJson(c, returnMaterialsSchema);
    const actorId = c.get('auth').user.id;
    const out = await c.get('db').transaction((tx) =>
      once(tx, 'material_return', input.idempotencyKey, actorId, { path: c.req.path, body: input }, async () => {
        const order = await lockOrder(tx, orderId);
        if (!['returned', 'under_reconciliation'].includes(order.operationalStatus)) throw new ApiError(409, 'STAGE_NOT_ALLOWED', { status: order.operationalStatus });
        const custody = await ensureCustody(tx, order);
        const main = await locationByCode(tx, 'MAIN');
        const quar = await locationByCode(tx, 'QUAR');
        const number = await nextNumber(tx, { key: 'material_return', prefix: 'RET', yearly: true });
        const [doc] = await tx.insert(eventMaterialReturns).values({ number, orderId, idempotencyKey: `ret:${input.idempotencyKey}`, foodSafetyCheckedBy: actorId, postedBy: actorId }).returning();
        let mvn = 0;
        for (const l of input.lines) {
          const [ml] = await tx.select().from(eventMaterialLines).where(and(eq(eventMaterialLines.id, l.materialLineId), eq(eventMaterialLines.orderId, orderId))).for('update');
          if (!ml) throw notFound();
          if (ml.reconciledAt) throw new ApiError(409, 'ALREADY_RETURNED', { materialLineId: ml.id });
          const issued = addQty(ml.issuedQuantity, ml.additionalIssuedQuantity);
          const accounted = [l.returnedUsable, l.quarantined, l.consumed, l.wasted, l.damaged, l.missing].reduce((a, b) => addQty(a, b), '0');
          // Spec §18: issued = usable returned + consumed + wasted + damaged + missing (+ quarantined)
          if (compareQty(accounted, issued) !== 0) throw new ApiError(400, 'RECONCILIATION_UNBALANCED', { materialLineId: ml.id, issued, accounted });
          if (compareQty(l.returnedUsable, '0') > 0 && l.foodSafetyStatus !== 'safe_reusable') throw new ApiError(400, 'UNSAFE_FOOD_RETURN', { materialLineId: ml.id });
          if (compareQty(l.returnedUsable, '0') === 0 && !l.nothingRemainingConfirmed) throw new ApiError(400, 'NOTHING_REMAINING_NOT_CONFIRMED', { materialLineId: ml.id });
          const flows: { qty: string; type: 'event_return' | 'quarantine_transfer' | 'consumption' | 'waste' | 'damage'; to: string | null; reason?: string }[] = [
            { qty: l.returnedUsable, type: 'event_return', to: main.id },
            { qty: l.quarantined, type: 'quarantine_transfer', to: quar.id, reason: 'returned for food-safety review' },
            { qty: l.consumed, type: 'consumption', to: null },
            { qty: l.wasted, type: 'waste', to: null, reason: l.notes || 'event waste' },
            { qty: l.damaged, type: 'damage', to: null, reason: l.notes || 'event damage' },
            { qty: l.missing, type: 'waste', to: null, reason: `missing after event${l.notes ? `: ${l.notes}` : ''}` },
          ];
          for (const f of flows) {
            if (compareQty(f.qty, '0') === 0) continue;
            for (const a of await allocate(tx, ml.productId, custody.id, f.qty)) {
              await postMovement(tx, { type: f.type, productId: ml.productId, batchId: a.batchId, fromLocationId: custody.id, toLocationId: f.to, quantity: a.quantity, sourceType: 'event_material_return', sourceId: doc!.id, sourceLineId: ml.id, idempotencyKey: `ret:${doc!.id}:${mvn++}`, reason: f.reason ?? null, postedBy: actorId });
            }
          }
          await tx.insert(eventMaterialReturnLines).values({ returnId: doc!.id, materialLineId: ml.id, returnedUsableQuantity: l.returnedUsable, quarantinedQuantity: l.quarantined, consumedQuantity: l.consumed, wastedQuantity: l.wasted, damagedQuantity: l.damaged, missingQuantity: l.missing, foodSafetyStatus: l.foodSafetyStatus ?? null, notes: l.notes ?? null });
          await tx.update(eventMaterialLines).set({ returnedUsableQuantity: l.returnedUsable, quarantinedQuantity: l.quarantined, consumedQuantity: l.consumed, wastedQuantity: l.wasted, damagedQuantity: l.damaged, missingQuantity: l.missing, nothingRemainingConfirmed: l.nothingRemainingConfirmed, reconciledAt: new Date(), reconciledBy: actorId, updatedAt: new Date() }).where(eq(eventMaterialLines.id, ml.id));
        }
        await audit(c, { action: 'event.materials_returned', entityType: 'order', entityId: orderId, metadata: { number, lines: input.lines.length, movements: mvn } }, tx);
        if (order.operationalStatus === 'returned') {
          const open = await tx.select({ id: eventMaterialLines.id }).from(eventMaterialLines).where(and(eq(eventMaterialLines.orderId, orderId), isNull(eventMaterialLines.reconciledAt), sql`${eventMaterialLines.issuedQuantity} + ${eventMaterialLines.additionalIssuedQuantity} > 0`));
          if (!open.length) await transitionOrder(c, tx, orderId, 'under_reconciliation', { notes: 'all materials returned' });
        }
        return { returnId: doc!.id, number };
      }),
    );
    return c.json({ ...out.result, replay: out.replay, event: await eventDto(c, orderId) });
  });

  // ───────────── Execution timeline ─────────────
  route(app, 'POST', '/api/events/:orderId/execution', perm('events.execution.record'), async (c) => {
    const orderId = uuidParam(c, 'orderId');
    const input = await parseJson(c, executionEventSchema);
    const map = EXEC_MAP[input.event]!;
    await c.get('db').transaction(async (tx) => {
      const order = await lockOrder(tx, orderId);
      if (map.requires && order.operationalStatus !== map.requires) throw new ApiError(409, 'STAGE_NOT_ALLOWED', { status: order.operationalStatus });
      if (map.to) await transitionOrder(c, tx, orderId, map.to, { notes: input.notes });
      if (map.field) await tx.update(events).set({ [map.field]: input.at ? new Date(input.at) : new Date(), updatedAt: new Date() }).where(eq(events.orderId, orderId));
      if (!map.to) await audit(c, { action: `event.${input.event}`, entityType: 'order', entityId: orderId }, tx);
    });
    return c.json({ event: await eventDto(c, orderId) });
  });

  route(app, 'PATCH', '/api/events/:orderId/execution-notes', perm('events.execution.record'), async (c) => {
    const orderId = uuidParam(c, 'orderId');
    const input = await parseJson(c, executionNotesSchema);
    await c.get('db').transaction(async (tx) => {
      await lockOrder(tx, orderId);
      await tx.update(events).set({ ...(input.incidentNotes !== undefined ? { incidentNotes: input.incidentNotes } : {}), ...(input.additionalHours !== undefined ? { additionalHours: input.additionalHours } : {}), updatedAt: new Date() }).where(eq(events.orderId, orderId));
      await audit(c, { action: 'event.notes_updated', entityType: 'order', entityId: orderId, metadata: { fields: Object.keys(input) } }, tx);
    });
    return c.json({ event: await eventDto(c, orderId) });
  });

  // Stage moves for crews that do not hold the generic orders.transition key (transition keys still enforced inside).
  route(app, 'POST', '/api/events/:orderId/start-preparation', perm('events.prepare'), async (c) => {
    const orderId = uuidParam(c, 'orderId');
    await c.get('db').transaction((tx) => transitionOrder(c, tx, orderId, 'preparing'));
    return c.json({ event: await eventDto(c, orderId) });
  });
  route(app, 'POST', '/api/events/:orderId/ready', perm('events.materials.issue'), async (c) => {
    const orderId = uuidParam(c, 'orderId');
    await c.get('db').transaction((tx) => transitionOrder(c, tx, orderId, 'ready_for_departure'));
    return c.json({ event: await eventDto(c, orderId) });
  });

  route(app, 'POST', '/api/events/:orderId/reconcile', perm('events.reconcile'), async (c) => {
    const orderId = uuidParam(c, 'orderId');
    await c.get('db').transaction((tx) => transitionOrder(c, tx, orderId, 'awaiting_manager_approval'));
    return c.json({ event: await eventDto(c, orderId) });
  });
  route(app, 'POST', '/api/events/:orderId/approve', perm('events.approve'), async (c) => {
    const orderId = uuidParam(c, 'orderId');
    await c.get('db').transaction((tx) => transitionOrder(c, tx, orderId, 'operationally_closed', { notes: 'manager approved reconciliation' }));
    return c.json({ event: await eventDto(c, orderId) });
  });
  route(app, 'POST', '/api/events/:orderId/send-back', perm('events.approve'), async (c) => {
    const orderId = uuidParam(c, 'orderId');
    const { reason } = await parseJson(c, reasonSchema);
    await c.get('db').transaction((tx) => transitionOrder(c, tx, orderId, 'under_reconciliation', { reason }));
    return c.json({ event: await eventDto(c, orderId) });
  });

  /** Actual material cost of the event = consumption + waste + damage (incl. missing) out of its custody location. */
  route(app, 'GET', '/api/events/:orderId/cost', perm('pricing.view_costs'), async (c) => {
    const orderId = uuidParam(c, 'orderId');
    const db = c.get('db');
    const [custody] = await db.select().from(inventoryLocations).where(eq(inventoryLocations.orderId, orderId));
    if (!custody) return c.json({ consumption: '0.000', waste: '0.000', damage: '0.000', total: '0.000' });
    const rows = await db.select({ type: stockMovements.movementType, total: sql<string>`coalesce(sum(${stockMovements.totalCost}), 0)` }).from(stockMovements).where(and(eq(stockMovements.fromLocationId, custody.id), isNull(stockMovements.toLocationId))).groupBy(stockMovements.movementType);
    const get = (t: string) => rows.find((r) => r.type === t)?.total ?? '0';
    const fils = (v: string) => BigInt(Math.round(Number(v) * 1000));
    const total = fils(get('consumption')) + fils(get('waste')) + fils(get('damage'));
    return c.json({ consumption: toDecimalString(fils(get('consumption'))), waste: toDecimalString(fils(get('waste'))), damage: toDecimalString(fils(get('damage'))), total: toDecimalString(total) });
  });
}
