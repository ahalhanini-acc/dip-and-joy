/**
 * DIP & JOY pricing engine (spec §15). Pure and decimal-safe: all money is bigint fils (JOD × 1000);
 * percentages are decimal strings with up to 4 decimals. Never uses floating point for money.
 *
 *   estimated cost = food + consumables + labour + transport + equipment + cart operating + other
 *   markup:        price = cost × (1 + markup)            (markup can exceed 100 %)
 *   target margin: price = cost ÷ (1 − margin)            (0 ≤ margin < 100 %, else rejected)
 *   gross margin % = (net revenue − cost) ÷ net revenue   ≠ markup % = (net revenue − cost) ÷ cost
 */
import { divRoundHalfUp, mulRatio, normalizeDigits, type Fils } from '../money/money';

export const PRICING_METHODS = ['manual_fixed', 'per_guest', 'package', 'cost_plus_markup', 'target_margin', 'combined'] as const;
export type PricingMethod = (typeof PRICING_METHODS)[number];

export interface CostBreakdown {
  food: Fils;
  consumables: Fils;
  labour: Fils;
  transport: Fils;
  equipment: Fils;
  cartOperating: Fils;
  other: Fils;
}

export interface PricingExtra {
  /** e.g. transport fee, extra service hours, additional staff, upgrades — always revenue lines. */
  kind: 'transportation' | 'extra_hours' | 'staff' | 'product' | 'service' | 'other';
  labelAr: string;
  labelEn: string;
  quantity: string;
  unitPrice: Fils;
}

export interface PricingInput {
  method: PricingMethod;
  guestCount: number;
  costs: CostBreakdown;
  manualPrice?: Fils | null;
  pricePerGuest?: Fils | null;
  packagePrice?: Fils | null;
  markupPercent?: string | null;
  targetMarginPercent?: string | null;
  minimumGuests?: number | null;
  minimumBookingValue?: Fils | null;
  extras?: PricingExtra[];
  discount?: { type: 'percent' | 'amount'; value: string } | null;
  taxRatePercent: string;
  pricesIncludeTax: boolean;
  depositPercent?: string | null;
}

export interface PricingLine {
  kind: 'base' | PricingExtra['kind'] | 'minimum_adjustment';
  labelAr: string;
  labelEn: string;
  quantity: string;
  unitPrice: Fils;
  total: Fils;
}

export interface PricingResult {
  estimatedCost: Fils;
  lines: PricingLine[];
  /** Before discount; tax-inclusive when pricesIncludeTax. */
  subtotal: Fils;
  discountAmount: Fils;
  /** Revenue excluding tax, after discount — the basis for profit. */
  netRevenue: Fils;
  taxAmount: Fils;
  total: Fils;
  deposit: Fils;
  grossProfit: Fils;
  /** Gross margin % of net revenue (2 decimals), null when revenue is 0. */
  marginPercent: string | null;
  /** Markup % on cost (2 decimals), null when cost is 0. */
  markupPercent: string | null;
  /** Discount as % of subtotal (2 decimals). */
  discountPercent: string;
}

export class PricingError extends Error {
  constructor(readonly code: 'INVALID_MARGIN' | 'INVALID_MARKUP' | 'INVALID_PERCENT' | 'MISSING_PRICE_INPUT' | 'INVALID_QUANTITY' | 'DISCOUNT_EXCEEDS_SUBTOTAL') {
    super(code);
  }
}

const PCT_SCALE = 10_000n; // 4 decimals

/** "16.5" → 165000n (percent × 10⁴). */
export function parsePercent(value: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,4}))?$/.exec(normalizeDigits(value.trim()));
  if (!m) throw new PricingError('INVALID_PERCENT');
  return BigInt(m[1]!) * PCT_SCALE + BigInt((m[2] ?? '').padEnd(4, '0') || '0');
}

/** Quantity strings ("2", "1.5") → scaled bigint (× 10⁴). */
function parseQty(value: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,4}))?$/.exec(normalizeDigits(value.trim()));
  if (!m) throw new PricingError('INVALID_QUANTITY');
  return BigInt(m[1]!) * PCT_SCALE + BigInt((m[2] ?? '').padEnd(4, '0') || '0');
}

