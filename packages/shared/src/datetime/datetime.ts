/**
 * Timestamps are stored in UTC (timestamptz) and displayed in the business timezone (default Asia/Amman).
 */
import { intlLocale } from '../money/money';

export const DEFAULT_TIMEZONE = 'Asia/Amman';

export interface FormatDateOptions {
  locale: 'ar' | 'en';
  timeZone?: string;
  latinDigits?: boolean;
}

function toDate(value: Date | string | number): Date {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) throw new RangeError(`Invalid date: ${String(value)}`);
  return d;
}

export function formatDateTime(value: Date | string | number, opts: FormatDateOptions): string {
  return new Intl.DateTimeFormat(intlLocale(opts.locale, opts.latinDigits ?? true), {
    timeZone: opts.timeZone ?? DEFAULT_TIMEZONE,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(toDate(value));
}

export function formatDate(value: Date | string | number, opts: FormatDateOptions): string {
  return new Intl.DateTimeFormat(intlLocale(opts.locale, opts.latinDigits ?? true), {
    timeZone: opts.timeZone ?? DEFAULT_TIMEZONE,
    dateStyle: 'medium',
  }).format(toDate(value));
}

/** The calendar date (YYYY-MM-DD) of an instant in the business timezone. */
export function businessDate(value: Date | string | number, timeZone = DEFAULT_TIMEZONE): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(toDate(value));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Offset (ms) of a time zone from UTC at a given instant, via Intl (DST-safe). */
function zoneOffsetMs(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(instant));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/**
 * Wall-clock time in the business time zone ("2027-01-10T16:00" from <input type=datetime-local>) → UTC ISO string.
 * Independent of the device's own time zone.
 */
export function zonedLocalToIso(local: string, timeZone = DEFAULT_TIMEZONE): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(local);
  if (!m) throw new RangeError(`Invalid local date-time: ${local}`);
  const guess = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +(m[6] ?? 0));
  let utc = guess - zoneOffsetMs(guess, timeZone);
  utc = guess - zoneOffsetMs(utc, timeZone); // second pass handles DST boundaries
  return new Date(utc).toISOString();
}

/** UTC instant → "YYYY-MM-DDTHH:mm" wall-clock in the business time zone (for datetime-local inputs). */
export function isoToZonedLocal(value: Date | string, timeZone = DEFAULT_TIMEZONE): string {
  const d = toDate(value);
  const local = new Date(d.getTime() + zoneOffsetMs(d.getTime(), timeZone));
  return local.toISOString().slice(0, 16);
}

export function formatTime(value: Date | string | number, opts: FormatDateOptions): string {
  return new Intl.DateTimeFormat(intlLocale(opts.locale, opts.latinDigits ?? true), { timeZone: opts.timeZone ?? DEFAULT_TIMEZONE, timeStyle: 'short' }).format(toDate(value));
}
