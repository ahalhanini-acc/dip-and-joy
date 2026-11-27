import type { Database } from '@dj/db';
import {
  approvalRequests,
  cartTypes,
  communicationLogs,
  customers,
  eventTypes,
  events,
  orderCartPackages,
  orderCarts,
  orderItems,
  orders,
  packageVersionItems,
  packageVersions,
  packages,
  products,
  quotationLines,
  quotationVersions,
  quotations,
  rateLimitBuckets,
  resourceReservations,
  taxRates,
  transportationZones,
  units,
  users,
} from '@dj/db';
import {
  EDITABLE_STATUSES,
  PricingError,
  additionalItemSchema,
  adjustItemSchema,
  calculatePrice,
  decisionSchema,
  hasPermission,
  parseMoney,
  percentLessThan,
  publicDecisionSchema,
  quotationBuildSchema,
  randomToken,
  setCartPackagesSchema,
  sha256Hex,
  toDecimalString,
  type PricingInput,
} from '@dj/shared';
import { and, asc, desc, eq, inArray, max, ne, sql } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import type { AppEnv } from '../env';
import { audit } from '../lib/audit';
import { computeCosting, recalculateOrderItems } from '../lib/costing';
import { ApiError, forbidden, notFound, parseJson, uuidParam } from '../lib/errors';
import { lockOrder, registerPrerequisite, transitionOrder } from '../lib/order-workflow';
import { PUBLIC, perm, route } from '../lib/registry';
import { blockedWindow, expireHolds } from '../lib/reservations';
import { nextNumber } from '../lib/sequences';
import { getSettings } from '../lib/settings';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
const s = toDecimalString;

// ───────────── Workflow prerequisites provided by this module ─────────────
async function latestVersion(tx: Pick<Database, 'select'>, orderId: string) {
  const [v] = await tx.select({ v: quotationVersions }).from(quotationVersions).innerJoin(quotations, eq(quotations.id, quotationVersions.quotationId)).where(eq(quotations.orderId, orderId)).orderBy(desc(quotationVersions.createdAt)).limit(1);
  return v?.v ?? null;
}
registerPrerequisite('quotation_version_exists', async (tx, order) => {
  const v = await latestVersion(tx, order.id);
  return !!v && (v.status === 'draft' || v.status === 'sent');
});
registerPrerequisite('quotation_sent', async (tx, order) => (await latestVersion(tx, order.id))?.status === 'sent');
registerPrerequisite('quotation_accepted', async (tx, order) => (await latestVersion(tx, order.id))?.status === 'accepted');

async function pendingApprovals(tx: Pick<Database, 'select'>, versionId: string) {
  return tx.select().from(approvalRequests).where(and(eq(approvalRequests.entityType, 'quotation_version'), eq(approvalRequests.entityId, versionId)));
}

/** Simple fixed-window rate limit for public endpoints (per IP + scope). */
async function rateLimit(c: Context<AppEnv>, scope: string, maxHits: number, windowSeconds: number) {
  const ip = c.get('ip') ?? 'unknown';
  const now = Date.now();
  const windowStart = new Date(now - (now % (windowSeconds * 1000)));
  const [row] = await c
    .get('db')
    .insert(rateLimitBuckets)
    .values({ bucketKey: `${scope}:${ip}`, windowStart, count: 1 })
    .onConflictDoUpdate({ target: [rateLimitBuckets.bucketKey, rateLimitBuckets.windowStart], set: { count: sql`${rateLimitBuckets.count} + 1` } })
    .returning({ count: rateLimitBuckets.count });
  if (row!.count > maxHits) throw new ApiError(429, 'RATE_LIMITED');
}