const ONE_HUNDRED = 100n * PCT_SCALE;

/** a ÷ b as a percentage string with 2 decimals (half-up), e.g. 0.3333 → "33.33". */
function ratioPercent(numerator: bigint, denominator: bigint): string {
  const hundredths = divRoundHalfUp(numerator * 10_000n, denominator); // percent × 100
  const neg = hundredths < 0n;
  const abs = neg ? -hundredths : hundredths;
  return `${neg ? '-' : ''}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
}

export function totalCost(c: CostBreakdown): Fils {
  return c.food + c.consumables + c.labour + c.transport + c.equipment + c.cartOperating + c.other;
}

export function calculatePrice(input: PricingInput): PricingResult {
  if (!Number.isInteger(input.guestCount) || input.guestCount < 0) throw new PricingError('INVALID_QUANTITY');
  const cost = totalCost(input.costs);
  const billableGuests = BigInt(Math.max(input.guestCount, input.minimumGuests ?? 0));
  const need = <T>(v: T | null | undefined): T => {
    if (v === null || v === undefined) throw new PricingError('MISSING_PRICE_INPUT');
    return v;
  };

  let base: Fils;
  let baseLabel: [string, string] = ['قيمة الخدمة', 'Service'];
  let baseQty = '1';
  let baseUnit: Fils;
  switch (input.method) {
    case 'manual_fixed':
      base = need(input.manualPrice);
      baseUnit = base;
      break;
    case 'per_guest':
      baseUnit = need(input.pricePerGuest);
      base = baseUnit * billableGuests;
      baseQty = billableGuests.toString();
      baseLabel = ['سعر الضيف', 'Per guest'];
      break;
    case 'package':
      base = need(input.packagePrice);
      baseUnit = base;
      baseLabel = ['الباقة', 'Package'];
      break;
    case 'cost_plus_markup': {
      const markup = parsePercent(need(input.markupPercent));
      base = mulRatio(cost, ONE_HUNDRED + markup, ONE_HUNDRED);
      baseUnit = base;
      break;
    }
    case 'target_margin': {
      const margin = parsePercent(need(input.targetMarginPercent));
      if (margin >= ONE_HUNDRED) throw new PricingError('INVALID_MARGIN');
      base = mulRatio(cost, ONE_HUNDRED, ONE_HUNDRED - margin);
      baseUnit = base;
      break;
    }
    case 'combined': {
      if (input.pricePerGuest == null && input.packagePrice == null && input.manualPrice == null) throw new PricingError('MISSING_PRICE_INPUT');
      base = (input.pricePerGuest ?? 0n) * billableGuests + (input.packagePrice ?? 0n) + (input.manualPrice ?? 0n);
      baseUnit = base;
      break;
    }
  }

  const lines: PricingLine[] = [{ kind: 'base', labelAr: baseLabel[0], labelEn: baseLabel[1], quantity: baseQty, unitPrice: baseUnit, total: base }];
  for (const x of input.extras ?? []) {
    const q = parseQty(x.quantity);
    lines.push({ kind: x.kind, labelAr: x.labelAr, labelEn: x.labelEn, quantity: x.quantity, unitPrice: x.unitPrice, total: mulRatio(x.unitPrice, q, PCT_SCALE) });
  }
  let subtotal = lines.reduce((s, l) => s + l.total, 0n);
  if (input.minimumBookingValue && subtotal < input.minimumBookingValue) {
    const adj = input.minimumBookingValue - subtotal;
    lines.push({ kind: 'minimum_adjustment', labelAr: 'الحد الأدنى للحجز', labelEn: 'Minimum booking value', quantity: '1', unitPrice: adj, total: adj });
    subtotal = input.minimumBookingValue;
  }

  let discountAmount = 0n;
  if (input.discount) {
    if (input.discount.type === 'percent') {
      const pct = parsePercent(input.discount.value);
      if (pct > ONE_HUNDRED) throw new PricingError('INVALID_PERCENT');
      discountAmount = mulRatio(subtotal, pct, ONE_HUNDRED);
    } else {
      const m = /^(\d+)(?:\.(\d{1,3}))?$/.exec(normalizeDigits(input.discount.value.trim()));
      if (!m) throw new PricingError('INVALID_QUANTITY');
      discountAmount = BigInt(m[1]!) * 1000n + BigInt((m[2] ?? '').padEnd(3, '0') || '0');
    }
    if (discountAmount > subtotal) throw new PricingError('DISCOUNT_EXCEEDS_SUBTOTAL');
  }
  const afterDiscount = subtotal - discountAmount;
  const rate = parsePercent(input.taxRatePercent);
  if (rate >= ONE_HUNDRED) throw new PricingError('INVALID_PERCENT');
  let netRevenue: Fils;
  let taxAmount: Fils;
  let total: Fils;
  if (input.pricesIncludeTax) {
    total = afterDiscount;
    netRevenue = mulRatio(total, ONE_HUNDRED, ONE_HUNDRED + rate);
    taxAmount = total - netRevenue;
  } else {
    netRevenue = afterDiscount;
    taxAmount = mulRatio(netRevenue, rate, ONE_HUNDRED);
    total = netRevenue + taxAmount;
  }
  const depositPct = input.depositPercent ? parsePercent(input.depositPercent) : 0n;
  if (depositPct > ONE_HUNDRED) throw new PricingError('INVALID_PERCENT');
  const deposit = mulRatio(total, depositPct, ONE_HUNDRED);
  const grossProfit = netRevenue - cost;
  return {
    estimatedCost: cost,
    lines,
    subtotal,
    discountAmount,
    netRevenue,
    taxAmount,
    total,
    deposit,
    grossProfit,
    marginPercent: netRevenue === 0n ? null : ratioPercent(grossProfit, netRevenue),
    markupPercent: cost === 0n ? null : ratioPercent(grossProfit, cost),
    discountPercent: subtotal === 0n ? '0.00' : ratioPercent(discountAmount, subtotal),
  };
}

/** Compare two 2-decimal percentage strings (or null = −∞). */
export function percentLessThan(a: string | null, threshold: string): boolean {
  if (a === null) return true;
  const toInt = (s: string) => {
    const neg = s.startsWith('-');
    const [w, f = ''] = s.replace('-', '').split('.');
    const v = BigInt(w!) * 100n + BigInt(f.padEnd(2, '0').slice(0, 2) || '0');
    return neg ? -v : v;
  };
  return toInt(a) < toInt(threshold);
}

/**
 * Quantity needed for an event from a recipe or package line (spec §14):
 *   per_guest: qty × guests ÷ yield × (1 + allowance)   fixed: qty × (1 + allowance)   per_hour: qty × hours × (1 + allowance)
 * Returned as a decimal string with 4 decimals (rounded half-up).
 */
export function requiredQuantity(opts: { quantity: string; basis: 'per_guest' | 'fixed' | 'per_hour'; guests: number; hours?: string; yieldQuantity?: string; allowancePercent?: string }): string {
  const q = parseQty(opts.quantity);
  const y = opts.yieldQuantity ? parseQty(opts.yieldQuantity) : PCT_SCALE;
  if (y === 0n) throw new PricingError('INVALID_QUANTITY');
  const allowance = opts.allowancePercent ? parsePercent(opts.allowancePercent) : 0n;
  let scaled: bigint; // × 10⁴
  if (opts.basis === 'per_guest') scaled = divRoundHalfUp(q * BigInt(opts.guests) * PCT_SCALE, y);
  else if (opts.basis === 'per_hour') scaled = divRoundHalfUp(q * parseQty(opts.hours ?? '0'), PCT_SCALE);
  else scaled = q;
  const withAllowance = divRoundHalfUp(scaled * (ONE_HUNDRED + allowance), ONE_HUNDRED);
  return `${withAllowance / PCT_SCALE}.${(withAllowance % PCT_SCALE).toString().padStart(4, '0')}`;
}

/** cost = quantity (decimal string) × unit cost (decimal string, up to 6 dp) → fils (half-up). */
export function lineCost(quantity: string, unitCost: string): Fils {
  const q = parseQty(quantity);
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(unitCost.trim());
  if (!m) throw new PricingError('INVALID_QUANTITY');
  const micro = BigInt(m[1]!) * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0') || '0'); // JOD × 10⁶
  return divRoundHalfUp(q * micro, PCT_SCALE * 1000n); // → fils
}
