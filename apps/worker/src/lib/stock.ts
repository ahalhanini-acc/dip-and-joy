import type { Database } from '@dj/db';
import { inventoryBatches, inventoryLocations, productValuations, products, stockBalances, stockMovements, stockReservations } from '@dj/db';
import { addQty, businessDate, compareQty, formatQty, parseMoney, parseQty, stockValue, subQty, toDecimalString, unitCostFromValue, weightedAverage, type Fils } from '@dj/shared';
import { and, asc, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import { ApiError } from './errors';
import { postStockMovementJournal } from './posting';
import { nextNumber } from './sequences';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type MovementType = (typeof stockMovements.$inferInsert)['movementType'];

/** Movements that bring stock INTO the company (valued at their own cost; updates the moving average). */
const INFLOW: ReadonlySet<MovementType> = new Set(['purchase_receipt', 'opening_balance', 'stock_adjustment', 'stock_count_correction']);

export async function locationByCode(tx: Pick<Database, 'select'>, code: string) {
  const [l] = await tx.select().from(inventoryLocations).where(eq(inventoryLocations.code, code));
  if (!l) throw new ApiError(500, 'INTERNAL_ERROR', { missingLocation: code });
  return l;
}

export interface MovementInput {
  type: MovementType;
  productId: string;
  batchId: string | null;
  fromLocationId: string | null;
  toLocationId: string | null;
  /** In the product's inventory unit, > 0. */
  quantity: string;
  /** Required for inflows; outflows/transfers use the current moving average. */
  unitCost?: string;
  sourceType: string;
  sourceId?: string | null;
  sourceLineId?: string | null;
  idempotencyKey: string;
  reason?: string | null;
  postedBy: string;
  reversalOfId?: string | null;
}

const batchCond = (batchId: string | null) => (batchId ? eq(stockBalances.batchId, batchId) : isNull(stockBalances.batchId));

/**
 * The ONLY way stock changes (spec §17: never overwrite balances without a recorded transaction).
 * Idempotent per key; rejects negative stock; maintains balances and the moving weighted average atomically.
 */
export async function postMovement(tx: Tx, m: MovementInput): Promise<{ id: string; duplicate: boolean; unitCost: string; totalCost: string }> {
  const [dupe] = await tx.select().from(stockMovements).where(eq(stockMovements.idempotencyKey, m.idempotencyKey));
  if (dupe) return { id: dupe.id, duplicate: true, unitCost: dupe.unitCost, totalCost: dupe.totalCost };
  if (compareQty(m.quantity, '0') <= 0) throw new ApiError(400, 'INVALID_QUANTITY');
  const [product] = await tx.select().from(products).where(eq(products.id, m.productId));
  if (!product || !product.isStockTracked) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'productId', code: 'not_stock_tracked' }]);

  // Valuation row (locked) — one per product, company-wide.
  await tx.insert(productValuations).values({ productId: m.productId }).onConflictDoNothing();
  const [val] = await tx.select().from(productValuations).where(eq(productValuations.productId, m.productId)).for('update');
  const qty = formatQty(parseQty(m.quantity));

  const isInflowToCompany = m.fromLocationId === null;
  const isOutflowFromCompany = m.toLocationId === null;
  if (isInflowToCompany && !m.unitCost) throw new ApiError(400, 'VALIDATION_FAILED', [{ path: 'unitCost', code: 'required' }]);
  let unitCost = isInflowToCompany ? m.unitCost! : val!.averageUnitCost;
  let exactTotal: Fils | null = null;

  // DJ-AUDIT-0006 / decision P5-11: stock leaving EVENT CUSTODY is valued at the cost captured when it was issued,
  // not at today's company average. The last unit out takes the exact remaining value, so custody clears to 0.000.
  let fromCustody = false;
  if (m.fromLocationId) {
    const [loc] = await tx.select({ type: inventoryLocations.locationType }).from(inventoryLocations).where(eq(inventoryLocations.id, m.fromLocationId));
    if (loc?.type === 'event_custody') {
      fromCustody = true;
      const pos = await custodyPosition(tx, m.productId, m.fromLocationId);
      if (compareQty(pos.quantity, '0') > 0 && pos.value >= 0n) {
        if (compareQty(qty, pos.quantity) >= 0) {
          exactTotal = pos.value;
          unitCost = unitCostFromValue(pos.value, qty);
        } else {
          unitCost = unitCostFromValue(pos.value, pos.quantity);
        }
      }
    }
  }
  const totalCost = toDecimalString(exactTotal ?? stockValue(qty, unitCost));

  if (m.fromLocationId) {
    const [bal] = await tx.select().from(stockBalances).where(and(eq(stockBalances.productId, m.productId), eq(stockBalances.locationId, m.fromLocationId), batchCond(m.batchId))).for('update');
    if (!bal || compareQty(bal.onHand, qty) < 0) throw new ApiError(409, 'INSUFFICIENT_STOCK', { productId: m.productId, batchId: m.batchId, available: bal?.onHand ?? '0.0000', requested: qty });
    await tx.update(stockBalances).set({ onHand: subQty(bal.onHand, qty), updatedAt: new Date() }).where(eq(stockBalances.id, bal.id));
  }
  if (m.toLocationId) {
    await tx
      .insert(stockBalances)
      .values({ productId: m.productId, locationId: m.toLocationId, batchId: m.batchId, onHand: qty })
      .onConflictDoUpdate({ target: [stockBalances.productId, stockBalances.locationId, stockBalances.batchId], set: { onHand: sql`${stockBalances.onHand} + ${qty}`, updatedAt: new Date() } });
  }

  // Moving weighted average (company-wide). Transfers (warehouse ↔ custody ↔ quarantine) do not change value.
  if (isInflowToCompany && INFLOW.has(m.type)) {
    const w = weightedAverage(val!.quantityOnHand, val!.averageUnitCost, qty, unitCost);
    await tx.update(productValuations).set({ quantityOnHand: w.quantity, averageUnitCost: w.averageUnitCost, totalValue: toDecimalString(stockValue(w.quantity, w.averageUnitCost)), updatedAt: new Date() }).where(eq(productValuations.productId, m.productId));
  } else if (isOutflowFromCompany) {
    const left = subQty(val!.quantityOnHand, qty);
    if (compareQty(left, '0') < 0) throw new ApiError(409, 'INSUFFICIENT_STOCK', { productId: m.productId });
    if (fromCustody) {
      // Company value drops by exactly what left custody; the average of what remains is re-derived from that value.
      const remaining = parseMoney(val!.totalValue) - parseMoney(totalCost);
      const value = remaining > 0n ? remaining : 0n;
      const average = compareQty(left, '0') > 0 ? unitCostFromValue(value, left) : val!.averageUnitCost;
      await tx.update(productValuations).set({ quantityOnHand: left, averageUnitCost: average, totalValue: toDecimalString(value), updatedAt: new Date() }).where(eq(productValuations.productId, m.productId));
    } else {
      await tx.update(productValuations).set({ quantityOnHand: left, totalValue: toDecimalString(stockValue(left, val!.averageUnitCost)), updatedAt: new Date() }).where(eq(productValuations.productId, m.productId));
    }
  }

  const number = await nextNumber(tx, { key: 'stock_movement', prefix: 'SM', yearly: true, padding: 7 });
  const [row] = await tx
    .insert(stockMovements)
    .values({ movementNumber: number, movementType: m.type, productId: m.productId, batchId: m.batchId, fromLocationId: m.fromLocationId, toLocationId: m.toLocationId, quantity: qty, unitCost, totalCost, sourceType: m.sourceType, sourceId: m.sourceId ?? null, sourceLineId: m.sourceLineId ?? null, idempotencyKey: m.idempotencyKey, reason: m.reason ?? null, reversalOfId: m.reversalOfId ?? null, postedBy: m.postedBy })
    .returning({ id: stockMovements.id });
  // Same transaction: the stock ledger and the general ledger can never disagree.
  await postStockMovementJournal(tx, row!.id, m.postedBy);
  return { id: row!.id, duplicate: false, unitCost, totalCost };
}

