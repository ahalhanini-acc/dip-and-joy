import { describe, expect, it } from 'vitest';
import { nextOccurrence } from '../src/tasks/recurrence';

// Asia/Amman is UTC+3 all year.
describe('nextOccurrence', () => {
  it('daily: next 08:00 Amman after the given instant', () => {
    expect(nextOccurrence('FREQ=DAILY', new Date('2026-12-01T04:00:00Z')).toISOString()).toBe('2026-12-01T05:00:00.000Z');
    expect(nextOccurrence('FREQ=DAILY', new Date('2026-12-01T05:00:00Z')).toISOString()).toBe('2026-12-02T05:00:00.000Z');
  });
  it('weekly by day', () => {
    // 2026-12-01 is a Tuesday
    expect(nextOccurrence('FREQ=WEEKLY;BYDAY=TH,SU', new Date('2026-12-01T10:00:00Z')).toISOString()).toBe('2026-12-03T05:00:00.000Z');
  });
  it('monthly clamps to the last day', () => {
    expect(nextOccurrence('FREQ=MONTHLY;BYMONTHDAY=31', new Date('2027-02-01T10:00:00Z')).toISOString()).toBe('2027-02-28T05:00:00.000Z');
  });
});
