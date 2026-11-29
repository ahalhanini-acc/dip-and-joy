import type { Database } from '@dj/db';
import {
  cartTypes,
  cartUnitStatusHistory,
  cartUnits,
  customers,
  eventTypes,
  events,
  orderCarts,
  orderStatusHistory,
  orders,
  resourceReservations,
  users,
} from '@dj/db';
import {
  type Actor,
  CART_UNIT_STATUSES,
  EDITABLE_STATUSES,
  type OperationalStatus,
  cartTypeInputSchema,
  cartUnitInputSchema,
  cartUnitStatusSchema,
  createOrderSchema,
  dateRangeSchema,
  hasPermission,
  manualReservationSchema,
  nextTransitions,
  paginationSchema,
  reasonSchema,
  rescheduleOrderSchema,
  setOrderCartsSchema,
  transitionOrderSchema,
  updateOrderSchema,
} from '@dj/shared';
import { and, asc, count, desc, eq, gt, gte, ilike, inArray, isNull, lt, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { audit } from '../lib/audit';
import { ApiError, notFound, parseJson, parseValue, uuidParam } from '../lib/errors';
import { lockOrder, transitionOrder } from '../lib/order-workflow';
import { perm, route } from '../lib/registry';
import { blockedWindow, expireHolds, releaseOrderReservations } from '../lib/reservations';
import { nextNumber } from '../lib/sequences';
import { getSettings } from '../lib/settings';
import { customerDto } from './crm';
import { decodeRow, jsonColumns } from '../lib/json-rows';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type CreateOrderInput = z.infer<typeof createOrderSchema>;
type CartInput = CreateOrderInput['carts'][number] & { id?: string };

const UNAVAILABLE_UNIT: (typeof CART_UNIT_STATUSES)[number][] = ['out_of_service', 'retired'];
/** Rescheduling is allowed until the carts leave for the event. */
const RESCHEDULABLE: OperationalStatus[] = ['new_request', 'draft', 'quotation_prepared', 'awaiting_customer_approval', 'confirmed', 'scheduled', 'preparing', 'ready_for_departure'];

async function resolveCarts(tx: Pick<Database, 'select'>, carts: CartInput[]) {
  const out = [];
  for (const cart of carts) {
    const [type] = await tx.select().from(cartTypes).where(and(eq(cartTypes.id, cart.cartTypeId), isNull(cartTypes.deletedAt)));
    if (!type || !type.isActive) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'carts.cartTypeId', code: 'inactive_or_unknown' }]);
    if (cart.cartUnitId) {
      const [unit] = await tx.select().from(cartUnits).where(and(eq(cartUnits.id, cart.cartUnitId), isNull(cartUnits.deletedAt)));
      if (!unit) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'carts.cartUnitId', code: 'unknown' }]);
      if (unit.cartTypeId !== type.id) throw new ApiError(400, 'CART_UNIT_TYPE_MISMATCH');
      if (UNAVAILABLE_UNIT.includes(unit.status)) throw new ApiError(409, 'CART_UNIT_UNAVAILABLE', { cartUnitId: unit.id, status: unit.status });
    }
    out.push({ cart, type });
  }
  return out;
}

export async function createOrderInTx(c: Context<AppEnv>, tx: Tx, data: CreateOrderInput) {
  const [cu] = await tx.select().from(customers).where(eq(customers.id, data.customerId));
  if (!cu) throw new ApiError(400, 'CUSTOMER_REQUIRED');
  if (cu.deletedAt) throw new ApiError(409, 'CUSTOMER_ARCHIVED');
  const resolved = await resolveCarts(tx, data.carts);
  const actorId = c.get('auth').user.id;
  const reference = await nextNumber(tx, { key: 'order', prefix: 'DJ', yearly: true });
  const [order] = await tx
    .insert(orders)
    .values({
      reference,
      customerId: cu.id,
      inquiryId: data.inquiryId ?? null,
      eventTypeId: data.eventTypeId ?? null,
      operationalStatus: 'draft',
      guestCount: data.guestCount ?? null,
      adultsCount: data.adultsCount ?? null,
      childrenCount: data.childrenCount ?? null,
      city: data.city ?? null,
      area: data.area ?? null,
      address: data.address ?? null,
      venueName: data.venueName ?? null,
      venueContactName: data.venueContactName ?? null,
      venueContactPhone: data.venueContactPhone ?? null,
      specialInstructions: data.specialInstructions ?? null,
      allergyNotes: data.allergyNotes ?? null,
      transportationZoneId: data.transportationZoneId ?? null,
      supervisorUserId: data.supervisorUserId ?? null,
      salesOwnerId: actorId,
      createdBy: actorId,
    })
    .returning();
  await tx.insert(events).values({
    orderId: order!.id,
    eventDate: data.event.eventDate,
    plannedServiceStartAt: new Date(data.event.plannedServiceStartAt),
    plannedServiceEndAt: new Date(data.event.plannedServiceEndAt),
    plannedSetupStartAt: data.event.plannedSetupStartAt ? new Date(data.event.plannedSetupStartAt) : null,
    plannedDepartureAt: data.event.plannedDepartureAt ? new Date(data.event.plannedDepartureAt) : null,
    plannedReturnAt: data.event.plannedReturnAt ? new Date(data.event.plannedReturnAt) : null,
  });
  for (const [i, { cart, type }] of resolved.entries()) {
    await tx.insert(orderCarts).values({
      orderId: order!.id,
      cartTypeId: type.id,
      cartUnitId: cart.cartUnitId ?? null,
      serviceMinutes: cart.serviceMinutes ?? type.defaultServiceMinutes,
      extraHours: cart.extraHours,
      staffCount: cart.staffCount ?? type.defaultStaffCount,
      equipmentNotes: cart.equipmentNotes ?? null,
      transportationNotes: cart.transportationNotes ?? null,
      notes: cart.notes ?? null,
      sortOrder: i,
    });
  }
  await tx.insert(orderStatusHistory).values({ orderId: order!.id, kind: 'operational', fromStatus: null, toStatus: 'draft', changedBy: actorId, notes: data.inquiryId ? 'created from inquiry' : 'created' });
  await audit(c, { action: 'order.created', entityType: 'order', entityId: order!.id, after: { reference, customerId: cu.id, inquiryId: data.inquiryId ?? null } }, tx);
  return order!;
}