/** Quantity and carried value (fils) of one product at one location, from the immutable stock ledger. */
async function custodyPosition(tx: Tx, productId: string, locationId: string): Promise<{ quantity: string; value: Fils }> {
  const [q] = await tx.select({ q: sql<string>`coalesce(sum(${stockBalances.onHand}), 0)::text` }).from(stockBalances).where(and(eq(stockBalances.productId, productId), eq(stockBalances.locationId, locationId)));
  const [v] = await tx
    .select({ v: sql<string>`(coalesce(sum(case when ${stockMovements.toLocationId} = ${locationId} then ${stockMovements.totalCost} else 0 end), 0) - coalesce(sum(case when ${stockMovements.fromLocationId} = ${locationId} then ${stockMovements.totalCost} else 0 end), 0))::numeric(14,3)::text` })
    .from(stockMovements)
    .where(and(eq(stockMovements.productId, productId), sql`(${stockMovements.toLocationId} = ${locationId} or ${stockMovements.fromLocationId} = ${locationId})`));
  return { quantity: formatQty(parseQty(q?.q ?? '0')), value: parseMoney(v?.v ?? '0') };
}

/**
 * First-Expired-First-Out picking plan: usable (available, not expired) batches at a location, earliest expiry first,
 * then oldest receipt. Throws INSUFFICIENT_STOCK if the location cannot cover the quantity.
 */
