/**
 * Daily operations: calendar cart availability, supplies per event (from guest count), and WhatsApp "send again".
 * Every route has its own permission key (catalog v11) and is enforced here, server-side.
 */
import {
  cartTypes,
  cartUnits,
  checklistInstanceItems,
  checklistInstances,
  checklistTemplates,
  checklistTemplateVersions,
  customers,
  notificationDeliveries,
  orderCarts,
  orders,
  resourceReservations,
  supplyRules,
} from '@dj/db';
import { businessDate, computeSupplies, dailyCartAvailability, dateRangeSchema, reasonSchema, supplyRuleSchema, supplyRuleUpdateSchema, whatsappResendSchema, type SupplyRule } from '@dj/shared';
import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, ne, sql } from 'drizzle-orm';
import type { Hono } from 'hono';
import type { AppEnv } from '../env';
import { audit } from '../lib/audit';
import { ApiError, notFound, parseJson, parseValue, uuidParam } from '../lib/errors';
import { perm, route } from '../lib/registry';
import { expireHolds } from '../lib/reservations';
import { toWhatsAppNumber } from '../lib/whatsapp';
import { attemptDelivery, scheduleRetry } from '../lib/whatsapp-delivery';

/** System template that holds every event's generated supplies checklist (inactive: never copied by "generate"). */
const SUPPLIES_TEMPLATE_CODE = 'SYS_SUPPLIES';
const SUPPLIES_ALLOWED = ['confirmed', 'scheduled', 'preparing', 'ready_for_departure'];

function addDay(ymd: string) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

const toRule = (r: typeof supplyRules.$inferSelect): SupplyRule => ({ id: r.id, cartTypeId: r.cartTypeId, nameAr: r.nameAr, nameEn: r.nameEn, unitAr: r.unitAr, unitEn: r.unitEn, quantity: String(Number(r.quantity)), perGuests: r.perGuests, extraPercent: r.extraPercent, minQuantity: String(Number(r.minQuantity)), sortOrder: r.sortOrder });