/** Public-safe content: names, event details, lines and totals — NEVER costs or margins (spec §16). */
async function buildContentSnapshot(tx: Tx, orderId: string, number: string, version: number, priced: ReturnType<typeof calculatePrice>, taxRatePercent: string, opts: { pricesIncludeTax: boolean; termsAr?: string; termsEn?: string; validUntil: Date }) {
  const settings = await getSettings(tx as unknown as Database);
  const [row] = await tx.select({ o: orders, cu: customers, ev: events, etAr: eventTypes.nameAr, etEn: eventTypes.nameEn }).from(orders).innerJoin(customers, eq(customers.id, orders.customerId)).innerJoin(events, eq(events.orderId, orders.id)).leftJoin(eventTypes, eq(eventTypes.id, orders.eventTypeId)).where(eq(orders.id, orderId));
  const carts = await tx.select({ oc: orderCarts, ct: cartTypes }).from(orderCarts).innerJoin(cartTypes, eq(cartTypes.id, orderCarts.cartTypeId)).where(eq(orderCarts.orderId, orderId));
  const cartData = [];
  for (const { oc, ct } of carts) {
    const pk = await tx.select({ pv: packageVersions, p: packages }).from(orderCartPackages).innerJoin(packageVersions, eq(packageVersions.id, orderCartPackages.packageVersionId)).innerJoin(packages, eq(packages.id, packageVersions.packageId)).where(eq(orderCartPackages.orderCartId, oc.id));
    const pkgs = [];
    for (const { pv, p } of pk) {
      const items = await tx.select({ i: packageVersionItems, nameAr: products.nameAr, nameEn: products.nameEn }).from(packageVersionItems).leftJoin(products, eq(products.id, packageVersionItems.productId)).where(eq(packageVersionItems.packageVersionId, pv.id));
      pkgs.push({ nameAr: p.nameAr, nameEn: p.nameEn, items: items.filter((x) => x.nameAr).map((x) => ({ nameAr: x.nameAr, nameEn: x.nameEn })) });
    }
    cartData.push({ typeAr: ct.nameAr, typeEn: ct.nameEn, serviceMinutes: oc.serviceMinutes, extraHours: oc.extraHours, packages: pkgs });
  }
  return {
    company: { nameAr: settings['company.name_ar'], nameEn: settings['company.name_en'], phone: settings['company.phone'], email: settings['company.email'] },
    number,
    version,
    issuedAt: new Date().toISOString(),
    validUntil: opts.validUntil.toISOString(),
    customer: { name: row!.cu.fullName, companyName: row!.cu.companyName },
    event: { date: row!.ev.eventDate, start: row!.ev.plannedServiceStartAt, end: row!.ev.plannedServiceEndAt, venue: row!.o.venueName, city: row!.o.city, area: row!.o.area, guests: row!.o.guestCount, eventTypeAr: row!.etAr, eventTypeEn: row!.etEn },
    carts: cartData,
    lines: priced.lines.map((l) => ({ kind: l.kind, labelAr: l.labelAr, labelEn: l.labelEn, quantity: l.quantity, unitPrice: s(l.unitPrice), total: s(l.total) })),
    subtotal: s(priced.subtotal),
    discountAmount: s(priced.discountAmount),
    taxRatePercent,
    taxAmount: s(priced.taxAmount),
    total: s(priced.total),
    deposit: s(priced.deposit),
    pricesIncludeTax: opts.pricesIncludeTax,
    termsAr: opts.termsAr ?? settings['quotation.terms_ar'],
    termsEn: opts.termsEn ?? settings['quotation.terms_en'],
  };
}

function versionDto(v: typeof quotationVersions.$inferSelect, c: Context<AppEnv>, approvals: (typeof approvalRequests.$inferSelect)[] = []) {
  const actor = c.get('auth').actor;
  const showCost = hasPermission(actor, 'pricing.view_costs');
  const showMargin = hasPermission(actor, 'pricing.view_margins');
  const pricing = v.pricingSnapshot as { result?: { marginPercent: string | null; markupPercent: string | null; grossProfit: string } };
  return {
    id: v.id,
    quotationId: v.quotationId,
    version: v.version,
    status: v.status,
    pricingMethod: v.pricingMethod,
    subtotal: v.subtotal,
    discountAmount: v.discountAmount,
    taxAmount: v.taxAmount,
    total: v.total,
    depositRequired: v.depositRequired,
    pricesIncludeTax: v.pricesIncludeTax,
    validUntil: v.validUntil,
    sentAt: v.sentAt,
    firstViewedAt: v.firstViewedAt,
    acceptedAt: v.acceptedAt,
    rejectedAt: v.rejectedAt,
    rejectionReason: v.rejectionReason,
    decisionName: v.decisionName,
    createdAt: v.createdAt,
    content: v.contentSnapshot,
    estimatedCost: showCost ? v.estimatedCost : null,
    costSnapshot: showCost ? v.costSnapshot : null,
    marginPercent: showMargin ? (pricing.result?.marginPercent ?? null) : null,
    markupPercent: showMargin ? (pricing.result?.markupPercent ?? null) : null,
    grossProfit: showMargin ? (pricing.result?.grossProfit ?? null) : null,
    approvals: approvals.map((a) => ({ id: a.id, status: a.status, requestType: a.requestType, requiredPermission: a.requiredPermission, reason: a.reason, decisionNotes: a.decisionNotes })),
  };
}

