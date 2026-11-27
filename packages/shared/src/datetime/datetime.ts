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
