import { describe, expect, it } from 'vitest';
import { DEFAULT_TIMEZONE, businessDate, formatDateTime } from '../src';

describe('datetime (store UTC, display Asia/Amman)', () => {
  it('defaults to Asia/Amman', () => {
    expect(DEFAULT_TIMEZONE).toBe('Asia/Amman');
  });

  it('computes the business date in Amman (UTC+3), not UTC', () => {
    // 22:30 UTC on 2026-11-27 is already 01:30 on 2026-11-28 in Amman.
    expect(businessDate('2026-11-27T22:30:00Z')).toBe('2026-11-28');
    expect(businessDate('2026-11-27T20:00:00Z')).toBe('2026-11-27');
  });

  it('formats in English and Arabic with Amman local time', () => {
    const en = formatDateTime('2026-11-27T09:00:00Z', { locale: 'en' });
    expect(en).toMatch(/12:00/);
    const ar = formatDateTime('2026-11-27T09:00:00Z', { locale: 'ar' });
    expect(ar).toMatch(/12:00/);
  });

  it('rejects invalid dates', () => {
    expect(() => formatDateTime('not-a-date', { locale: 'en' })).toThrow(RangeError);
  });
});