export async function fefoPlan(tx: Pick<Database, 'select'>, productId: string, locationId: string, quantity: string, today = businessDate(new Date())) {
  const rows = await tx
    .select({ bal: stockBalances, batch: inventoryBatches })
    .from(stockBalances)
    .leftJoin(inventoryBatches, eq(inventoryBatches.id, stockBalances.batchId))
    .where(and(eq(stockBalances.productId, productId), eq(stockBalances.locationId, locationId), gt(stockBalances.onHand, '0')))
    .orderBy(sql`${inventoryBatches.expiryDate} ASC NULLS LAST`, asc(inventoryBatches.receivedAt));
  let remaining = parseQty(quantity);
  const plan: { batchId: string | null; batchNumber: string | null; expiryDate: string | null; quantity: string }[] = [];
  for (const r of rows) {
    if (remaining <= 0n) break;
    if (r.batch && (r.batch.status !== 'available' || (r.batch.expiryDate && r.batch.expiryDate < today))) continue;
    const take = parseQty(r.bal.onHand) < remaining ? parseQty(r.bal.onHand) : remaining;
    plan.push({ batchId: r.bal.batchId, batchNumber: r.batch?.batchNumber ?? null, expiryDate: r.batch?.expiryDate ?? null, quantity: formatQty(take) });
    remaining -= take;
  }
  if (remaining > 0n) throw new ApiError(409, 'INSUFFICIENT_STOCK', { productId, shortBy: formatQty(remaining) });
  return plan;
}

/** Usable on-hand at a location (excludes expired/quarantined batches) minus active reservations of other orders. */
export async function availableQuantity(tx: Pick<Database, 'select'>, productId: string, locationId: string, excludeOrderId?: string, today = businessDate(new Date())) {
  const rows = await tx.select({ bal: stockBalances, batch: inventoryBatches }).from(stockBalances).leftJoin(inventoryBatches, eq(inventoryBatches.id, stockBalances.batchId)).where(and(eq(stockBalances.productId, productId), eq(stockBalances.locationId, locationId)));
  let usable = '0';
  for (const r of rows) {
    if (r.batch && (r.batch.status !== 'available' || (r.batch.expiryDate && r.batch.expiryDate < today))) continue;
    usable = addQty(usable, r.bal.onHand);
  }
  const res = await tx.select({ q: stockReservations.quantity }).from(stockReservations).where(and(eq(stockReservations.productId, productId), eq(stockReservations.locationId, locationId), eq(stockReservations.status, 'active'), excludeOrderId ? ne(stockReservations.orderId, excludeOrderId) : undefined));
  const reserved = res.reduce((s, r) => addQty(s, r.q), '0');
  return { usable: formatQty(parseQty(usable)), reserved: formatQty(parseQty(reserved)), available: subQty(usable, reserved) };
}

