import { DEFAULT_TIMEZONE, businessDate } from '@dj/shared';

/**
 * Today's calendar date (YYYY-MM-DD) in the business time zone (Asia/Amman by default), for form defaults.
 * Never take the date part of `toISOString()` for "today": that is the UTC date, i.e. "yesterday" between 00:00 and
 * 03:00 in Amman (FE-18). Pass `useFormat().timeZone` when the business setting is available.
 */
export function todayInBusinessTz(timeZone: string = DEFAULT_TIMEZONE): string {
  return businessDate(new Date(), timeZone);
}
