import type { Database } from '@dj/db';
import { cartTypes, orderCartPackages, orderCarts, orderItems, orders, packageVersionItems, packageVersions, productCategories, productValuations, products, recipeVersionItems, recipeVersions, unitConversions, units } from '@dj/db';
import { type CostBreakdown, type Fils, lineCost, parseMoney, requiredQuantity, toDecimalString } from '@dj/shared';
import { and, eq, isNull, or } from "drizzle-orm";
import { getSettings } from './settings';

type Tx = Pick<Database, 'select'>;
const SCALE = 10_000n; // quantities: 4 decimals
const F_SCALE = 10_000_000_000n; // factors: 10 decimals

function toScaled(v: string, decimals: number, scale: bigint): bigint {
  const [w, f = ''] = v.split('.');
  return BigInt(w!) * scale + BigInt(f.padEnd(decimals, '0').slice(0, decimals) || '0');
}
function fromScaled(v: bigint): string {
  return `${v / SCALE}.${(v % SCALE).toString().padStart(4, '0')}`;
}
function addQty(a: string, b: string): string {
  return fromScaled(toScaled(a, 4, SCALE) + toScaled(b, 4, SCALE));
}

/** Converts a quantity between units (product-specific conversion first, then global; direct or inverse). null = no path. */
export async function convertQuantity(tx: Tx, productId: string, qty: string, fromUnitId: string, toUnitId: string): Promise<string | null> {
  if (fromUnitId === toUnitId) return qty;
  const rows = await tx
    .select()
    .from(unitConversions)
    .where(and(or(eq(unitConversions.productId, productId), isNull(unitConversions.productId)), or(and(eq(unitConversions.fromUnitId, fromUnitId), eq(unitConversions.toUnitId, toUnitId)), and(eq(unitConversions.fromUnitId, toUnitId), eq(unitConversions.toUnitId, fromUnitId)))));
  const pick = rows.find((r) => r.productId === productId) ?? rows.find((r) => r.productId === null);
  if (!pick) return null;
  const q = toScaled(qty, 4, SCALE);
  const f = toScaled(pick.factor, 10, F_SCALE);
  if (f === 0n) return null;
  const direct = pick.fromUnitId === fromUnitId;
  const res = direct ? (q * f + F_SCALE / 2n) / F_SCALE : (q * F_SCALE + f / 2n) / f;
  return fromScaled(res);
}

/**
 * Recompute calculated order items from the packages attached to each cart (spec §14):
 * product lines use their quantity basis; recipe lines scale by guests ÷ yield and add the preparation allowance.
 * Manually-added (is_additional) lines are kept. Returns the number of calculated lines.
 */
export async function recalculateOrderItems(tx: Database | Parameters<Parameters<Database['transaction']>[0]>[0], orderId: string): Promise<number> {
  const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
  if (!order) return 0;
  const guests = order.guestCount ?? 0;
  const carts = await tx.select({ oc: orderCarts, ct: cartTypes }).from(orderCarts).innerJoin(cartTypes, eq(cartTypes.id, orderCarts.cartTypeId)).where(eq(orderCarts.orderId, orderId));
  const agg = new Map<string, { orderCartId: string; productId: string; unitId: string; quantity: string; recipeVersionId: string | null }>();
  const add = (k: { orderCartId: string; productId: string; unitId: string; recipeVersionId: string | null }, qty: string) => {
    const key = `${k.orderCartId}|${k.productId}|${k.unitId}`;
    const prev = agg.get(key);
    agg.set(key, { ...k, quantity: prev ? addQty(prev.quantity, qty) : qty });
  };
  for (const { oc } of carts) {
    const hours = (oc.serviceMinutes / 60 + Number(oc.extraHours)).toFixed(2);
    const pkgs = await tx.select({ pv: packageVersions }).from(orderCartPackages).innerJoin(packageVersions, eq(packageVersions.id, orderCartPackages.packageVersionId)).where(eq(orderCartPackages.orderCartId, oc.id));
    for (const { pv } of pkgs) {
      const items = await tx.select().from(packageVersionItems).where(and(eq(packageVersionItems.packageVersionId, pv.id), eq(packageVersionItems.isOptional, false)));
      for (const it of items) {
        if (it.productId) {
          const [p] = await tx.select().from(products).where(eq(products.id, it.productId));
          if (!p) continue;
          add({ orderCartId: oc.id, productId: p.id, unitId: it.unitId ?? p.recipeUnitId, recipeVersionId: null }, requiredQuantity({ quantity: it.quantity, basis: it.quantityBasis, guests, hours }));
        } else if (it.recipeVersionId) {
          const [rv] = await tx.select().from(recipeVersions).where(eq(recipeVersions.id, it.recipeVersionId));
          if (!rv) continue;
          const ritems = await tx.select().from(recipeVersionItems).where(eq(recipeVersionItems.recipeVersionId, rv.id));
          for (const ri of ritems) {
            const perServing = fromScaled((toScaled(ri.quantity, 4, SCALE) * toScaled(it.quantity, 4, SCALE)) / SCALE);
            add({ orderCartId: oc.id, productId: ri.productId, unitId: ri.unitId, recipeVersionId: rv.id }, requiredQuantity({ quantity: perServing, basis: rv.yieldBasis, guests, hours, yieldQuantity: rv.yieldQuantity, allowancePercent: rv.prepAllowancePercent }));
          }
        }
      }
    }
  }
  await tx.delete(orderItems).where(and(eq(orderItems.orderId, orderId), eq(orderItems.isAdditional, false)));
  const values = [...agg.values()].map((v) => ({ orderId, orderCartId: v.orderCartId, productId: v.productId, unitId: v.unitId, recipeVersionId: v.recipeVersionId, quantity: v.quantity, calculatedQuantity: v.quantity, isAdditional: false }));
  if (values.length) await tx.insert(orderItems).values(values);
  return values.length;
}

