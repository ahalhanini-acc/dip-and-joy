/**
 * Decimal-safe inventory arithmetic (spec §17). Quantities: 4 decimals; unit costs: 6 decimals; money: fils.
 * Valuation method: MOVING WEIGHTED AVERAGE per product (company-wide).
 */
import { divRoundHalfUp, type Fils } from '../money/money';

export const QTY_SCALE = 10_000n;
export const COST_SCALE = 1_000_000n;

function parseScaled(value: string, decimals: number, scale: bigint, allowNegative = false): bigint {
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(String(value).trim());
  if (!m || (m[1] && !allowNegative)) throw new RangeError(`Invalid decimal: ${value}`);
  const frac = (m[3] ?? '').padEnd(decimals, '0');
  if (frac.length > decimals && /[1-9]/.test(frac.slice(decimals))) throw new RangeError(`Too many decimals (max ${decimals}): ${value}`);
  const v = BigInt(m[2]!) * scale + BigInt(frac.slice(0, decimals) || '0');
  return m[1] ? -v : v;
}
function format(v: bigint, decimals: number, scale: bigint): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  return `${neg ? '-' : ''}${a / scale}.${(a % scale).toString().padStart(decimals, '0')}`;
}

export const parseQty = (v: string, allowNegative = false) => parseScaled(v, 4, QTY_SCALE, allowNegative);
export const formatQty = (v: bigint) => format(v, 4, QTY_SCALE);
export const parseUnitCost = (v: string) => parseScaled(v, 6, COST_SCALE);
export const formatUnitCost = (v: bigint) => format(v, 6, COST_SCALE);

export const addQty = (a: string, b: string) => formatQty(parseQty(a, true) + parseQty(b, true));
export const subQty = (a: string, b: string) => formatQty(parseQty(a, true) - parseQty(b, true));
export const compareQty = (a: string, b: string) => {
  const d = parseQty(a, true) - parseQty(b, true);
  return d === 0n ? 0 : d > 0n ? 1 : -1;
};

/** Value of a quantity at a unit cost, rounded half-up to the fil. */
export function stockValue(quantity: string, unitCost: string): Fils {
  return divRoundHalfUp(parseQty(quantity, true) * parseUnitCost(unitCost), QTY_SCALE * 1000n);
}

/**
 * Moving weighted average after receiving `qty` at `cost`:
 *   newAvg = (q0 × avg0 + q × cost) ÷ (q0 + q)       (6 decimals, half-up)
 * Receiving into zero/negative-free stock simply takes the receipt cost.
 */
export function weightedAverage(q0: string, avg0: string, qty: string, cost: string): { quantity: string; averageUnitCost: string } {
  const Q0 = parseQty(q0);
  const Q = parseQty(qty);
  if (Q <= 0n) throw new RangeError('Receipt quantity must be positive');
  const total = Q0 + Q;
  const numerator = Q0 * parseUnitCost(avg0) + Q * parseUnitCost(cost); // qty×1e4 · cost×1e6
  return { quantity: formatQty(total), averageUnitCost: formatUnitCost(divRoundHalfUp(numerator, total)) };
}

/** Unit cost per inventory unit from a cost per purchase unit and a conversion (1 purchase unit = factor inventory units). */
export function costPerInventoryUnit(costPerPurchaseUnit: string, purchaseQty: string, inventoryQty: string): string {
  const total = parseUnitCost(costPerPurchaseUnit) * parseQty(purchaseQty); // ×1e6 ×1e4
  return formatUnitCost(divRoundHalfUp(total, parseQty(inventoryQty)));
}

/** Unit cost (6 dp, half-up) of `quantity` units worth `value` fils — inverse of stockValue(). */
export function unitCostFromValue(value: Fils, quantity: string): string {
  const q = parseQty(quantity);
  if (q <= 0n) throw new RangeError('Quantity must be positive');
  return formatUnitCost(divRoundHalfUp(value * 1000n * QTY_SCALE, q));
}
