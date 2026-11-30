/**
 * Daily operations — pure, tested calculations shared by the API and the UI.
 *  - computeSupplies: guest count → quantities per supply rule (integer math in thousandths, never floats).
 *  - dailyCartAvailability: free / booked cart units per Asia/Amman business day and cart type.
 *  - fillTemplate: {{variable}} substitution for customer messages.
 */
import { z } from 'zod';
import { businessDate, DEFAULT_TIMEZONE } from '../datetime/datetime';

export interface SupplyRule {
  id: string;
  cartTypeId: string | null;
  nameAr: string;
  nameEn: string;
  unitAr: string;
  unitEn: string;
  /** Quantity (up to 3 decimals, as a string) needed for every `perGuests` guests. */
  quantity: string;
  perGuests: number;
  /** Safety margin added before rounding up (0–100). */
  extraPercent: number;
  /** Never less than this (whole units, string). */
  minQuantity: string;
  sortOrder: number;
}

export interface SupplyLine {
  ruleId: string;
  nameAr: string;
  nameEn: string;
  unitAr: string;
  unitEn: string;
  /** Whole units, as a string. */
  quantity: string;
}

/** "2.5" → 2500 (thousandths). Accepts up to 3 decimals. */
function milli(v: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,3}))?$/.exec(v.trim());
  if (!m) throw new Error(`invalid quantity: ${v}`);
  return BigInt(m[1]!) * 1000n + BigInt((m[2] ?? '').padEnd(3, '0') || '0');
}
const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

export function computeSupplies(guestCount: number | null | undefined, rules: readonly SupplyRule[], cartTypeIds: readonly string[] = []): SupplyLine[] {
  if (!guestCount || guestCount <= 0) return [];
  const guests = BigInt(guestCount);
  return [...rules]
    .filter((r) => r.cartTypeId === null || cartTypeIds.includes(r.cartTypeId))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.nameEn.localeCompare(b.nameEn))
    .map((r) => {
      // need (thousandths) = quantity × guests / perGuests × (100 + extra) / 100, rounded up to a whole unit
      const numerator = milli(r.quantity) * guests * BigInt(100 + Math.round(r.extraPercent));
      const denominator = BigInt(r.perGuests) * 100n * 1000n;
      let whole = ceilDiv(numerator, denominator);
      const min = ceilDiv(milli(r.minQuantity), 1000n);
      if (whole < min) whole = min;
      return { ruleId: r.id, nameAr: r.nameAr, nameEn: r.nameEn, unitAr: r.unitAr, unitEn: r.unitEn, quantity: whole.toString() };
    });
}

export interface AvailabilityUnit {
  id: string;
  cartTypeId: string;
  /** False for units under maintenance / out of service: they are never offered. */
  bookable: boolean;
}
export interface AvailabilityReservation {
  resourceId: string;
  startsAt: Date;
  endsAt: Date;
}
export interface DayTypeAvailability {
  total: number;
  booked: number;
  free: number;
}

/** Days are YYYY-MM-DD business days in `timeZone`. A reservation touches every day from its start to the instant before it ends. */
export function dailyCartAvailability(days: readonly string[], units: readonly AvailabilityUnit[], reservations: readonly AvailabilityReservation[], timeZone = DEFAULT_TIMEZONE): Record<string, Record<string, DayTypeAvailability>> {
  const bookable = units.filter((u) => u.bookable);
  const typeOf = new Map(bookable.map((u) => [u.id, u.cartTypeId]));
  const busy = new Map<string, Set<string>>(); // day → unit ids
  const daySet = new Set(days);
  for (const r of reservations) {
    if (!typeOf.has(r.resourceId)) continue;
    const first = businessDate(r.startsAt, timeZone);
    const last = businessDate(new Date(r.endsAt.getTime() - 1), timeZone);
    for (let d = first, i = 0; d <= last && i < 62; i++) {
      if (daySet.has(d)) (busy.get(d) ?? busy.set(d, new Set()).get(d)!).add(r.resourceId);
      const n = new Date(`${d}T12:00:00Z`);
      n.setUTCDate(n.getUTCDate() + 1);
      d = n.toISOString().slice(0, 10);
    }
  }
  const totals = new Map<string, number>();
  for (const u of bookable) totals.set(u.cartTypeId, (totals.get(u.cartTypeId) ?? 0) + 1);
  const out: Record<string, Record<string, DayTypeAvailability>> = {};
  for (const day of days) {
    const row: Record<string, DayTypeAvailability> = {};
    for (const [type, total] of totals) {
      let booked = 0;
      for (const id of busy.get(day) ?? []) if (typeOf.get(id) === type) booked++;
      row[type] = { total, booked, free: total - booked };
    }
    out[day] = row;
  }
  return out;
}

export function fillTemplate(body: string, vars: Record<string, string>): string {
  return body.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_, k: string) => vars[k] ?? '');
}

// ───────────── API schemas (daily operations) ─────────────

const qty = z.string().trim().regex(/^\d{1,7}(\.\d{1,3})?$/);
const label = (max: number) => z.string().trim().min(1).max(max);

export const supplyRuleSchema = z.object({
  cartTypeId: z.uuid().nullable().default(null),
  nameAr: label(120),
  nameEn: label(120),
  unitAr: label(30),
  unitEn: label(30),
  quantity: qty.refine((v) => Number(v) > 0, { message: 'POSITIVE' }),
  perGuests: z.number().int().min(1).max(10_000).default(1),
  extraPercent: z.number().int().min(0).max(100).default(0),
  minQuantity: qty.default('0'),
  sortOrder: z.number().int().min(0).max(10_000).default(0),
  isActive: z.boolean().default(true),
});
export const supplyRuleUpdateSchema = supplyRuleSchema.partial().extend({ reason: z.string().trim().min(3).max(500) });

export const whatsappResendSchema = z.object({ idempotencyKey: z.string().trim().min(8).max(100), reason: z.string().trim().min(3).max(500) });