export async function orderDto(db: Pick<Database, 'select'>, id: string, actor: Actor) {
  // ONE round trip (Step 2): the order with its customer and event, plus carts, reservations and status history as
  // nested JSON decoded column by column (identical values to separate selects; see test/orders-dto.test.ts).
  const [row] = await db
    .select({
      order: orders,
      customer: customers,
      event: events,
      eventTypeAr: eventTypes.nameAr,
      eventTypeEn: eventTypes.nameEn,
      cartsJson: sql<{ cart: Record<string, unknown>; typeAr: string; typeEn: string; unitCode: string | null }[]>`(select coalesce(json_agg(json_build_object('cart', ${jsonColumns(orderCarts, 'oc')}, 'typeAr', ct.name_ar, 'typeEn', ct.name_en, 'unitCode', cu.asset_code) order by oc.sort_order), '[]'::json)
        from ${orderCarts} oc join ${cartTypes} ct on ct.id = oc.cart_type_id left join ${cartUnits} cu on cu.id = oc.cart_unit_id where oc.order_id = ${orders.id})`,
      reservationsJson: sql<Record<string, unknown>[]>`(select coalesce(json_agg(${jsonColumns(resourceReservations, 'rr')} order by rr.created_at desc), '[]'::json) from ${resourceReservations} rr where rr.order_id = ${orders.id})`,
      historyJson: sql<{ h: Record<string, unknown>; userName: string | null }[]>`(select coalesce(json_agg(json_build_object('h', ${jsonColumns(orderStatusHistory, 'sh')}, 'userName', u.full_name) order by sh.changed_at), '[]'::json)
        from ${orderStatusHistory} sh left join ${users} u on u.id = sh.changed_by where sh.order_id = ${orders.id})`,
    })
    .from(orders)
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .innerJoin(events, eq(events.orderId, orders.id))
    .leftJoin(eventTypes, eq(eventTypes.id, orders.eventTypeId))
    .where(eq(orders.id, id));
  if (!row) throw notFound();
  const carts = row.cartsJson.map((c) => ({ cart: decodeRow(orderCarts, c.cart), typeAr: c.typeAr, typeEn: c.typeEn, unitCode: c.unitCode }));
  const reservations = row.reservationsJson.map((r) => decodeRow(resourceReservations, r));
  const history = row.historyJson.map((h) => ({ h: decodeRow(orderStatusHistory, h.h), userName: h.userName }));
  const status = row.order.operationalStatus;
  // DJ-AUDIT-0009: the financial status is shown only to roles holding orders.view_financials.
  const { financialStatus, ...orderFields } = row.order;
  return {
    ...orderFields,
    ...(hasPermission(actor, 'orders.view_financials') ? { financialStatus } : {}),
    customer: customerDto(row.customer, actor),
    eventType: row.order.eventTypeId ? { nameAr: row.eventTypeAr, nameEn: row.eventTypeEn } : null,
    event: row.event,
    carts: carts.map((c) => ({ ...c.cart, cartType: { nameAr: c.typeAr, nameEn: c.typeEn }, unitCode: c.unitCode })),
    reservations,
    history: history.map((h) => ({ ...h.h, userName: h.userName })),
    editable: EDITABLE_STATUSES.includes(status),
    nextTransitions: nextTransitions(status)
      .filter((t) => !t.systemOnly)
      .map((t) => ({ to: t.to, permission: t.permission, requires: t.requires ?? [], reasonRequired: !!t.reasonRequired, allowed: hasPermission(actor, t.permission) })),
  };
}

