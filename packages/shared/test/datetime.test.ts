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

import { isoToZonedLocal, zonedLocalToIso } from '../src';
describe('Amman wall-clock ↔ UTC', () => {
  it('converts local business time to UTC regardless of device time zone', () => {
    expect(zonedLocalToIso('2027-01-10T16:00')).toBe('2027-01-10T13:00:00.000Z');
    expect(zonedLocalToIso('2027-01-10T01:30')).toBe('2027-01-09T22:30:00.000Z');
    expect(zonedLocalToIso('2027-01-10T16:00', 'Europe/London')).toBe('2027-01-10T16:00:00.000Z');
    expect(zonedLocalToIso('2027-07-10T16:00', 'Europe/London')).toBe('2027-07-10T15:00:00.000Z');
  });
  it('round-trips', () => {
    expect(isoToZonedLocal('2027-01-10T13:00:00.000Z')).toBe('2027-01-10T16:00');
    expect(isoToZonedLocal(zonedLocalToIso('2027-12-31T23:45'))).toBe('2027-12-31T23:45');
  });
  it('rejects garbage', () => expect(() => zonedLocalToIso('tomorrow')).toThrow(RangeError));
});
