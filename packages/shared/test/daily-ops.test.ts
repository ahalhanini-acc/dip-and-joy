import { describe, expect, it } from 'vitest';
import { computeSupplies, dailyCartAvailability, fillTemplate } from '../src/operations/daily-ops';

describe('computeSupplies (guest count → quantities)', () => {
  const rule = (o: Partial<Parameters<typeof computeSupplies>[1][number]>) => ({ id: 'r', nameAr: 'كاسات', nameEn: 'Cups', unitAr: 'حبة', unitEn: 'pcs', quantity: '1', perGuests: 1, extraPercent: 0, minQuantity: '0', cartTypeId: null, sortOrder: 0, ...o });

  it('quantity per N guests, rounded UP to whole units', () => {
    expect(computeSupplies(120, [rule({ quantity: '1', perGuests: 1 })])[0]!.quantity).toBe('120');
    expect(computeSupplies(120, [rule({ quantity: '1', perGuests: 50 })])[0]!.quantity).toBe('3'); // 2.4 → 3 packs
    expect(computeSupplies(7, [rule({ quantity: '2.5', perGuests: 1 })])[0]!.quantity).toBe('18'); // 17.5 → 18
  });
  it('adds the safety margin before rounding and respects the minimum', () => {
    expect(computeSupplies(100, [rule({ extraPercent: 10 })])[0]!.quantity).toBe('110');
    expect(computeSupplies(3, [rule({ minQuantity: '20' })])[0]!.quantity).toBe('20');
  });
  it('no float drift: 0.1 × 30 guests = 3', () => {
    expect(computeSupplies(30, [rule({ quantity: '0.1' })])[0]!.quantity).toBe('3');
  });
  it('rules for another cart type are skipped; general rules always apply; sorted by sortOrder', () => {
    const out = computeSupplies(10, [rule({ id: 'b', sortOrder: 2 }), rule({ id: 'x', cartTypeId: 'other' }), rule({ id: 'a', sortOrder: 1, cartTypeId: 'choc' })], ['choc']);
    expect(out.map((r) => r.ruleId)).toEqual(['a', 'b']);
  });
  it('guest count missing or zero → empty list (nothing guessed)', () => {
    expect(computeSupplies(null, [rule({})])).toEqual([]);
    expect(computeSupplies(0, [rule({})])).toEqual([]);
  });
});

describe('dailyCartAvailability (Asia/Amman days)', () => {
  const units = [
    { id: 'u1', cartTypeId: 't1', bookable: true },
    { id: 'u2', cartTypeId: 't1', bookable: true },
    { id: 'u3', cartTypeId: 't1', bookable: false }, // under maintenance: never counted as free
  ];
  it('counts a unit as busy on every Amman day its reservation touches', () => {
    // 2027-03-10 22:30 Amman (19:30Z) → 2027-03-11 01:00 Amman: spans two business days
    const res = [{ resourceId: 'u1', startsAt: new Date('2027-03-10T19:30:00Z'), endsAt: new Date('2027-03-10T22:00:00Z') }];
    const out = dailyCartAvailability(['2027-03-10', '2027-03-11', '2027-03-12'], units, res);
    expect(out['2027-03-10']!.t1).toEqual({ total: 2, booked: 1, free: 1 });
    expect(out['2027-03-11']!.t1).toEqual({ total: 2, booked: 1, free: 1 });
    expect(out['2027-03-12']!.t1).toEqual({ total: 2, booked: 0, free: 2 });
  });
  it('two reservations on the same unit and day count once; a fully booked day shows 0 free', () => {
    const d = (h: number) => new Date(`2027-03-15T${String(h).padStart(2, '0')}:00:00+03:00`);
    const res = [
      { resourceId: 'u1', startsAt: d(10), endsAt: d(12) },
      { resourceId: 'u1', startsAt: d(16), endsAt: d(18) },
      { resourceId: 'u2', startsAt: d(14), endsAt: d(20) },
    ];
    expect(dailyCartAvailability(['2027-03-15'], units, res)['2027-03-15']!.t1).toEqual({ total: 2, booked: 2, free: 0 });
  });
  it('a reservation ending exactly at midnight does not block the next day', () => {
    const res = [{ resourceId: 'u1', startsAt: new Date('2027-03-20T18:00:00+03:00'), endsAt: new Date('2027-03-21T00:00:00+03:00') }];
    expect(dailyCartAvailability(['2027-03-21'], units, res)['2027-03-21']!.t1!.booked).toBe(0);
  });
});

describe('fillTemplate', () => {
  it('replaces known variables and leaves no placeholders', () => {
    expect(fillTemplate('مرحبا {{customer_name}}، موعدنا {{event_date}} {{unknown}}', { customer_name: 'سارة', event_date: '2027-01-01' })).toBe('مرحبا سارة، موعدنا 2027-01-01 ');
  });
});