function assertVersion(order: typeof orders.$inferSelect, rowVersion: number) {
  if (order.rowVersion !== rowVersion) throw new ApiError(409, 'STALE_VERSION', { current: order.rowVersion });
}

async function holdOrderCarts(c: Context<AppEnv>, tx: Tx, orderId: string) {
  const settings = await getSettings(tx as unknown as Database);
  await expireHolds(tx);
  const carts = await tx.select().from(orderCarts).where(eq(orderCarts.orderId, orderId));
  const created: string[] = [];
  for (const cart of carts) {
    if (!cart.cartUnitId) continue;
    const [existing] = await tx.select({ id: resourceReservations.id }).from(resourceReservations).where(and(eq(resourceReservations.orderCartId, cart.id), inArray(resourceReservations.status, ['hold', 'confirmed'])));
    if (existing) continue;
    const w = await blockedWindow(tx, cart.id);
    const [clash] = await tx
      .select({ id: resourceReservations.id, orderId: resourceReservations.orderId })
      .from(resourceReservations)
      .where(and(eq(resourceReservations.resourceType, 'cart_unit'), eq(resourceReservations.resourceId, cart.cartUnitId), inArray(resourceReservations.status, ['hold', 'confirmed']), lt(resourceReservations.startsAt, w.endsAt), gt(resourceReservations.endsAt, w.startsAt)));
    if (clash) throw new ApiError(409, 'RESOURCE_CONFLICT', { cartUnitId: cart.cartUnitId, conflictingReservationId: clash.id });
    // The exclusion constraint is the real guard against races (simultaneous requests).
    const [r] = await tx
      .insert(resourceReservations)
      .values({ resourceType: 'cart_unit', resourceId: cart.cartUnitId, orderId, orderCartId: cart.id, purpose: 'event', status: 'hold', startsAt: w.startsAt, endsAt: w.endsAt, holdExpiresAt: new Date(Date.now() + settings['booking.hold_minutes'] * 60_000), createdBy: c.get('auth').user.id })
      .returning({ id: resourceReservations.id });
    created.push(r!.id);
  }
  return created;
}

const orderListQuery = paginationSchema.extend({
  search: z.string().trim().max(100).optional(),
  status: z.string().max(40).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  customerId: z.uuid().optional(),
});

const unitStatusTerminal = new Set(['retired']);

