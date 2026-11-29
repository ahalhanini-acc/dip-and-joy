import type { Database } from '@dj/db';
import {
  inventoryBatches,
  inventoryLocations,
  orderItems,
  orders,
  productValuations,
  products,
  stockBalances,
  stockCountLines,
  stockCounts,
  stockMovements,
  stockReservations,
  units,
  users,
} from '@dj/db';
import {
  addQty,
  adjustmentRequestSchema,
  businessDate,
  compareQty,
  formatQty,
  hasPermission,
  openingBalanceSchema,
  paginationSchema,
  parseQty,
  quarantineSchema,
  stockCountLinesSchema,
  subQty,
} from '@dj/shared';
import { and, asc, count, desc, eq, gt, inArray, isNull, lte, sql, type SQL } from 'drizzle-orm';
import type { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { createApproval, registerApprovalExecutor } from '../lib/approvals';
import { audit } from '../lib/audit';
import { convertQuantity } from '../lib/costing';
import { ApiError, forbidden, notFound, parseJson, parseValue, uuidParam } from '../lib/errors';
import { once } from '../lib/idempotency';
import { perm, route } from '../lib/registry';
import { nextNumber } from '../lib/sequences';
import { getSettings } from '../lib/settings';
import { availableQuantity, fefoPlan, locationByCode, postMovement, type Tx } from '../lib/stock';

// Approved adjustment requests are executed as stock movements inside the approval transaction.
registerApprovalExecutor('stock_adjustment', async (c, tx, a) => {
  const p = a.payload as { productId: string; batchId: string | null; direction: 'increase' | 'decrease'; quantity: string; unitCost: string | null; reason: string };
  const main = await locationByCode(tx, 'MAIN');
  const [val] = await tx.select().from(productValuations).where(eq(productValuations.productId, p.productId));
  await postMovement(tx, {
    type: 'stock_adjustment',
    productId: p.productId,
    batchId: p.batchId,
    fromLocationId: p.direction === 'decrease' ? main.id : null,
    toLocationId: p.direction === 'increase' ? main.id : null,
    quantity: p.quantity,
    unitCost: p.direction === 'increase' ? (p.unitCost ?? val?.averageUnitCost ?? '0') : undefined,
    sourceType: 'approval',
    sourceId: a.id,
    idempotencyKey: `adj:${a.id}`,
    reason: p.reason,
    postedBy: c.get('auth').user.id,
  });
});

async function requiredForOrder(tx: Tx, orderId: string) {
  const items = await tx.select({ i: orderItems, p: products }).from(orderItems).innerJoin(products, eq(products.id, orderItems.productId)).where(eq(orderItems.orderId, orderId));
  const req = new Map<string, string>();
  const missing: string[] = [];
  for (const { i, p } of items) {
    if (!p.isStockTracked) continue;
    const q = await convertQuantity(tx, p.id, i.quantity, i.unitId, p.inventoryUnitId);
    if (q === null) missing.push(p.id);
    else req.set(p.id, addQty(req.get(p.id) ?? '0', q));
  }
  return { req, missing };
}

export function registerInventoryRoutes(app: Hono<AppEnv>) {
  route(app, 'GET', '/api/inventory/locations', perm('inventory.view'), async (c) => {
    return c.json({ items: await c.get('db').select().from(inventoryLocations).where(eq(inventoryLocations.isActive, true)).orderBy(asc(inventoryLocations.code)) });
  });

  /** Per-product stock summary: warehouse / quarantine / event custody, reserved, available, low-stock flag; value only with inventory.view_valuation. */
  route(app, 'GET', '/api/inventory/balances', perm('inventory.view'), async (c) => {
    const db = c.get('db');
    const showValue = hasPermission(c.get('auth').actor, 'inventory.view_valuation');
    const prods = await db.select().from(products).where(and(isNull(products.deletedAt), eq(products.isStockTracked, true))).orderBy(asc(products.sku));
    const bals = await db.select({ productId: stockBalances.productId, type: inventoryLocations.locationType, qty: sql<string>`sum(${stockBalances.onHand})` }).from(stockBalances).innerJoin(inventoryLocations, eq(inventoryLocations.id, stockBalances.locationId)).groupBy(stockBalances.productId, inventoryLocations.locationType);
    const resv = await db.select({ productId: stockReservations.productId, qty: sql<string>`sum(${stockReservations.quantity})` }).from(stockReservations).where(eq(stockReservations.status, 'active')).groupBy(stockReservations.productId);
    const vals = await db.select().from(productValuations);
    const unitRows = await db.select().from(units);
    const q = (v: string | undefined) => formatQty(parseQty(v ? String(v) : '0'));
    return c.json({
      items: prods.map((p) => {
        const by = (t: string) => q(bals.find((b) => b.productId === p.id && b.type === t)?.qty);
        const warehouse = by('warehouse');
        const reserved = q(resv.find((r) => r.productId === p.id)?.qty);
        const v = vals.find((x) => x.productId === p.id);
        return {
          productId: p.id, sku: p.sku, nameAr: p.nameAr, nameEn: p.nameEn, unitCode: unitRows.find((u) => u.id === p.inventoryUnitId)?.code ?? '',
          warehouse, quarantine: by('quarantine'), eventCustody: by('event_custody'), reserved, available: subQty(warehouse, reserved), minStock: p.minStock,
          lowStock: compareQty(warehouse, p.minStock) < 0,
          averageUnitCost: showValue ? (v?.averageUnitCost ?? null) : null,
          totalValue: showValue ? (v?.totalValue ?? null) : null,
        };
      }),
      valuationVisible: showValue,
    });
  });

  route(app, 'GET', '/api/inventory/products/:id', perm('inventory.view'), async (c) => {
    const db = c.get('db');
    const id = uuidParam(c, 'id');
    const [p] = await db.select().from(products).where(eq(products.id, id));
    if (!p) throw notFound();
    const batches = await db.select({ b: stockBalances, batch: inventoryBatches, loc: inventoryLocations }).from(stockBalances).innerJoin(inventoryLocations, eq(inventoryLocations.id, stockBalances.locationId)).leftJoin(inventoryBatches, eq(inventoryBatches.id, stockBalances.batchId)).where(and(eq(stockBalances.productId, id), gt(stockBalances.onHand, '0'))).orderBy(sql`${inventoryBatches.expiryDate} ASC NULLS LAST`);
    const showValue = hasPermission(c.get('auth').actor, 'inventory.view_valuation');
    return c.json({
      product: { id: p.id, sku: p.sku, nameAr: p.nameAr, nameEn: p.nameEn, minStock: p.minStock },
      stock: batches.map((r) => ({ locationCode: r.loc.code, locationType: r.loc.locationType, batchId: r.b.batchId, batchNumber: r.batch?.batchNumber ?? null, expiryDate: r.batch?.expiryDate ?? null, onHand: r.b.onHand, batchCost: showValue ? (r.batch?.unitCost ?? null) : null })),
    });
  });

  route(app, 'GET', '/api/inventory/movements', perm('inventory.view'), async (c) => {
    const db = c.get('db');
    const q = parseValue(paginationSchema.extend({ productId: z.uuid().optional(), type: z.string().max(40).optional() }), c.req.query());
    const conds: SQL[] = [];
    if (q.productId) conds.push(eq(stockMovements.productId, q.productId));
    if (q.type) conds.push(sql`${stockMovements.movementType}::text = ${q.type}`);
    const where = conds.length ? and(...conds) : undefined;
    const [{ total }] = (await db.select({ total: count() }).from(stockMovements).where(where)) as [{ total: number }];
    const showValue = hasPermission(c.get('auth').actor, 'inventory.view_valuation');
    const rows = await db.select({ m: stockMovements, sku: products.sku, nameAr: products.nameAr, nameEn: products.nameEn, batchNumber: inventoryBatches.batchNumber, userName: users.fullName }).from(stockMovements).innerJoin(products, eq(products.id, stockMovements.productId)).leftJoin(inventoryBatches, eq(inventoryBatches.id, stockMovements.batchId)).innerJoin(users, eq(users.id, stockMovements.postedBy)).where(where).orderBy(desc(stockMovements.postedAt)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);
    const locs = await db.select().from(inventoryLocations);
    const code = (id: string | null) => (id ? (locs.find((l) => l.id === id)?.code ?? '?') : null);
    return c.json({
      items: rows.map((r) => ({ id: r.m.id, number: r.m.movementNumber, type: r.m.movementType, sku: r.sku, nameAr: r.nameAr, nameEn: r.nameEn, batchNumber: r.batchNumber, from: code(r.m.fromLocationId), to: code(r.m.toLocationId), quantity: r.m.quantity, unitCost: showValue ? r.m.unitCost : null, totalCost: showValue ? r.m.totalCost : null, reason: r.m.reason, postedAt: r.m.postedAt, postedBy: r.userName, sourceType: r.m.sourceType })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    });
  });

  route(app, 'GET', '/api/inventory/alerts', perm('inventory.view'), async (c) => c.json(await stockAlerts(c.get('db'))));

  route(app, 'GET', '/api/inventory/fefo', perm('inventory.view'), async (c) => {
    const q = parseValue(z.object({ productId: z.uuid(), quantity: z.string().regex(/^\d{1,10}(\.\d{1,4})?$/) }), c.req.query());
    const main = await locationByCode(c.get('db'), 'MAIN');
    return c.json({ plan: await fefoPlan(c.get('db') as unknown as Tx, q.productId, main.id, q.quantity) });
  });

  route(app, 'POST', '/api/inventory/opening-balance', perm('inventory.adjust.approve'), async (c) => {
    const input = await parseJson(c, openingBalanceSchema);
    const actorId = c.get('auth').user.id;
    const out = await c.get('db').transaction((tx) =>
      once(tx, 'opening', input.idempotencyKey, actorId, { path: c.req.path, body: input }, async () => {
        const [{ n }] = (await tx.select({ n: count() }).from(stockMovements).where(eq(stockMovements.productId, input.productId))) as [{ n: number }];
        if (n > 0) throw new ApiError(409, 'OPENING_BALANCE_NOT_ALLOWED');
        const main = await locationByCode(tx, 'MAIN');
        const [batch] = await tx.insert(inventoryBatches).values({ productId: input.productId, batchNumber: input.batchNumber, expiryDate: input.expiryDate ?? null, receivedAt: new Date(), unitCost: input.unitCost }).returning();
        const mv = await postMovement(tx, { type: 'opening_balance', productId: input.productId, batchId: batch!.id, fromLocationId: null, toLocationId: main.id, quantity: input.quantity, unitCost: input.unitCost, sourceType: 'opening_balance', idempotencyKey: `opening:${input.idempotencyKey}`, reason: 'opening balance', postedBy: actorId });
        await audit(c, { action: 'inventory.opening_balance', entityType: 'product', entityId: input.productId, metadata: { quantity: input.quantity, unitCost: input.unitCost, movementId: mv.id } }, tx);
        return { movementId: mv.id, batchId: batch!.id };
      }),
    );
    return c.json(out.result, out.replay ? 200 : 201);
  });

  /** Adjustments are never immediate: they create an approval request (inventory.adjust.approve), executed on approval. */
  route(app, 'POST', '/api/inventory/adjustments', perm('inventory.adjust'), async (c) => {
    const input = await parseJson(c, adjustmentRequestSchema);
    const a = await c.get('db').transaction(async (tx) => {
      if (input.direction === 'decrease') {
        const main = await locationByCode(tx, 'MAIN');
        const [bal] = await tx.select().from(stockBalances).where(and(eq(stockBalances.productId, input.productId), eq(stockBalances.locationId, main.id), input.batchId ? eq(stockBalances.batchId, input.batchId) : isNull(stockBalances.batchId)));
        if (!bal || compareQty(bal.onHand, input.quantity) < 0) throw new ApiError(409, 'INSUFFICIENT_STOCK', { available: bal?.onHand ?? '0.0000' });
      }
      return createApproval(c, tx, { requestType: 'stock_adjustment', entityType: 'product', entityId: input.productId, requiredPermission: 'inventory.adjust.approve', reason: input.reason, payload: { ...input, batchId: input.batchId ?? null, unitCost: input.unitCost ?? null } });
    });
    return c.json({ approval: { id: a.id, status: a.status } }, 202);
  });

  route(app, 'POST', '/api/inventory/quarantine', perm('inventory.quarantine.manage'), async (c) => {
    const input = await parseJson(c, quarantineSchema);
    const actorId = c.get('auth').user.id;
    const mv = await c.get('db').transaction(async (tx) => {
      const main = await locationByCode(tx, 'MAIN');
      const quar = await locationByCode(tx, 'QUAR');
      const [b] = await tx.select().from(inventoryBatches).where(eq(inventoryBatches.id, input.batchId));
      if (!b || b.productId !== input.productId) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'batchId', code: 'mismatch' }]);
      const key = `quar:${crypto.randomUUID()}`;
      const m =
        input.action === 'quarantine'
          ? { type: 'quarantine_transfer' as const, fromLocationId: main.id, toLocationId: quar.id }
          : input.action === 'release'
            ? { type: 'quarantine_transfer' as const, fromLocationId: quar.id, toLocationId: main.id }
            : { type: 'waste' as const, fromLocationId: quar.id, toLocationId: null };
      const r = await postMovement(tx, { ...m, productId: input.productId, batchId: input.batchId, quantity: input.quantity, sourceType: 'quarantine', idempotencyKey: key, reason: input.reason, postedBy: actorId });
      await audit(c, { action: `inventory.${input.action}`, entityType: 'product', entityId: input.productId, summary: input.reason, metadata: { batchId: input.batchId, quantity: input.quantity, movementId: r.id } }, tx);
      return r;
    });
    return c.json({ movementId: mv.id }, 201);
  });

  // ───────────── Stock counts ─────────────
  route(app, 'GET', '/api/stock-counts', perm('inventory.view'), async (c) => {
    return c.json({ items: await c.get('db').select().from(stockCounts).orderBy(desc(stockCounts.createdAt)).limit(100) });
  });
  route(app, 'GET', '/api/stock-counts/:id', perm('inventory.view'), async (c) => {
    const db = c.get('db');
    const id = uuidParam(c, 'id');
    const [sc] = await db.select().from(stockCounts).where(eq(stockCounts.id, id));
    if (!sc) throw notFound();
    const lines = await db.select({ l: stockCountLines, sku: products.sku, nameAr: products.nameAr, nameEn: products.nameEn, batchNumber: inventoryBatches.batchNumber }).from(stockCountLines).innerJoin(products, eq(products.id, stockCountLines.productId)).leftJoin(inventoryBatches, eq(inventoryBatches.id, stockCountLines.batchId)).where(eq(stockCountLines.stockCountId, id)).orderBy(asc(products.sku));
    return c.json({ count: sc, lines: lines.map((r) => ({ ...r.l, sku: r.sku, nameAr: r.nameAr, nameEn: r.nameEn, batchNumber: r.batchNumber })) });
  });
  route(app, 'POST', '/api/stock-counts', perm('inventory.counts.manage'), async (c) => {
    const row = await c.get('db').transaction(async (tx) => {
      const main = await locationByCode(tx, 'MAIN');
      const number = await nextNumber(tx, { key: 'stock_count', prefix: 'SC', yearly: true });
      const [sc] = await tx.insert(stockCounts).values({ number, locationId: main.id, status: 'counting', startedAt: new Date() }).returning();
      const bals = await tx.select().from(stockBalances).where(eq(stockBalances.locationId, main.id));
      if (bals.length) await tx.insert(stockCountLines).values(bals.map((b) => ({ stockCountId: sc!.id, productId: b.productId, batchId: b.batchId, systemQuantity: b.onHand })));
      await audit(c, { action: 'stock_count.started', entityType: 'stock_count', entityId: sc!.id, metadata: { number, lines: bals.length } }, tx);
      return sc!;
    });
    return c.json({ item: row }, 201);
  });
  route(app, 'PUT', '/api/stock-counts/:id/lines', perm('inventory.counts.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const input = await parseJson(c, stockCountLinesSchema);
    await c.get('db').transaction(async (tx) => {
      const [sc] = await tx.select().from(stockCounts).where(eq(stockCounts.id, id)).for('update');
      if (!sc) throw notFound();
      if (sc.status !== 'counting') throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { status: sc.status });
      for (const l of input.lines) await tx.update(stockCountLines).set({ countedQuantity: l.countedQuantity, reason: l.reason ?? null }).where(and(eq(stockCountLines.id, l.id), eq(stockCountLines.stockCountId, id)));
    });
    return c.json({ ok: true });
  });
  route(app, 'POST', '/api/stock-counts/:id/submit', perm('inventory.counts.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    await c.get('db').transaction(async (tx) => {
      const [sc] = await tx.select().from(stockCounts).where(eq(stockCounts.id, id)).for('update');
      if (!sc) throw notFound();
      if (sc.status !== 'counting') throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { status: sc.status });
      const lines = await tx.select().from(stockCountLines).where(eq(stockCountLines.stockCountId, id));
      if (lines.some((l) => l.countedQuantity === null)) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'lines', code: 'not_all_counted' }]);
      if (lines.some((l) => compareQty(l.countedQuantity!, l.systemQuantity) !== 0 && !l.reason)) throw new ApiError(400, 'REASON_REQUIRED');
      await tx.update(stockCounts).set({ status: 'submitted', submittedAt: new Date(), submittedBy: c.get('auth').user.id }).where(eq(stockCounts.id, id));
      await audit(c, { action: 'stock_count.submitted', entityType: 'stock_count', entityId: id }, tx);
    });
    return c.json({ ok: true });
  });
  /** Approval posts correction movements for each variance (vs. the CURRENT balance, so concurrent movements are respected). */
  route(app, 'POST', '/api/stock-counts/:id/approve', perm('inventory.counts.approve'), async (c) => {
    const id = uuidParam(c, 'id');
    const actorId = c.get('auth').user.id;
    const posted = await c.get('db').transaction(async (tx) => {
      const [sc] = await tx.select().from(stockCounts).where(eq(stockCounts.id, id)).for('update');
      if (!sc) throw notFound();
      if (sc.status !== 'submitted') throw new ApiError(409, 'DOCUMENT_NOT_EDITABLE', { status: sc.status });
      if (sc.submittedBy === actorId) throw forbidden('SELF_APPROVAL_FORBIDDEN');
      const lines = await tx.select().from(stockCountLines).where(eq(stockCountLines.stockCountId, id));
      let n = 0;
      for (const l of lines) {
        const [bal] = await tx.select().from(stockBalances).where(and(eq(stockBalances.productId, l.productId), eq(stockBalances.locationId, sc.locationId), l.batchId ? eq(stockBalances.batchId, l.batchId) : isNull(stockBalances.batchId)));
        const diff = subQty(l.countedQuantity!, bal?.onHand ?? '0');
        const cmp = compareQty(diff, '0');
        if (cmp === 0) continue;
        const [val] = await tx.select().from(productValuations).where(eq(productValuations.productId, l.productId));
        const mv = await postMovement(tx, {
          type: 'stock_count_correction',
          productId: l.productId,
          batchId: l.batchId,
          fromLocationId: cmp < 0 ? sc.locationId : null,
          toLocationId: cmp > 0 ? sc.locationId : null,
          quantity: formatQty(parseQty(diff, true) < 0n ? -parseQty(diff, true) : parseQty(diff, true)),
          unitCost: cmp > 0 ? (val?.averageUnitCost ?? '0') : undefined,
          sourceType: 'stock_count',
          sourceId: id,
          sourceLineId: l.id,
          idempotencyKey: `count:${id}:${l.id}`,
          reason: l.reason ?? 'stock count',
          postedBy: actorId,
        });
        await tx.update(stockCountLines).set({ stockMovementId: mv.id }).where(eq(stockCountLines.id, l.id));
        n++;
      }
      await tx.update(stockCounts).set({ status: 'posted', approvedBy: actorId, approvedAt: new Date() }).where(eq(stockCounts.id, id));
      await audit(c, { action: 'stock_count.posted', entityType: 'stock_count', entityId: id, metadata: { corrections: n } }, tx);
      return n;
    });
    return c.json({ corrections: posted });
  });

  // ───────────── Order stock reservations ─────────────
  route(app, 'GET', '/api/orders/:id/stock', perm('inventory.view'), async (c) => {
    const db = c.get('db');
    const id = uuidParam(c, 'id');
    const { req, missing } = await requiredForOrder(db as unknown as Tx, id);
    const main = await locationByCode(db, 'MAIN');
    const resv = await db.select().from(stockReservations).where(and(eq(stockReservations.orderId, id), eq(stockReservations.status, 'active')));
    const prods = req.size ? await db.select().from(products).where(inArray(products.id, [...req.keys()])) : [];
    const lines = [];
    for (const [productId, required] of req) {
      const a = await availableQuantity(db, productId, main.id, id);
      const p = prods.find((x) => x.id === productId)!;
      const reserved = resv.find((r) => r.productId === productId)?.quantity ?? '0.0000';
      lines.push({ productId, sku: p.sku, nameAr: p.nameAr, nameEn: p.nameEn, required, reserved, available: a.available, shortage: compareQty(a.available, required) < 0 ? subQty(required, a.available) : '0.0000' });
    }
    return c.json({ lines, missingConversions: missing });
  });

  route(app, 'POST', '/api/orders/:id/stock-reservations', perm('inventory.reservations.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    const result = await c.get('db').transaction(async (tx) => {
      const [o] = await tx.select().from(orders).where(eq(orders.id, id)).for('update');
      if (!o) throw notFound();
      if (['cancelled', 'operationally_closed'].includes(o.operationalStatus)) throw new ApiError(409, 'ORDER_NOT_EDITABLE', { status: o.operationalStatus });
      const { req, missing } = await requiredForOrder(tx, id);
      if (missing.length) throw new ApiError(400, 'UNIT_CONVERSION_MISSING', { products: missing });
      const main = await locationByCode(tx, 'MAIN');
      const shortages = [];
      for (const [productId, required] of req) {
        const a = await availableQuantity(tx, productId, main.id, id);
        if (compareQty(a.available, required) < 0) shortages.push({ productId, required, available: a.available });
      }
      if (shortages.length) throw new ApiError(409, 'INSUFFICIENT_STOCK', { shortages });
      await tx.update(stockReservations).set({ status: 'released', updatedAt: new Date() }).where(and(eq(stockReservations.orderId, id), eq(stockReservations.status, 'active')));
      for (const [productId, required] of req) {
        if (compareQty(required, '0') > 0) await tx.insert(stockReservations).values({ productId, locationId: main.id, orderId: id, quantity: required, status: 'active', createdBy: c.get('auth').user.id });
      }
      await audit(c, { action: 'stock.reserved', entityType: 'order', entityId: id, metadata: { products: req.size } }, tx);
      return req.size;
    });
    return c.json({ reserved: result });
  });

  route(app, 'POST', '/api/orders/:id/stock-reservations/release', perm('inventory.reservations.manage'), async (c) => {
    const id = uuidParam(c, 'id');
    await c.get('db').transaction(async (tx) => {
      const r = await tx.update(stockReservations).set({ status: 'released', updatedAt: new Date() }).where(and(eq(stockReservations.orderId, id), eq(stockReservations.status, 'active'))).returning({ id: stockReservations.id });
      await audit(c, { action: 'stock.released', entityType: 'order', entityId: id, metadata: { reservations: r.length } }, tx);
    });
    return c.json({ ok: true });
  });
}