export interface CostLine {
  itemId: string;
  productId: string;
  sku: string;
  nameAr: string;
  nameEn: string;
  quantity: string;
  unitCode: string;
  inventoryQuantity: string | null;
  unitCost: string | null;
  cost: string | null;
  bucket: keyof CostBreakdown;
  warning: 'NO_COST' | 'UNIT_CONVERSION_MISSING' | null;
}

const bucketFor = (categoryCode: string | null, isService: boolean): keyof CostBreakdown =>
  isService ? 'other' : categoryCode === 'consumables' || categoryCode === 'packaging' ? 'consumables' : categoryCode === 'equipment' ? 'equipment' : 'food';

/** Estimated event cost (spec §15). Missing costs or conversions are reported as warnings, never silently zero. */
export async function computeCosting(tx: Tx, orderId: string, manual: { equipment?: string; cartOperating?: string; other?: string } = {}) {
  const settings = await getSettings(tx as Database);
  const items = await tx
    .select({ item: orderItems, p: products, unitCode: units.code, catCode: productCategories.code, avgCost: productValuations.averageUnitCost, onHand: productValuations.quantityOnHand })
    .from(orderItems)
    .innerJoin(products, eq(products.id, orderItems.productId))
    .leftJoin(productValuations, eq(productValuations.productId, products.id))
    .innerJoin(units, eq(units.id, orderItems.unitId))
    .leftJoin(productCategories, eq(productCategories.id, products.categoryId))
    .where(eq(orderItems.orderId, orderId));
  const costs: CostBreakdown = { food: 0n, consumables: 0n, labour: 0n, transport: 0n, equipment: 0n, cartOperating: 0n, other: 0n };
  const lines: CostLine[] = [];
  for (const r of items) {
    const bucket = bucketFor(r.catCode, r.p.isService);
    const invQty = await convertQuantity(tx, r.p.id, r.item.quantity, r.item.unitId, r.p.inventoryUnitId);
    // Moving weighted average once the product has stock (spec §17); otherwise the standard cost (decision P3-13).
    const unitCost = r.onHand && Number(r.onHand) > 0 && r.avgCost && Number(r.avgCost) > 0 ? r.avgCost : r.p.standardCost;
    const warning = !unitCost ? 'NO_COST' : invQty === null ? 'UNIT_CONVERSION_MISSING' : null;
    const cost: Fils | null = warning ? null : lineCost(invQty!, unitCost!);
    if (cost !== null) costs[bucket] += cost;
    lines.push({ itemId: r.item.id, productId: r.p.id, sku: r.p.sku, nameAr: r.p.nameAr, nameEn: r.p.nameEn, quantity: r.item.quantity, unitCode: r.unitCode, inventoryQuantity: invQty, unitCost, cost: cost === null ? null : toDecimalString(cost), bucket, warning });
  }
  const carts = await tx.select({ oc: orderCarts, ct: cartTypes }).from(orderCarts).innerJoin(cartTypes, eq(cartTypes.id, orderCarts.cartTypeId)).where(eq(orderCarts.orderId, orderId));
  const hourCost = parseMoney(settings['pricing.labour_hour_cost']);
  for (const { oc, ct } of carts) {
    // labour hours per staff member = setup + service + cleanup + extra hours (in minutes, then × cost/hour)
    const minutes = BigInt(ct.setupMinutes + oc.serviceMinutes + ct.cleanupMinutes) + BigInt(Math.round(Number(oc.extraHours) * 60));
    costs.labour += (hourCost * BigInt(oc.staffCount) * minutes + 30n) / 60n;
  }
  if (carts.length) costs.transport += parseMoney(settings['pricing.transport_cost_per_trip']);
  costs.equipment += parseMoney(manual.equipment ?? '0');
  costs.cartOperating += parseMoney(manual.cartOperating ?? '0');
  costs.other += parseMoney(manual.other ?? '0');
  const warnings = [...new Set(lines.filter((l) => l.warning).map((l) => l.warning!))];
  if (hourCost === 0n && carts.length) warnings.push('LABOUR_RATE_NOT_SET' as never);
  return { costs, lines, warnings };
}

