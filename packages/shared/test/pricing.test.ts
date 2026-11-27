import { describe, expect, it } from 'vitest';
import { type CostBreakdown, type PricingInput, PricingError, calculatePrice, lineCost, parseMoney, percentLessThan, requiredQuantity, toDecimalString } from '../src';

const zero: CostBreakdown = { food: 0n, consumables: 0n, labour: 0n, transport: 0n, equipment: 0n, cartOperating: 0n, other: 0n };
const cost100: CostBreakdown = { ...zero, food: parseMoney('60'), labour: parseMoney('25'), transport: parseMoney('15') };
const base = (over: Partial<PricingInput>): PricingInput => ({ method: 'manual_fixed', guestCount: 50, costs: cost100, taxRatePercent: '0', pricesIncludeTax: false, ...over });
const s = (f: bigint) => toDecimalString(f);

describe('pricing engine — methods', () => {
  it('cost-plus markup: 100 + 40 % = 140; margin 28.57 % ≠ markup 40 %', () => {
    const r = calculatePrice(base({ method: 'cost_plus_markup', markupPercent: '40' }));
    expect(s(r.estimatedCost)).toBe('100.000');
    expect(s(r.netRevenue)).toBe('140.000');
    expect(r.markupPercent).toBe('40.00');
    expect(r.marginPercent).toBe('28.57');
  });

  it('target margin: 100 ÷ (1 − 40 %) = 166.667; margin 40 %', () => {
    const r = calculatePrice(base({ method: 'target_margin', targetMarginPercent: '40' }));
    expect(s(r.netRevenue)).toBe('166.667');
    expect(r.marginPercent).toBe('40.00');
    expect(r.markupPercent).toBe('66.67');
  });

  it('rejects target margins ≥ 100 % (no division by zero) and missing inputs', () => {
    expect(() => calculatePrice(base({ method: 'target_margin', targetMarginPercent: '100' }))).toThrow(PricingError);
    expect(() => calculatePrice(base({ method: 'target_margin', targetMarginPercent: '120' }))).toThrow(/INVALID_MARGIN/);
    expect(() => calculatePrice(base({ method: 'manual_fixed' }))).toThrow(/MISSING_PRICE_INPUT/);
    expect(() => calculatePrice(base({ method: 'cost_plus_markup', markupPercent: '-5' }))).toThrow(/INVALID_PERCENT/);
  });

  it('markup above 100 % is allowed (it is not a margin)', () => {
    expect(s(calculatePrice(base({ method: 'cost_plus_markup', markupPercent: '150' })).netRevenue)).toBe('250.000');
  });

  it('per guest with minimum guests', () => {
    const r = calculatePrice(base({ method: 'per_guest', pricePerGuest: parseMoney('2.5'), guestCount: 30, minimumGuests: 50 }));
    expect(r.lines[0]).toMatchObject({ quantity: '50' });
    expect(s(r.subtotal)).toBe('125.000');
  });

  it('package + extras + minimum booking value + combined', () => {
    const r = calculatePrice(base({ method: 'package', packagePrice: parseMoney('120'), extras: [{ kind: 'extra_hours', labelAr: 'ساعة', labelEn: 'Hour', quantity: '1.5', unitPrice: parseMoney('20') }], minimumBookingValue: parseMoney('200') }));
    expect(r.lines.map((l) => s(l.total))).toEqual(['120.000', '30.000', '50.000']);
    expect(s(r.subtotal)).toBe('200.000');
    const c = calculatePrice(base({ method: 'combined', pricePerGuest: parseMoney('1'), packagePrice: parseMoney('100'), guestCount: 40 }));
    expect(s(c.subtotal)).toBe('140.000');
  });
});

describe('pricing engine — discount, tax, deposit', () => {
  it('tax-exclusive: 16 % on net after discount', () => {
    const r = calculatePrice(base({ manualPrice: parseMoney('150'), discount: { type: 'percent', value: '10' }, taxRatePercent: '16', depositPercent: '30' }));
    expect(s(r.discountAmount)).toBe('15.000');
    expect(s(r.netRevenue)).toBe('135.000');
    expect(s(r.taxAmount)).toBe('21.600');
    expect(s(r.total)).toBe('156.600');
    expect(s(r.deposit)).toBe('46.980');
    expect(r.discountPercent).toBe('10.00');
    expect(s(r.grossProfit)).toBe('35.000');
  });

  it('tax-inclusive: tax is extracted from the gross price', () => {
    const r = calculatePrice(base({ manualPrice: parseMoney('116'), taxRatePercent: '16', pricesIncludeTax: true }));
    expect(s(r.total)).toBe('116.000');
    expect(s(r.netRevenue)).toBe('100.000');
    expect(s(r.taxAmount)).toBe('16.000');
    expect(r.marginPercent).toBe('0.00');
  });

  it('fixed discount cannot exceed the subtotal; zero revenue has no margin', () => {
    expect(() => calculatePrice(base({ manualPrice: parseMoney('10'), discount: { type: 'amount', value: '10.001' } }))).toThrow(/DISCOUNT_EXCEEDS_SUBTOTAL/);
    const r = calculatePrice(base({ manualPrice: 0n }));
    expect(r.marginPercent).toBeNull();
  });

  it('never produces fractions of a fil and rounds half-up', () => {
    const r = calculatePrice(base({ manualPrice: parseMoney('0.005'), taxRatePercent: '10' }));
    expect(s(r.taxAmount)).toBe('0.001'); // 0.0005 → 0.001
  });

  it('compares margin thresholds', () => {
    expect(percentLessThan('19.99', '20')).toBe(true);
    expect(percentLessThan('20.00', '20')).toBe(false);
    expect(percentLessThan('-5.00', '0')).toBe(true);
    expect(percentLessThan(null, '0')).toBe(true);
  });
});

describe('quantities & line cost', () => {
  it('per guest, per batch (yield), fixed and per hour with preparation allowance', () => {
    expect(requiredQuantity({ quantity: '0.05', basis: 'per_guest', guests: 120, allowancePercent: '10' })).toBe('6.6000');
    expect(requiredQuantity({ quantity: '2', basis: 'per_guest', guests: 25, yieldQuantity: '10', allowancePercent: '5' })).toBe('5.2500');
    expect(requiredQuantity({ quantity: '3', basis: 'fixed', guests: 999 })).toBe('3.0000');
    expect(requiredQuantity({ quantity: '0.5', basis: 'per_hour', guests: 0, hours: '2.5' })).toBe('1.2500');
  });
  it('line cost = quantity × unit cost, to the fil', () => {
    expect(s(lineCost('6.6', '4.25'))).toBe('28.050');
    expect(s(lineCost('0.3333', '1.000001'))).toBe('0.333');
  });
});