export function registerDailyOpsRoutes(app: Hono<AppEnv>) {
  // ───────────── Calendar: free / booked carts per day and type ─────────────
  route(app, 'GET', '/api/calendar/cart-availability', perm('calendar.availability.view'), async (c) => {
    const db = c.get('db');
    const q = parseValue(dateRangeSchema, c.req.query());
    const from = new Date(q.from);
    const to = new Date(q.to);
    await expireHolds(db);
    const days: string[] = [];
    for (let d = businessDate(from), last = businessDate(new Date(to.getTime() - 1)); d <= last && days.length < 63; d = addDay(d)) days.push(d);
    const types = await db.select({ id: cartTypes.id, code: cartTypes.code, nameAr: cartTypes.nameAr, nameEn: cartTypes.nameEn }).from(cartTypes).where(isNull(cartTypes.deletedAt)).orderBy(asc(cartTypes.code));
    const units = await db.select({ id: cartUnits.id, cartTypeId: cartUnits.cartTypeId, status: cartUnits.status }).from(cartUnits).where(and(isNull(cartUnits.deletedAt), ne(cartUnits.status, 'retired')));
    const res = units.length
      ? await db
          .select({ resourceId: resourceReservations.resourceId, startsAt: resourceReservations.startsAt, endsAt: resourceReservations.endsAt })
          .from(resourceReservations)
          .where(and(eq(resourceReservations.resourceType, 'cart_unit'), inArray(resourceReservations.status, ['hold', 'confirmed']), lt(resourceReservations.startsAt, to), gt(resourceReservations.endsAt, from)))
      : [];
    const byDay = dailyCartAvailability(days, units.map((u) => ({ id: u.id, cartTypeId: u.cartTypeId, bookable: u.status !== 'out_of_service' && u.status !== 'under_maintenance' })), res);
    return c.json({ cartTypes: types.filter((t) => units.some((u) => u.cartTypeId === t.id)), days: byDay });
  });

  // ───────────── Supplies rules (guest count → quantities) ─────────────
  route(app, 'GET', '/api/supply-rules', perm('events.supplies.rules.manage'), async (c) => {
    const rows = await c.get('db').select({ r: supplyRules, typeAr: cartTypes.nameAr, typeEn: cartTypes.nameEn }).from(supplyRules).leftJoin(cartTypes, eq(cartTypes.id, supplyRules.cartTypeId)).where(isNull(supplyRules.deletedAt)).orderBy(asc(supplyRules.sortOrder), asc(supplyRules.nameEn));
    return c.json({ items: rows.map((x) => ({ ...x.r, cartType: x.r.cartTypeId ? { nameAr: x.typeAr, nameEn: x.typeEn } : null })) });
  });
  route(app, 'POST', '/api/supply-rules', perm('events.supplies.rules.manage'), async (c) => {
    const input = await parseJson(c, supplyRuleSchema);
    const db = c.get('db');
    const row = await db.transaction(async (tx) => {
      const [r] = await tx.insert(supplyRules).values({ ...input, createdBy: c.get('auth').user.id }).returning();
      await audit(c, { action: 'supply_rule.created', entityType: 'supply_rule', entityId: r!.id, after: input }, tx);
      return r!;
    });
    return c.json({ item: row }, 201);
  });
  route(app, 'PATCH', '/api/supply-rules/:id', perm('events.supplies.rules.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const { reason, ...patch } = await parseJson(c, supplyRuleUpdateSchema);
    const row = await c.get('db').transaction(async (tx) => {
      const [before] = await tx.select().from(supplyRules).where(and(eq(supplyRules.id, id), isNull(supplyRules.deletedAt))).for('update');
      if (!before) throw notFound();
      const [r] = await tx.update(supplyRules).set({ ...patch, updatedAt: new Date() }).where(eq(supplyRules.id, id)).returning();
      await audit(c, { action: 'supply_rule.updated', entityType: 'supply_rule', entityId: id, summary: reason, before, after: patch }, tx);
      return r!;
    });
    return c.json({ item: row });
  });
  route(app, 'POST', '/api/supply-rules/:id/delete', perm('events.supplies.rules.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const { reason } = await parseJson(c, reasonSchema);
    await c.get('db').transaction(async (tx) => {
      const [r] = await tx.update(supplyRules).set({ deletedAt: new Date(), isActive: false, updatedAt: new Date() }).where(and(eq(supplyRules.id, id), isNull(supplyRules.deletedAt))).returning();
      if (!r) throw notFound();
      await audit(c, { action: 'supply_rule.deleted', entityType: 'supply_rule', entityId: id, summary: reason }, tx); // soft delete only
    });
    return c.json({ ok: true });
  });

  // ───────────── Supplies for one event ─────────────
  async function suppliesFor(db: AppEnv['Variables']['db'], orderId: string) {
    const [o] = await db.select({ id: orders.id, guestCount: orders.guestCount, status: orders.operationalStatus }).from(orders).where(eq(orders.id, orderId));
    if (!o) throw notFound();
    const typeIds = (await db.select({ id: orderCarts.cartTypeId }).from(orderCarts).where(eq(orderCarts.orderId, orderId))).map((r) => r.id);
    const rules = await db.select().from(supplyRules).where(and(isNull(supplyRules.deletedAt), eq(supplyRules.isActive, true)));
    return { order: o, items: computeSupplies(o.guestCount, rules.map(toRule), typeIds) };
  }

  route(app, 'GET', '/api/events/:orderId/supplies', perm('events.supplies.view'), async (c) => {
    const db = c.get('db');
    const orderId = uuidParam(c, 'orderId');
    const { order, items } = await suppliesFor(db, orderId);
    const [inst] = await db.select({ id: checklistInstances.id, createdAt: checklistInstances.createdAt }).from(checklistInstances).innerJoin(checklistTemplateVersions, eq(checklistTemplateVersions.id, checklistInstances.templateVersionId)).innerJoin(checklistTemplates, eq(checklistTemplates.id, checklistTemplateVersions.templateId)).where(and(eq(checklistInstances.orderId, orderId), eq(checklistTemplates.code, SUPPLIES_TEMPLATE_CODE)));
    return c.json({ guestCount: order.guestCount, items, checklistId: inst?.id ?? null });
  });

  route(app, 'POST', '/api/events/:orderId/supplies/checklist', perm('events.supplies.generate'), async (c) => {
    const orderId = uuidParam(c, 'orderId');
    const db = c.get('db');
    const result = await db.transaction(async (tx) => {
      const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
      if (!o) throw notFound();
      if (!SUPPLIES_ALLOWED.includes(o.operationalStatus)) throw new ApiError(409, 'STAGE_NOT_ALLOWED', { status: o.operationalStatus });
      if (!o.guestCount) throw new ApiError(409, 'GUEST_COUNT_REQUIRED');
      const { items } = await suppliesFor(tx as unknown as AppEnv['Variables']['db'], orderId);
      if (!items.length) throw new ApiError(409, 'NO_SUPPLY_RULES');

      // The system template (created once, inactive so the normal checklist generation never copies it).
      let [tpl] = await tx.select().from(checklistTemplates).where(eq(checklistTemplates.code, SUPPLIES_TEMPLATE_CODE));
      if (!tpl) [tpl] = await tx.insert(checklistTemplates).values({ code: SUPPLIES_TEMPLATE_CODE, stage: 'preparation', nameAr: 'المستلزمات حسب عدد الضيوف', nameEn: 'Supplies by guest count', isActive: false }).onConflictDoNothing().returning();
      if (!tpl) [tpl] = await tx.select().from(checklistTemplates).where(eq(checklistTemplates.code, SUPPLIES_TEMPLATE_CODE));
      let [ver] = await tx.select().from(checklistTemplateVersions).where(and(eq(checklistTemplateVersions.templateId, tpl!.id), eq(checklistTemplateVersions.isActive, true)));
      if (!ver) [ver] = await tx.insert(checklistTemplateVersions).values({ templateId: tpl!.id, version: 1, isActive: true }).returning();

      let [inst] = await tx.insert(checklistInstances).values({ orderId, templateVersionId: ver!.id, stage: 'preparation' }).onConflictDoNothing().returning();
      let replaced = 0;
      if (!inst) {
        [inst] = await tx.select().from(checklistInstances).where(and(eq(checklistInstances.orderId, orderId), eq(checklistInstances.templateVersionId, ver!.id))).for('update');
        const done = await tx.select({ id: checklistInstanceItems.id }).from(checklistInstanceItems).where(and(eq(checklistInstanceItems.instanceId, inst!.id), isNotNull(checklistInstanceItems.completedAt)));
        if (done.length) throw new ApiError(409, 'SUPPLIES_CHECKLIST_STARTED'); // ticked items are never overwritten
        replaced = (await tx.delete(checklistInstanceItems).where(eq(checklistInstanceItems.instanceId, inst!.id)).returning({ id: checklistInstanceItems.id })).length;
      }
      await tx.insert(checklistInstanceItems).values(
        items.map((it, i) => ({ instanceId: inst!.id, sortOrder: i, labelAr: `${it.nameAr}: ${it.quantity} ${it.unitAr}`, labelEn: `${it.nameEn}: ${it.quantity} ${it.unitEn}`, itemType: 'checkbox' as const, isMandatory: true })),
      );
      await tx.update(checklistInstances).set({ status: 'open', completedAt: null, updatedAt: new Date() }).where(eq(checklistInstances.id, inst!.id));
      await audit(c, { action: replaced ? 'event.supplies_checklist_refreshed' : 'event.supplies_checklist_created', entityType: 'order', entityId: orderId, metadata: { guestCount: o.guestCount, items: items.length, replaced } }, tx);
      return { checklistId: inst!.id, items: items.length, refreshed: replaced > 0 };
    });
    return c.json(result, 201);
  });

  // ───────────── WhatsApp: send a dead-lettered message again ─────────────
  route(app, 'POST', '/api/notification-deliveries/:id/resend', perm('notifications.whatsapp.resend'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, whatsappResendSchema);
    const db = c.get('db');
    const key = `wa-resend:${input.idempotencyKey}`;
    const [dupe] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.idempotencyKey, key));
    if (dupe) return c.json({ delivery: dupe, replay: true });

    const [orig] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, id));
    if (!orig || orig.channel !== 'whatsapp') throw notFound();
    // Only a DEAD-LETTERED delivery (failed, no further attempt scheduled) can be sent again.
    if (orig.status !== 'failed' || orig.nextAttemptAt !== null) throw new ApiError(409, 'DELIVERY_NOT_DEAD_LETTERED', { status: orig.status });
    const [open] = await db
      .select({ id: notificationDeliveries.id })
      .from(notificationDeliveries)
      .where(and(sql`${notificationDeliveries.payload}->>'resendOf' = ${id}`, sql`(${notificationDeliveries.status} IN ('queued', 'submitted', 'delivered', 'read') OR (${notificationDeliveries.status} = 'failed' AND ${notificationDeliveries.nextAttemptAt} IS NOT NULL))`));
    if (open) throw new ApiError(409, 'ALREADY_RESENT', { deliveryId: open.id });

    // Consent and phone are taken from the customer NOW (they may have changed since the first attempt).
    const [cust] = orig.customerId ? await db.select().from(customers).where(eq(customers.id, orig.customerId)) : [];
    if (!cust) throw notFound();
    if (!cust.whatsappConsent) throw new ApiError(409, 'WHATSAPP_CONSENT_REQUIRED');
    const to = toWhatsAppNumber(cust.phonePrimary ?? '');
    if (!to) throw new ApiError(400, 'NO_PHONE');
    const provider = c.get('whatsapp');
    if (!provider) throw new ApiError(409, 'WHATSAPP_NOT_CONFIGURED');

    const actorUserId = c.get('auth').user.id;
    const body = String((orig.payload as { body?: unknown } | null)?.body ?? '');
    const now = new Date();
    const [d] = await db
      .insert(notificationDeliveries)
      .values({ channel: 'whatsapp', customerId: cust.id, recipient: to, templateId: orig.templateId, payload: { ...(orig.payload as object | null), body, resendOf: id }, status: 'queued', attempts: 0, nextAttemptAt: now, idempotencyKey: key, createdBy: actorUserId })
      .returning();
    await audit(c, { action: 'whatsapp.resend_requested', entityType: 'notification_delivery', entityId: id, summary: input.reason, metadata: { newDeliveryId: d!.id, customerId: cust.id } });
    const r = await attemptDelivery(db, provider, d!.id, now, { actorUserId });
    if (r.outcome === 'retry') await scheduleRetry(c.get('whatsappQueue'), d!.id, r.delaySeconds);
    const [u] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, d!.id));
    return c.json({ delivery: u, sent: r.outcome === 'submitted' }, r.outcome === 'submitted' ? 200 : 202);
  });
}