/** Low stock / expiring / expired batches in the main warehouse — used by the alerts screen AND the dashboard. */
export async function stockAlerts(db: Database) {
  const settings = await getSettings(db);
  const today = businessDate(new Date());
  const until = businessDate(new Date(Date.now() + settings['inventory.expiry_alert_days'] * 86_400_000));
  const main = await locationByCode(db, 'MAIN');
  const expiring = await db
    .select({ productId: inventoryBatches.productId, sku: products.sku, nameAr: products.nameAr, nameEn: products.nameEn, batchId: inventoryBatches.id, batchNumber: inventoryBatches.batchNumber, expiryDate: inventoryBatches.expiryDate, onHand: stockBalances.onHand })
    .from(stockBalances)
    .innerJoin(inventoryBatches, eq(inventoryBatches.id, stockBalances.batchId))
    .innerJoin(products, eq(products.id, inventoryBatches.productId))
    .where(and(eq(stockBalances.locationId, main.id), gt(stockBalances.onHand, '0'), lte(inventoryBatches.expiryDate, until)))
    .orderBy(asc(inventoryBatches.expiryDate));
  const balances = await db.select({ productId: stockBalances.productId, qty: sql<string>`sum(${stockBalances.onHand})` }).from(stockBalances).where(eq(stockBalances.locationId, main.id)).groupBy(stockBalances.productId);
  const prods = await db.select().from(products).where(and(isNull(products.deletedAt), eq(products.isStockTracked, true), eq(products.isActive, true)));
  const low = prods
    .map((p) => ({ productId: p.id, sku: p.sku, nameAr: p.nameAr, nameEn: p.nameEn, onHand: formatQty(parseQty(String(balances.find((b) => b.productId === p.id)?.qty ?? '0'))), minStock: p.minStock }))
    .filter((p) => compareQty(p.onHand, p.minStock) < 0);
  return { lowStock: low, expiring: expiring.filter((e) => e.expiryDate! >= today), expired: expiring.filter((e) => e.expiryDate! < today) };
}