export function registerOrderRoutes(app: Hono<AppEnv>) {
  // ───────────── Cart types & units ─────────────
  route(app, 'GET', '/api/cart-types', perm('carts.types.view'), async (c) => {
    const rows = await c.get('db').select().from(cartTypes).where(isNull(cartTypes.deletedAt)).orderBy(asc(cartTypes.sortOrder), asc(cartTypes.nameEn));
    return c.json({ items: rows });
  });
  route(app, 'POST', '/api/cart-types', perm('carts.types.manage'), async (c) => {
    const input = await parseJson(c, cartTypeInputSchema);
    const [row] = await c.get('db').transaction(async (tx) => {
      const r = await tx.insert(cartTypes).values(input).returning();
      await audit(c, { action: 'cart_type.created', entityType: 'cart_type', entityId: r[0]!.id, after: { code: input.code } }, tx);
      return r;
    });
    return c.json({ item: row }, 201);
  });
  route(app, 'PATCH', '/api/cart-types/:id', perm('carts.types.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, cartTypeInputSchema.partial());
    const rows = await c.get('db').transaction(async (tx) => {
      const r = await tx.update(cartTypes).set(input).where(and(eq(cartTypes.id, id), isNull(cartTypes.deletedAt))).returning();
      if (r.length) await audit(c, { action: 'cart_type.updated', entityType: 'cart_type', entityId: id, metadata: { changed: Object.keys(input) } }, tx);
      return r;
    });
    if (!rows.length) throw notFound();
    return c.json({ item: rows[0] });
  });

  route(app, 'GET', '/api/cart-units', perm('carts.units.view'), async (c) => {
    const q = parseValue(z.object({ cartTypeId: z.uuid().optional(), status: z.enum(CART_UNIT_STATUSES).optional() }), c.req.query());
    const rows = await c
      .get('db')
      .select({ unit: cartUnits, typeAr: cartTypes.nameAr, typeEn: cartTypes.nameEn })
      .from(cartUnits)
      .innerJoin(cartTypes, eq(cartTypes.id, cartUnits.cartTypeId))
      .where(and(isNull(cartUnits.deletedAt), q.cartTypeId ? eq(cartUnits.cartTypeId, q.cartTypeId) : undefined, q.status ? eq(cartUnits.status, q.status) : undefined))
      .orderBy(asc(cartUnits.assetCode));
    return c.json({ items: rows.map((r) => ({ ...r.unit, cartType: { nameAr: r.typeAr, nameEn: r.typeEn } })) });
  });
  route(app, 'POST', '/api/cart-units', perm('carts.units.manage'), async (c) => {
    const input = await parseJson(c, cartUnitInputSchema);
    const db = c.get('db');
    const [type] = await db.select().from(cartTypes).where(and(eq(cartTypes.id, input.cartTypeId), isNull(cartTypes.deletedAt)));
    if (!type) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'cartTypeId', code: 'unknown' }]);
    const [row] = await db.transaction(async (tx) => {
      const r = await tx.insert(cartUnits).values({ ...input, serialNumber: input.serialNumber ?? null, purchaseDate: input.purchaseDate ?? null, purchaseCost: input.purchaseCost ?? null }).returning();
      await tx.insert(cartUnitStatusHistory).values({ cartUnitId: r[0]!.id, fromStatus: null, toStatus: 'available', reason: 'created', changedBy: c.get('auth').user.id });
      await audit(c, { action: 'cart_unit.created', entityType: 'cart_unit', entityId: r[0]!.id, after: { assetCode: input.assetCode } }, tx);
      return r;
    });
    return c.json({ item: row }, 201);
  });
  route(app, 'PATCH', '/api/cart-units/:id', perm('carts.units.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, cartUnitInputSchema.partial().omit({ cartTypeId: true }));
    const rows = await c.get('db').transaction(async (tx) => {
      const r = await tx.update(cartUnits).set(input).where(and(eq(cartUnits.id, id), isNull(cartUnits.deletedAt))).returning();
      if (r.length) await audit(c, { action: 'cart_unit.updated', entityType: 'cart_unit', entityId: id, metadata: { changed: Object.keys(input) } }, tx);
      return r;
    });
    if (!rows.length) throw notFound();
    return c.json({ item: rows[0] });
  });
  route(app, 'POST', '/api/cart-units/:id/status', perm('carts.units.change_status'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, cartUnitStatusSchema);
    const db = c.get('db');
    const result = await db.transaction(async (tx) => {
      const [unit] = await tx.select().from(cartUnits).where(and(eq(cartUnits.id, id), isNull(cartUnits.deletedAt))).for('update');
      if (!unit) throw notFound();
      if (unit.status === input.to) return unit;
      if (unitStatusTerminal.has(unit.status)) throw new ApiError(409, 'INVALID_TRANSITION', { from: unit.status, to: input.to });
      if (UNAVAILABLE_UNIT.includes(input.to)) {
        const [future] = await tx.select({ id: resourceReservations.id }).from(resourceReservations).where(and(eq(resourceReservations.resourceType, 'cart_unit'), eq(resourceReservations.resourceId, id), eq(resourceReservations.purpose, 'event'), inArray(resourceReservations.status, ['hold', 'confirmed']), gt(resourceReservations.endsAt, new Date())));
        if (future) throw new ApiError(409, 'CART_UNIT_UNAVAILABLE', { reason: 'future_reservations', reservationId: future.id });
      }
      const [u] = await tx.update(cartUnits).set({ status: input.to }).where(eq(cartUnits.id, id)).returning();
      await tx.insert(cartUnitStatusHistory).values({ cartUnitId: id, fromStatus: unit.status, toStatus: input.to, reason: input.reason, changedBy: c.get('auth').user.id });
      await audit(c, { action: 'cart_unit.status_changed', entityType: 'cart_unit', entityId: id, summary: input.reason, before: { status: unit.status }, after: { status: input.to } }, tx);
      return u!;
    });
    return c.json({ item: result });
  });
  route(app, 'GET', '/api/cart-units/:id/history', perm('carts.units.view'), async (c) => {
    const id = uuidParam(c, 'id');
    const rows = await c.get('db').select({ h: cartUnitStatusHistory, userName: users.fullName }).from(cartUnitStatusHistory).leftJoin(users, eq(users.id, cartUnitStatusHistory.changedBy)).where(eq(cartUnitStatusHistory.cartUnitId, id)).orderBy(desc(cartUnitStatusHistory.changedAt));
    return c.json({ items: rows.map((r) => ({ ...r.h, userName: r.userName })) });
  });

  // ───────────── Orders ─────────────
  route(app, 'GET', '/api/orders', perm('orders.view'), async (c) => {
    const db = c.get('db');
    const q = parseValue(orderListQuery, c.req.query());
    const conds: SQL[] = [];
    if (q.status === 'active') conds.push(sql`${orders.operationalStatus} NOT IN ('cancelled', 'operationally_closed')`);
    else if (q.status) conds.push(sql`${orders.operationalStatus}::text = ${q.status}`);
    if (q.customerId) conds.push(eq(orders.customerId, q.customerId));
    if (q.from) conds.push(gte(events.eventDate, q.from));
    if (q.to) conds.push(lte(events.eventDate, q.to));
    if (q.search) {
      const t = `%${q.search.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
      conds.push(or(ilike(orders.reference, t), ilike(customers.fullName, t), ilike(orders.venueName, t))!);
    }
    const where = conds.length ? and(...conds) : undefined;
    const [{ total }] = (await db.select({ total: count() }).from(orders).innerJoin(customers, eq(customers.id, orders.customerId)).innerJoin(events, eq(events.orderId, orders.id)).where(where)) as [{ total: number }];
    const rows = await db
      .select({ id: orders.id, reference: orders.reference, operationalStatus: orders.operationalStatus, financialStatus: orders.financialStatus, guestCount: orders.guestCount, venueName: orders.venueName, city: orders.city, customerName: customers.fullName, eventDate: events.eventDate, plannedServiceStartAt: events.plannedServiceStartAt, plannedServiceEndAt: events.plannedServiceEndAt, createdAt: orders.createdAt })
      .from(orders)
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .innerJoin(events, eq(events.orderId, orders.id))
      .where(where)
      .orderBy(asc(events.plannedServiceStartAt))
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize);
    // DJ-AUDIT-0009: financial status only with orders.view_financials.
    const showFinancials = hasPermission(c.get('auth').actor, 'orders.view_financials');
    const items = showFinancials ? rows : rows.map(({ financialStatus: _hidden, ...o }) => o);
    return c.json({ items, page: q.page, pageSize: q.pageSize, total });
  });

  route(app, 'GET', '/api/orders/:id', perm('orders.view'), async (c) => {
    return c.json({ order: await orderDto(c.get('db'), uuidParam(c, 'id'), c.get('auth').actor) });
  });

  route(app, 'POST', '/api/orders', perm('orders.create'), async (c) => {
    const input = await parseJson(c, createOrderSchema);
    const db = c.get('db');
    const order = await db.transaction((tx) => createOrderInTx(c, tx, input));
    return c.json({ order: await orderDto(db, order.id, c.get('auth').actor) }, 201);
  });

  route(app, 'PATCH', '/api/orders/:id', perm('orders.edit'), async (c) => {
    const input = await parseJson(c, updateOrderSchema);
    const db = c.get('db');
    const id = uuidParam(c, 'id');
    await db.transaction(async (tx) => {
      const order = await lockOrder(tx, id);
      assertVersion(order, input.rowVersion);
      if (!EDITABLE_STATUSES.includes(order.operationalStatus)) throw new ApiError(409, 'ORDER_NOT_EDITABLE', { status: order.operationalStatus });
      const { rowVersion: _rv, ...fields } = input;
      const patch: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(fields)) patch[k] = v ?? null;
      await tx.update(orders).set({ ...patch, rowVersion: order.rowVersion + 1 }).where(eq(orders.id, id));
      if (fields.transportationZoneId !== undefined) {
        // Travel time may change: refresh windows of active reservations (exclusion constraint re-validates).
        for (const r of await tx.select().from(resourceReservations).where(and(eq(resourceReservations.orderId, id), inArray(resourceReservations.status, ['hold', 'confirmed'])))) {
          if (!r.orderCartId) continue;
          const w = await blockedWindow(tx, r.orderCartId);
          await tx.update(resourceReservations).set({ startsAt: w.startsAt, endsAt: w.endsAt, updatedAt: new Date() }).where(eq(resourceReservations.id, r.id));
        }
      }
      await audit(c, { action: 'order.updated', entityType: 'order', entityId: id, metadata: { changed: Object.keys(fields), reference: order.reference } }, tx);
    });
    return c.json({ order: await orderDto(db, id, c.get('auth').actor) });
  });

  route(app, 'PUT', '/api/orders/:id/carts', perm('orders.edit'), async (c) => {
    const input = await parseJson(c, setOrderCartsSchema.extend({ carts: z.array(setOrderCartsSchema.shape.carts.element.extend({ id: z.uuid().optional() })).max(20) }));
    const db = c.get('db');
    const id = uuidParam(c, 'id');
    await db.transaction(async (tx) => {
      const order = await lockOrder(tx, id);
      assertVersion(order, input.rowVersion);
      if (!EDITABLE_STATUSES.includes(order.operationalStatus)) throw new ApiError(409, 'ORDER_NOT_EDITABLE', { status: order.operationalStatus });
      const resolved = await resolveCarts(tx, input.carts);
      const existing = await tx.select().from(orderCarts).where(eq(orderCarts.orderId, id));
      const keep = new Set(input.carts.map((x) => x.id).filter(Boolean));
      const actorId = c.get('auth').user.id;
      for (const ex of existing.filter((e) => !keep.has(e.id))) {
        await releaseOrderReservations(tx, id, actorId, 'cart removed from order', [ex.id]);
        // Keep reservation history on the order, detach it from the deleted cart line.
        await tx.update(resourceReservations).set({ orderCartId: null }).where(eq(resourceReservations.orderCartId, ex.id));
        await tx.delete(orderCarts).where(eq(orderCarts.id, ex.id));
      }
      for (const [i, { cart, type }] of resolved.entries()) {
        const values = { cartTypeId: type.id, cartUnitId: cart.cartUnitId ?? null, serviceMinutes: cart.serviceMinutes ?? type.defaultServiceMinutes, extraHours: cart.extraHours, staffCount: cart.staffCount ?? type.defaultStaffCount, equipmentNotes: cart.equipmentNotes ?? null, transportationNotes: cart.transportationNotes ?? null, notes: cart.notes ?? null, sortOrder: i };
        const prev = cart.id ? existing.find((e) => e.id === cart.id) : undefined;
        if (cart.id && !prev) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'carts.id', code: 'not_in_order' }]);
        if (prev) {
          if (prev.cartUnitId !== values.cartUnitId || prev.cartTypeId !== values.cartTypeId) await releaseOrderReservations(tx, id, actorId, 'cart unit changed', [prev.id]);
          await tx.update(orderCarts).set(values).where(eq(orderCarts.id, prev.id));
          if (prev.cartUnitId === values.cartUnitId && prev.extraHours !== values.extraHours) {
            for (const r of await tx.select().from(resourceReservations).where(and(eq(resourceReservations.orderCartId, prev.id), inArray(resourceReservations.status, ['hold', 'confirmed'])))) {
              const w = await blockedWindow(tx, prev.id);
              await tx.update(resourceReservations).set({ startsAt: w.startsAt, endsAt: w.endsAt, updatedAt: new Date() }).where(eq(resourceReservations.id, r.id));
            }
          }
        } else {
          await tx.insert(orderCarts).values({ ...values, orderId: id });
        }
      }
      await tx.update(orders).set({ rowVersion: order.rowVersion + 1 }).where(eq(orders.id, id));
      await audit(c, { action: 'order.carts_changed', entityType: 'order', entityId: id, metadata: { reference: order.reference, carts: input.carts.length } }, tx);
    });
    return c.json({ order: await orderDto(db, id, c.get('auth').actor) });
  });

  route(app, 'POST', '/api/orders/:id/reschedule', perm('orders.reschedule'), async (c) => {
    const input = await parseJson(c, rescheduleOrderSchema);
    const db = c.get('db');
    const id = uuidParam(c, 'id');
    await db.transaction(async (tx) => {
      const order = await lockOrder(tx, id);
      assertVersion(order, input.rowVersion);
      if (!RESCHEDULABLE.includes(order.operationalStatus)) throw new ApiError(409, 'ORDER_NOT_EDITABLE', { status: order.operationalStatus });
      const [before] = await tx.select().from(events).where(eq(events.orderId, id));
      const e = input.event;
      await tx
        .update(events)
        .set({
          eventDate: e.eventDate,
          plannedServiceStartAt: new Date(e.plannedServiceStartAt),
          plannedServiceEndAt: new Date(e.plannedServiceEndAt),
          plannedSetupStartAt: e.plannedSetupStartAt ? new Date(e.plannedSetupStartAt) : null,
          plannedDepartureAt: e.plannedDepartureAt ? new Date(e.plannedDepartureAt) : null,
          plannedReturnAt: e.plannedReturnAt ? new Date(e.plannedReturnAt) : null,
        })
        .where(eq(events.orderId, id));
      await expireHolds(tx);
      for (const r of await tx.select().from(resourceReservations).where(and(eq(resourceReservations.orderId, id), inArray(resourceReservations.status, ['hold', 'confirmed'])))) {
        if (!r.orderCartId) continue;
        const w = await blockedWindow(tx, r.orderCartId);
        // A clash with another booking raises the exclusion constraint → whole reschedule rolls back (409 RESOURCE_CONFLICT).
        await tx.update(resourceReservations).set({ startsAt: w.startsAt, endsAt: w.endsAt, updatedAt: new Date() }).where(eq(resourceReservations.id, r.id));
      }
      await tx.update(orders).set({ rowVersion: order.rowVersion + 1 }).where(eq(orders.id, id));
      await audit(c, { action: 'order.rescheduled', entityType: 'order', entityId: id, summary: input.reason, before: { eventDate: before!.eventDate, start: before!.plannedServiceStartAt, end: before!.plannedServiceEndAt }, after: { eventDate: e.eventDate, start: e.plannedServiceStartAt, end: e.plannedServiceEndAt }, metadata: { reference: order.reference } }, tx);
    });
    return c.json({ order: await orderDto(db, id, c.get('auth').actor) });
  });

  route(app, 'POST', '/api/orders/:id/transition', perm('orders.transition'), async (c) => {
    const input = await parseJson(c, transitionOrderSchema);
    const db = c.get('db');
    const id = uuidParam(c, 'id');
    await db.transaction((tx) => transitionOrder(c, tx, id, input.to, { reason: input.reason, notes: input.notes }));
    return c.json({ order: await orderDto(db, id, c.get('auth').actor) });
  });

  /** Reopen an awaiting/accepted order for a revised quotation (material change → new acceptance, spec §16). */
  route(app, 'POST', '/api/orders/:id/revise', perm('quotations.revise'), async (c) => {
    const { reason } = await parseJson(c, reasonSchema);
    const db = c.get('db');
    const id = uuidParam(c, 'id');
    await db.transaction((tx) => transitionOrder(c, tx, id, 'quotation_prepared', { reason }));
    return c.json({ order: await orderDto(db, id, c.get('auth').actor) });
  });

  route(app, 'POST', '/api/orders/:id/cancel', perm('orders.cancel'), async (c) => {
    const { reason } = await parseJson(c, reasonSchema);
    const db = c.get('db');
    const id = uuidParam(c, 'id');
    await db.transaction((tx) => transitionOrder(c, tx, id, 'cancelled', { reason }));
    return c.json({ order: await orderDto(db, id, c.get('auth').actor) });
  });

  // ───────────── Reservations, availability, calendar ─────────────
  route(app, 'POST', '/api/orders/:id/hold', perm('reservations.create'), async (c) => {
    const db = c.get('db');
    const id = uuidParam(c, 'id');
    const created = await db.transaction(async (tx) => {
      const order = await lockOrder(tx, id);
      if (!RESCHEDULABLE.includes(order.operationalStatus)) throw new ApiError(409, 'ORDER_NOT_EDITABLE', { status: order.operationalStatus });
      const ids = await holdOrderCarts(c, tx, id);
      if (ids.length) await audit(c, { action: 'reservation.held', entityType: 'order', entityId: id, metadata: { reservations: ids, reference: order.reference } }, tx);
      return ids;
    });
    return c.json({ created, order: await orderDto(db, id, c.get('auth').actor) });
  });

  route(app, 'POST', '/api/reservations', perm('reservations.create'), async (c) => {
    const input = await parseJson(c, manualReservationSchema);
    const db = c.get('db');
    if (input.resourceType === 'cart_unit') {
      const [u] = await db.select({ id: cartUnits.id }).from(cartUnits).where(and(eq(cartUnits.id, input.resourceId), isNull(cartUnits.deletedAt)));
      if (!u) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'resourceId', code: 'unknown' }]);
    }
    const [row] = await db.transaction(async (tx) => {
      await expireHolds(tx);
      const r = await tx.insert(resourceReservations).values({ resourceType: input.resourceType, resourceId: input.resourceId, purpose: input.purpose, status: 'confirmed', startsAt: new Date(input.startsAt), endsAt: new Date(input.endsAt), notes: input.notes ?? null, createdBy: c.get('auth').user.id }).returning();
      await audit(c, { action: 'reservation.blocked', entityType: 'reservation', entityId: r[0]!.id, after: { resourceType: input.resourceType, resourceId: input.resourceId, purpose: input.purpose, startsAt: input.startsAt, endsAt: input.endsAt } }, tx);
      return r;
    });
    return c.json({ reservation: row }, 201);
  });

  route(app, 'POST', '/api/reservations/:id/release', perm('reservations.release'), async (c) => {
    const { reason } = await parseJson(c, reasonSchema);
    const db = c.get('db');
    const id = uuidParam(c, 'id');
    const [row] = await db.transaction(async (tx) => {
      const [r] = await tx.select().from(resourceReservations).where(eq(resourceReservations.id, id)).for('update');
      if (!r) throw notFound();
      if (r.status !== 'hold' && r.status !== 'confirmed') return [r];
      const u = await tx.update(resourceReservations).set({ status: 'released', releasedAt: new Date(), releasedBy: c.get('auth').user.id, releaseReason: reason, updatedAt: new Date() }).where(eq(resourceReservations.id, id)).returning();
      await audit(c, { action: 'reservation.released', entityType: 'reservation', entityId: id, summary: reason, metadata: { orderId: r.orderId } }, tx);
      return u;
    });
    return c.json({ reservation: row });
  });

  route(app, 'POST', '/api/reservations/:id/confirm', perm('reservations.create'), async (c) => {
    const db = c.get('db');
    const id = uuidParam(c, 'id');
    const [row] = await db.transaction(async (tx) => {
      await expireHolds(tx);
      const [r] = await tx.select().from(resourceReservations).where(eq(resourceReservations.id, id)).for('update');
      if (!r) throw notFound();
      if (r.status === 'confirmed') return [r];
      if (r.status !== 'hold') throw new ApiError(409, 'RESERVATION_NOT_CONFIRMABLE', { status: r.status });
      if (r.orderId) {
        const [o] = await tx.select({ s: orders.operationalStatus }).from(orders).where(eq(orders.id, r.orderId));
        // A booking is confirmed only after the customer accepted the quotation (spec §10 step 6).
        if (!o || !['confirmed', 'scheduled'].includes(o.s)) throw new ApiError(409, 'RESERVATION_NOT_CONFIRMABLE', { orderStatus: o?.s });
      }
      const u = await tx.update(resourceReservations).set({ status: 'confirmed', holdExpiresAt: null, updatedAt: new Date() }).where(eq(resourceReservations.id, id)).returning();
      await audit(c, { action: 'reservation.confirmed', entityType: 'reservation', entityId: id, metadata: { orderId: r.orderId } }, tx);
      return u;
    });
    return c.json({ reservation: row });
  });

  route(app, 'GET', '/api/reservations', perm('reservations.view'), async (c) => {
    const db = c.get('db');
    const q = parseValue(z.object({ from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional(), resourceType: z.enum(['cart_unit', 'vehicle', 'employee', 'equipment']).optional(), resourceId: z.uuid().optional(), orderId: z.uuid().optional(), active: z.enum(['true']).optional() }), c.req.query());
    await expireHolds(db);
    const rows = await db
      .select()
      .from(resourceReservations)
      .where(
        and(
          q.from ? gt(resourceReservations.endsAt, new Date(q.from)) : undefined,
          q.to ? lt(resourceReservations.startsAt, new Date(q.to)) : undefined,
          q.resourceType ? eq(resourceReservations.resourceType, q.resourceType) : undefined,
          q.resourceId ? eq(resourceReservations.resourceId, q.resourceId) : undefined,
          q.orderId ? eq(resourceReservations.orderId, q.orderId) : undefined,
          q.active ? inArray(resourceReservations.status, ['hold', 'confirmed']) : undefined,
        ),
      )
      .orderBy(asc(resourceReservations.startsAt))
      .limit(500);
    return c.json({ items: rows });
  });

  route(app, 'GET', '/api/availability', perm('reservations.view'), async (c) => {
    const db = c.get('db');
    const q = parseValue(z.object({ cartTypeId: z.uuid(), from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }), excludeOrderId: z.uuid().optional() }), c.req.query());
    await expireHolds(db);
    const units = await db.select().from(cartUnits).where(and(eq(cartUnits.cartTypeId, q.cartTypeId), isNull(cartUnits.deletedAt), ne(cartUnits.status, 'retired')));
    const busy = units.length
      ? await db
          .select({ resourceId: resourceReservations.resourceId, status: resourceReservations.status, purpose: resourceReservations.purpose, orderId: resourceReservations.orderId })
          .from(resourceReservations)
          .where(and(eq(resourceReservations.resourceType, 'cart_unit'), inArray(resourceReservations.resourceId, units.map((u) => u.id)), inArray(resourceReservations.status, ['hold', 'confirmed']), lt(resourceReservations.startsAt, new Date(q.to)), gt(resourceReservations.endsAt, new Date(q.from)), q.excludeOrderId ? or(isNull(resourceReservations.orderId), ne(resourceReservations.orderId, q.excludeOrderId)) : undefined))
      : [];
    return c.json({
      items: units.map((u) => {
        const conflicts = busy.filter((b) => b.resourceId === u.id);
        return { id: u.id, assetCode: u.assetCode, status: u.status, available: !conflicts.length && !UNAVAILABLE_UNIT.includes(u.status) && u.status !== 'under_maintenance', conflicts };
      }),
    });
  });

  route(app, 'GET', '/api/calendar', perm('calendar.view'), async (c) => {
    const db = c.get('db');
    const q = parseValue(dateRangeSchema, c.req.query());
    const from = new Date(q.from);
    const to = new Date(q.to);
    await expireHolds(db);
    const evs = await db
      .select({ orderId: orders.id, reference: orders.reference, status: orders.operationalStatus, customerName: customers.fullName, venueName: orders.venueName, city: orders.city, start: events.plannedServiceStartAt, end: events.plannedServiceEndAt, eventDate: events.eventDate })
      .from(events)
      .innerJoin(orders, eq(orders.id, events.orderId))
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .where(and(lt(events.plannedServiceStartAt, to), gt(events.plannedServiceEndAt, from), ne(orders.operationalStatus, 'cancelled')))
      .orderBy(asc(events.plannedServiceStartAt));
    const res = await db
      .select({ r: resourceReservations, unitCode: cartUnits.assetCode })
      .from(resourceReservations)
      .leftJoin(cartUnits, and(eq(resourceReservations.resourceType, 'cart_unit'), eq(cartUnits.id, resourceReservations.resourceId)))
      .where(and(lt(resourceReservations.startsAt, to), gt(resourceReservations.endsAt, from), inArray(resourceReservations.status, ['hold', 'confirmed'])))
      .orderBy(asc(resourceReservations.startsAt));
    return c.json({ events: evs, reservations: res.map((x) => ({ ...x.r, resourceLabel: x.unitCode })) });
  });
}