export function registerQuotationRoutes(app: Hono<AppEnv>) {
  // ───────────── Packages on cart lines & order items ─────────────
  route(app, 'PUT', '/api/order-carts/:id/packages', perm('orders.edit'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, setCartPackagesSchema);
    const db = c.get('db');
    await db.transaction(async (tx) => {
      const [oc] = await tx.select().from(orderCarts).where(eq(orderCarts.id, id));
      if (!oc) throw notFound();
      const order = await lockOrder(tx, oc.orderId);
      if (!EDITABLE_STATUSES.includes(order.operationalStatus)) throw new ApiError(409, 'ORDER_NOT_EDITABLE', { status: order.operationalStatus });
      if (input.packageVersionIds.length) {
        const pvs = await tx.select().from(packageVersions).where(inArray(packageVersions.id, input.packageVersionIds));
        if (pvs.length !== input.packageVersionIds.length || pvs.some((p) => p.status !== 'active')) throw new ApiError(409, 'NO_ACTIVE_VERSION');
      }
      await tx.delete(orderCartPackages).where(eq(orderCartPackages.orderCartId, id));
      if (input.packageVersionIds.length) await tx.insert(orderCartPackages).values(input.packageVersionIds.map((pv) => ({ orderCartId: id, packageVersionId: pv })));
      await recalculateOrderItems(tx, oc.orderId);
      await audit(c, { action: 'order.packages_changed', entityType: 'order', entityId: oc.orderId, metadata: { orderCartId: id, packageVersionIds: input.packageVersionIds } }, tx);
    });
    return c.json({ ok: true });
  });

  route(app, 'GET', '/api/orders/:id/items', perm('orders.view'), async (c) => {
    const id = uuidParam(c, 'id');
    const db = c.get('db');
    const rows = await db.select({ i: orderItems, sku: products.sku, nameAr: products.nameAr, nameEn: products.nameEn, unitCode: units.code }).from(orderItems).innerJoin(products, eq(products.id, orderItems.productId)).innerJoin(units, eq(units.id, orderItems.unitId)).where(eq(orderItems.orderId, id)).orderBy(asc(products.sku));
    const pk = await db.select({ orderCartId: orderCartPackages.orderCartId, packageVersionId: orderCartPackages.packageVersionId }).from(orderCartPackages).innerJoin(orderCarts, eq(orderCarts.id, orderCartPackages.orderCartId)).where(eq(orderCarts.orderId, id));
    return c.json({ items: rows.map((r) => ({ ...r.i, sku: r.sku, nameAr: r.nameAr, nameEn: r.nameEn, unitCode: r.unitCode })), packages: pk });
  });

  route(app, 'POST', '/api/orders/:id/items/recalculate', perm('orders.edit'), async (c) => {
    const id = uuidParam(c, 'id');
    const n = await c.get('db').transaction(async (tx) => {
      const order = await lockOrder(tx, id);
      if (!EDITABLE_STATUSES.includes(order.operationalStatus)) throw new ApiError(409, 'ORDER_NOT_EDITABLE', { status: order.operationalStatus });
      const count = await recalculateOrderItems(tx, id);
      await audit(c, { action: 'order.items_recalculated', entityType: 'order', entityId: id, metadata: { lines: count } }, tx);
      return count;
    });
    return c.json({ lines: n });
  });

  route(app, 'PATCH', '/api/order-items/:id', perm('recipes.adjust_quantities'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, adjustItemSchema);
    await c.get('db').transaction(async (tx) => {
      const [it] = await tx.select().from(orderItems).where(eq(orderItems.id, id));
      if (!it) throw notFound();
      const order = await lockOrder(tx, it.orderId);
      if (!EDITABLE_STATUSES.includes(order.operationalStatus)) throw new ApiError(409, 'ORDER_NOT_EDITABLE', { status: order.operationalStatus });
      await tx.update(orderItems).set({ quantity: input.quantity, adjustmentReason: input.reason }).where(eq(orderItems.id, id));
      await audit(c, { action: 'order.item_adjusted', entityType: 'order', entityId: it.orderId, summary: input.reason, before: { quantity: it.quantity }, after: { quantity: input.quantity }, metadata: { itemId: id } }, tx);
    });
    return c.json({ ok: true });
  });

  route(app, 'POST', '/api/orders/:id/items', perm('orders.edit'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, additionalItemSchema);
    const row = await c.get('db').transaction(async (tx) => {
      const order = await lockOrder(tx, id);
      if (!EDITABLE_STATUSES.includes(order.operationalStatus)) throw new ApiError(409, 'ORDER_NOT_EDITABLE', { status: order.operationalStatus });
      const [r] = await tx.insert(orderItems).values({ orderId: id, productId: input.productId, quantity: input.quantity, unitId: input.unitId, unitPrice: input.unitPrice ?? null, notes: input.notes ?? null, isAdditional: true }).returning();
      await audit(c, { action: 'order.item_added', entityType: 'order', entityId: id, metadata: { productId: input.productId, quantity: input.quantity } }, tx);
      return r!;
    });
    return c.json({ item: row }, 201);
  });

  route(app, 'DELETE', '/api/order-items/:id', perm('orders.edit'), async (c) => {
    const id = uuidParam(c, 'id');
    await c.get('db').transaction(async (tx) => {
      const [it] = await tx.select().from(orderItems).where(eq(orderItems.id, id));
      if (!it) throw notFound();
      if (!it.isAdditional) throw new ApiError(409, 'VERSION_NOT_EDITABLE', { reason: 'calculated_line' });
      const order = await lockOrder(tx, it.orderId);
      if (!EDITABLE_STATUSES.includes(order.operationalStatus)) throw new ApiError(409, 'ORDER_NOT_EDITABLE', { status: order.operationalStatus });
      await tx.delete(orderItems).where(eq(orderItems.id, id));
      await audit(c, { action: 'order.item_removed', entityType: 'order', entityId: it.orderId, metadata: { productId: it.productId, quantity: it.quantity } }, tx);
    });
    return c.json({ ok: true });
  });

  route(app, 'GET', '/api/orders/:id/costing', perm('pricing.view_costs'), async (c) => {
    const id = uuidParam(c, 'id');
    const q = c.req.query();
    const r = await computeCosting(c.get('db'), id, { equipment: q.equipment, cartOperating: q.cartOperating, other: q.other });
    return c.json({ costs: Object.fromEntries(Object.entries(r.costs).map(([k, v]) => [k, s(v)])), lines: r.lines, warnings: r.warnings });
  });

  // ───────────── Quotations ─────────────
  route(app, 'GET', '/api/orders/:id/quotations', perm('quotations.view'), async (c) => {
    const id = uuidParam(c, 'id');
    const db = c.get('db');
    const [q] = await db.select().from(quotations).where(eq(quotations.orderId, id));
    if (!q) return c.json({ quotation: null, versions: [] });
    const vs = await db.select().from(quotationVersions).where(eq(quotationVersions.quotationId, q.id)).orderBy(desc(quotationVersions.version));
    const appr = vs.length ? await db.select().from(approvalRequests).where(and(eq(approvalRequests.entityType, 'quotation_version'), inArray(approvalRequests.entityId, vs.map((v) => v.id)))) : [];
    return c.json({ quotation: q, versions: vs.map((v) => versionDto(v, c, appr.filter((a) => a.entityId === v.id))) });
  });

  route(app, 'GET', '/api/quotation-versions/:id', perm('quotations.view'), async (c) => {
    const id = uuidParam(c, 'id');
    const [v] = await c.get('db').select().from(quotationVersions).where(eq(quotationVersions.id, id));
    if (!v) throw notFound();
    return c.json({ version: versionDto(v, c, await pendingApprovals(c.get('db'), v.id)) });
  });

  route(app, 'POST', '/api/orders/:id/quotations', perm('quotations.create'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, quotationBuildSchema);
    const actor = c.get('auth').actor;
    const db = c.get('db');
    const settings = await getSettings(db);
    // Price control (spec §10 step 4): manual selling prices need pricing.override; discounts need pricing.discount.apply.
    if ((input.pricingMethod === 'manual_fixed' || input.pricingMethod === 'combined') && !hasPermission(actor, 'pricing.override')) throw forbidden('FORBIDDEN', { permission: 'pricing.override' });
    if (input.discount && !hasPermission(actor, 'pricing.discount.apply')) throw forbidden('FORBIDDEN', { permission: 'pricing.discount.apply' });
    const result = await db.transaction(async (tx) => {
      const order = await lockOrder(tx, id);
      const revisable = ['draft', 'quotation_prepared', 'awaiting_customer_approval'];
      if (!revisable.includes(order.operationalStatus)) throw new ApiError(409, 'ORDER_NOT_EDITABLE', { status: order.operationalStatus });
      // Package / per-guest prices default to the active package configuration; changing them is a price override.
      const pk = await tx.select({ pv: packageVersions }).from(orderCartPackages).innerJoin(orderCarts, eq(orderCarts.id, orderCartPackages.orderCartId)).innerJoin(packageVersions, eq(packageVersions.id, orderCartPackages.packageVersionId)).where(eq(orderCarts.orderId, id));
      const configuredPackage = pk.reduce((sum, r) => sum + (r.pv.price ? parseMoney(r.pv.price) : 0n), 0n);
      const configuredPerGuest = pk.reduce((sum, r) => sum + (r.pv.pricePerGuest ? parseMoney(r.pv.pricePerGuest) : 0n), 0n);
      const packagePrice = input.packagePrice != null ? parseMoney(input.packagePrice) : pk.length ? configuredPackage : null;
      const pricePerGuest = input.pricePerGuest != null ? parseMoney(input.pricePerGuest) : pk.length ? configuredPerGuest : null;
      if (!hasPermission(actor, 'pricing.override') && ((input.pricingMethod === 'package' && packagePrice !== configuredPackage) || (input.pricingMethod === 'per_guest' && pricePerGuest !== configuredPerGuest))) {
        throw forbidden('FORBIDDEN', { permission: 'pricing.override' });
      }
      const costing = await computeCosting(tx, id, { equipment: input.equipmentCost, cartOperating: input.cartOperatingCost, other: input.otherCost });
      let rate = '0';
      if (input.taxRateId) {
        const [tr] = await tx.select().from(taxRates).where(and(eq(taxRates.id, input.taxRateId), eq(taxRates.isActive, true)));
        if (!tr) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'taxRateId', code: 'inactive_or_unknown' }]);
        rate = tr.ratePercent;
      }
      const extras = [...input.extras];
      if (input.includeZoneFee && order.transportationZoneId) {
        const [zone] = await tx.select({ fee: transportationZones.fee }).from(transportationZones).where(eq(transportationZones.id, order.transportationZoneId));
        const fee = zone?.fee ?? null;
        if (fee && parseMoney(fee) > 0n) extras.push({ kind: 'transportation', labelAr: 'رسوم النقل', labelEn: 'Transport', quantity: '1', unitPrice: fee });
      }
      const pricingInput: PricingInput = {
        method: input.pricingMethod,
        guestCount: order.guestCount ?? 0,
        costs: costing.costs,
        manualPrice: input.manualPrice != null ? parseMoney(input.manualPrice) : null,
        pricePerGuest,
        packagePrice,
        markupPercent: input.markupPercent ?? null,
        targetMarginPercent: input.targetMarginPercent ?? (input.pricingMethod === 'target_margin' ? String(settings['pricing.default_target_margin_percent']) : null),
        minimumGuests: input.minimumGuests ?? null,
        minimumBookingValue: parseMoney(settings['pricing.minimum_booking_value']) || null,
        extras: extras.map((x) => ({ ...x, unitPrice: parseMoney(x.unitPrice) })),
        discount: input.discount ?? null,
        taxRatePercent: rate,
        pricesIncludeTax: input.pricesIncludeTax,
        depositPercent: input.depositPercent ?? String(settings['pricing.default_deposit_percent']),
      };
      let priced: ReturnType<typeof calculatePrice>;
      try {
        priced = calculatePrice(pricingInput);
      } catch (e) {
        if (e instanceof PricingError) throw new ApiError(400, e.code);
        throw e;
      }
      // Quotation header + new version (previous open versions are superseded; their links stop working).
      let [q] = await tx.select().from(quotations).where(eq(quotations.orderId, id));
      if (!q) {
        const number = await nextNumber(tx, { key: 'quotation', prefix: 'QUO', yearly: true });
        [q] = await tx.insert(quotations).values({ number, orderId: id, createdBy: actor.userId }).returning();
      }
      const [{ n }] = (await tx.select({ n: max(quotationVersions.version) }).from(quotationVersions).where(eq(quotationVersions.quotationId, q!.id))) as [{ n: number | null }];
      await tx.update(quotationVersions).set({ status: 'superseded', publicTokenHash: null }).where(and(eq(quotationVersions.quotationId, q!.id), inArray(quotationVersions.status, ['draft', 'sent'])));
      const validUntil = new Date(Date.now() + settings['quotation.validity_days'] * 86_400_000);
      const version = (n ?? 0) + 1;
      const content = await buildContentSnapshot(tx, id, q!.number, version, priced, rate, { pricesIncludeTax: input.pricesIncludeTax, termsAr: input.termsAr, termsEn: input.termsEn, validUntil });
      const resultStrings = { ...priced, estimatedCost: s(priced.estimatedCost), subtotal: s(priced.subtotal), discountAmount: s(priced.discountAmount), netRevenue: s(priced.netRevenue), taxAmount: s(priced.taxAmount), total: s(priced.total), deposit: s(priced.deposit), grossProfit: s(priced.grossProfit), lines: content.lines };
      const [v] = await tx
        .insert(quotationVersions)
        .values({
          quotationId: q!.id,
          version,
          status: 'draft',
          pricingMethod: input.pricingMethod,
          costSnapshot: { costs: Object.fromEntries(Object.entries(costing.costs).map(([k, x]) => [k, s(x)])), lines: costing.lines, warnings: costing.warnings },
          pricingSnapshot: { input: { ...input }, result: resultStrings },
          contentSnapshot: content,
          estimatedCost: s(priced.estimatedCost),
          subtotal: s(priced.subtotal),
          discountAmount: s(priced.discountAmount),
          taxAmount: s(priced.taxAmount),
          total: s(priced.total),
          pricesIncludeTax: input.pricesIncludeTax,
          depositRequired: s(priced.deposit),
          termsAr: content.termsAr || null,
          termsEn: content.termsEn || null,
          validUntil,
          createdBy: actor.userId,
        })
        .returning();
      await tx.insert(quotationLines).values(priced.lines.map((l, i) => ({ quotationVersionId: v!.id, lineType: l.kind === 'base' || l.kind === 'minimum_adjustment' ? ('service' as const) : l.kind === 'transportation' ? ('transportation' as const) : l.kind === 'extra_hours' ? ('extra_hours' as const) : l.kind === 'staff' ? ('staff' as const) : l.kind === 'product' ? ('product' as const) : ('other' as const), descriptionAr: l.labelAr, descriptionEn: l.labelEn, quantity: l.quantity, unitPrice: s(l.unitPrice), lineTotal: s(l.total), sortOrder: i })));
      // Approval thresholds (spec §15): large discounts and low margins need a second person.
      const approvals: { type: string; permission: 'pricing.discount.approve' | 'pricing.low_margin.approve'; reason: string }[] = [];
      if (priced.discountAmount > 0n && percentLessThan(String(settings['pricing.max_discount_percent']), priced.discountPercent)) {
        approvals.push({ type: 'quotation_discount', permission: 'pricing.discount.approve', reason: `discount ${priced.discountPercent}% > ${settings['pricing.max_discount_percent']}%` });
      }
      if (percentLessThan(priced.marginPercent, String(settings['pricing.min_margin_percent']))) {
        approvals.push({ type: 'quotation_low_margin', permission: 'pricing.low_margin.approve', reason: `margin ${priced.marginPercent ?? '—'}% < ${settings['pricing.min_margin_percent']}%` });
      }
      for (const a of approvals) {
        await tx.insert(approvalRequests).values({ requestType: a.type, entityType: 'quotation_version', entityId: v!.id, requiredPermission: a.permission, reason: a.reason, requestedBy: actor.userId, payload: { orderId: id, quotationNumber: q!.number, version } });
      }
      if (order.operationalStatus === 'awaiting_customer_approval') await transitionOrder(c, tx, id, 'quotation_prepared', { system: true, notes: `revised quotation v${version}` });
      if (order.operationalStatus === 'draft') await transitionOrder(c, tx, id, 'quotation_prepared', { system: true, notes: `quotation v${version}` });
      await audit(c, { action: 'quotation.version_created', entityType: 'quotation', entityId: q!.id, metadata: { version, total: s(priced.total), approvals: approvals.map((a) => a.type) } }, tx);
      return v!.id;
    });
    const [v] = await db.select().from(quotationVersions).where(eq(quotationVersions.id, result));
    return c.json({ version: versionDto(v!, c, await pendingApprovals(db, v!.id)) }, 201);
  });

  route(app, 'POST', '/api/quotation-versions/:id/send', perm('quotations.send'), async (c) => {
    const id = uuidParam(c, 'id');
    const db = c.get('db');
    const settings = await getSettings(db);
    const token = randomToken(32);
    const out = await db.transaction(async (tx) => {
      const [v] = await tx.select({ v: quotationVersions, q: quotations }).from(quotationVersions).innerJoin(quotations, eq(quotations.id, quotationVersions.quotationId)).where(eq(quotationVersions.id, id)).for('update');
      if (!v) throw notFound();
      if (v.v.status !== 'draft' && v.v.status !== 'sent') throw new ApiError(409, 'QUOTATION_NOT_ACTIONABLE', { status: v.v.status });
      const appr = await pendingApprovals(tx, id);
      if (appr.some((a) => a.status === 'pending')) throw new ApiError(409, 'APPROVAL_PENDING');
      if (appr.some((a) => a.status === 'rejected')) throw new ApiError(409, 'APPROVAL_REJECTED');
      const validUntil = v.v.status === 'sent' ? v.v.validUntil : new Date(Date.now() + settings['quotation.validity_days'] * 86_400_000);
      await tx.update(quotationVersions).set({ status: 'sent', sentAt: v.v.sentAt ?? new Date(), publicTokenHash: await sha256Hex(token), validUntil, contentSnapshot: { ...(v.v.contentSnapshot as object), validUntil: validUntil.toISOString() } }).where(eq(quotationVersions.id, id));
      const order = await lockOrder(tx, v.q.orderId);
      if (order.operationalStatus === 'quotation_prepared') await transitionOrder(c, tx, order.id, 'awaiting_customer_approval', { system: true, notes: `quotation v${v.v.version} sent` });
      await audit(c, { action: v.v.status === 'sent' ? 'quotation.link_regenerated' : 'quotation.sent', entityType: 'quotation', entityId: v.q.id, metadata: { version: v.v.version } }, tx);
      return { orderId: v.q.orderId, number: v.q.number, validUntil };
    });
    const origin = new URL(c.req.url).origin;
    return c.json({ url: `${origin}/q/${token}`, number: out.number, validUntil: out.validUntil });
  });

  // ───────────── Public (no account): view / accept / reject ─────────────
  async function versionByToken(tx: Pick<Database, 'select'>, token: string) {
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
    const [v] = await tx.select({ v: quotationVersions, q: quotations }).from(quotationVersions).innerJoin(quotations, eq(quotations.id, quotationVersions.quotationId)).where(eq(quotationVersions.publicTokenHash, await sha256Hex(token)));
    return v ?? null;
  }

  route(app, 'GET', '/api/public/quotations/:token', PUBLIC, async (c) => {
    await rateLimit(c, 'public-quote', 60, 600);
    const db = c.get('db');
    const found = await versionByToken(db, c.req.param('token') ?? '');
    if (!found) throw notFound();
    let status = found.v.status;
    if (status === 'sent' && found.v.validUntil < new Date()) {
      await db.update(quotationVersions).set({ status: 'expired' }).where(eq(quotationVersions.id, found.v.id));
      status = 'expired';
    }
    if (!found.v.firstViewedAt) await db.update(quotationVersions).set({ firstViewedAt: new Date() }).where(eq(quotationVersions.id, found.v.id));
    // Only public-safe fields: content snapshot (no cost/margin), status and decision info.
    return c.json({ number: found.q.number, version: found.v.version, status, validUntil: found.v.validUntil, acceptedAt: found.v.acceptedAt, rejectedAt: found.v.rejectedAt, content: found.v.contentSnapshot });
  });

  route(app, 'POST', '/api/public/quotations/:token/accept', PUBLIC, async (c) => {
    await rateLimit(c, 'public-quote-decide', 10, 600);
    const input = await parseJson(c, publicDecisionSchema);
    const db = c.get('db');
    const res = await db.transaction(async (tx) => {
      const found = await versionByToken(tx, c.req.param('token') ?? '');
      if (!found) throw notFound();
      const [v] = await tx.select().from(quotationVersions).where(eq(quotationVersions.id, found.v.id)).for('update');
      if (v!.status === 'accepted') return { already: true };
      if (v!.status !== 'sent') throw new ApiError(409, 'QUOTATION_NOT_ACTIONABLE', { status: v!.status });
      if (v!.validUntil < new Date()) {
        await tx.update(quotationVersions).set({ status: 'expired' }).where(eq(quotationVersions.id, v!.id));
        throw new ApiError(410, 'QUOTATION_EXPIRED');
      }
      await tx.update(quotationVersions).set({ status: 'accepted', acceptedAt: new Date(), decisionName: input.name, decisionIp: c.get('ip') }).where(eq(quotationVersions.id, v!.id));
      await tx.update(quotationVersions).set({ status: 'superseded', publicTokenHash: null }).where(and(eq(quotationVersions.quotationId, v!.quotationId), ne(quotationVersions.id, v!.id), eq(quotationVersions.status, 'accepted')));
      const order = await lockOrder(tx, found.q.orderId);
      if (order.operationalStatus === 'awaiting_customer_approval') await transitionOrder(c, tx, order.id, 'confirmed', { system: true, notes: `customer accepted quotation v${v!.version} (${input.name})` });
      // Confirm the order's cart holds (spec §10 step 6). Expired holds are re-reserved if still free.
      await expireHolds(tx);
      const notes: string[] = [];
      for (const oc of await tx.select().from(orderCarts).where(eq(orderCarts.orderId, order.id))) {
        if (!oc.cartUnitId) continue;
        const [active] = await tx.select().from(resourceReservations).where(and(eq(resourceReservations.orderCartId, oc.id), inArray(resourceReservations.status, ['hold', 'confirmed'])));
        if (active) {
          if (active.status === 'hold') await tx.update(resourceReservations).set({ status: 'confirmed', holdExpiresAt: null, updatedAt: new Date() }).where(eq(resourceReservations.id, active.id));
          continue;
        }
        const w = await blockedWindow(tx, oc.id);
        try {
          await tx.transaction(async (sp) => {
            await sp.insert(resourceReservations).values({ resourceType: 'cart_unit', resourceId: oc.cartUnitId!, orderId: order.id, orderCartId: oc.id, purpose: 'event', status: 'confirmed', startsAt: w.startsAt, endsAt: w.endsAt });
          });
        } catch {
          notes.push(`cart unit ${oc.cartUnitId} could not be reserved (conflict) — action needed`);
        }
      }
      await tx.insert(communicationLogs).values({ customerId: order.customerId, orderId: order.id, channel: 'website', direction: 'inbound', summary: `Quotation ${found.q.number} v${v!.version} accepted by ${input.name}${notes.length ? `. ${notes.join('; ')}` : ''}` });
      await audit(c, { action: 'quotation.accepted', entityType: 'quotation', entityId: found.q.id, metadata: { version: v!.version, name: input.name, public: true, issues: notes } }, tx);
      return { already: false };
    });
    return c.json({ ok: true, ...res });
  });

  route(app, 'POST', '/api/public/quotations/:token/reject', PUBLIC, async (c) => {
    await rateLimit(c, 'public-quote-decide', 10, 600);
    const input = await parseJson(c, publicDecisionSchema);
    const db = c.get('db');
    await db.transaction(async (tx) => {
      const found = await versionByToken(tx, c.req.param('token') ?? '');
      if (!found) throw notFound();
      const [v] = await tx.select().from(quotationVersions).where(eq(quotationVersions.id, found.v.id)).for('update');
      if (v!.status !== 'sent') throw new ApiError(409, 'QUOTATION_NOT_ACTIONABLE', { status: v!.status });
      if (v!.validUntil < new Date()) throw new ApiError(410, 'QUOTATION_EXPIRED');
      await tx.update(quotationVersions).set({ status: 'rejected', rejectedAt: new Date(), rejectionReason: input.reason ?? null, decisionName: input.name, decisionIp: c.get('ip') }).where(eq(quotationVersions.id, v!.id));
      const order = await lockOrder(tx, found.q.orderId);
      if (order.operationalStatus === 'awaiting_customer_approval') await transitionOrder(c, tx, order.id, 'quotation_prepared', { system: true, notes: `customer rejected quotation v${v!.version}` });
      await tx.insert(communicationLogs).values({ customerId: order.customerId, orderId: order.id, channel: 'website', direction: 'inbound', summary: `Quotation ${found.q.number} v${v!.version} rejected by ${input.name}${input.reason ? `: ${input.reason}` : ''}` });
      await audit(c, { action: 'quotation.rejected', entityType: 'quotation', entityId: found.q.id, summary: input.reason, metadata: { version: v!.version, name: input.name, public: true } }, tx);
    });
    return c.json({ ok: true });
  });

  // ───────────── Approvals inbox ─────────────
  route(app, 'GET', '/api/approvals', perm('approvals.view'), async (c) => {
    const status = c.req.query('status');
    const rows = await c
      .get('db')
      .select({ a: approvalRequests, requester: users.fullName })
      .from(approvalRequests)
      .innerJoin(users, eq(users.id, approvalRequests.requestedBy))
      .where(status === 'pending' || status === 'approved' || status === 'rejected' ? eq(approvalRequests.status, status) : undefined)
      .orderBy(desc(approvalRequests.requestedAt))
      .limit(200);
    const actor = c.get('auth').actor;
    return c.json({ items: rows.map((r) => ({ ...r.a, requesterName: r.requester, canDecide: r.a.status === 'pending' && r.a.requestedBy !== actor.userId && hasPermission(actor, r.a.requiredPermission) })) });
  });

  route(app, 'POST', '/api/approvals/:id/decide', perm('approvals.view'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, decisionSchema);
    const actor = c.get('auth').actor;
    await c.get('db').transaction(async (tx) => {
      const [a] = await tx.select().from(approvalRequests).where(eq(approvalRequests.id, id)).for('update');
      if (!a) throw notFound();
      if (!hasPermission(actor, a.requiredPermission)) throw forbidden('FORBIDDEN', { permission: a.requiredPermission });
      if (a.requestedBy === actor.userId) throw forbidden('SELF_APPROVAL_FORBIDDEN');
      if (a.status !== 'pending') throw new ApiError(409, 'QUOTATION_NOT_ACTIONABLE', { status: a.status });
      await tx.update(approvalRequests).set({ status: input.decision === 'approve' ? 'approved' : 'rejected', decidedBy: actor.userId, decidedAt: new Date(), decisionNotes: input.notes ?? null }).where(eq(approvalRequests.id, id));
      await audit(c, { action: input.decision === 'approve' ? 'approval.approved' : 'approval.rejected', entityType: 'approval', entityId: id, summary: input.notes, metadata: { requestType: a.requestType, entityType: a.entityType, entityId: a.entityId } }, tx);
    });
    return c.json({ ok: true });
  });
}

