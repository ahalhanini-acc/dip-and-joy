import { describe, expect, it } from 'vitest';
import { divRoundHalfUp, formatMoney, mulRatio, normalizeDigits, parseMoney, percentOf, sumMoney, toDecimalString } from '../src';

describe('money (JOD, 3 decimals, bigint fils)', () => {
  it('parses decimal strings exactly', () => {
    expect(parseMoney('12')).toBe(12000n);
    expect(parseMoney('12.5')).toBe(12500n);
    expect(parseMoney('0.001')).toBe(1n);
    expect(parseMoney('-3.250')).toBe(-3250n);
    expect(parseMoney('1,234.567')).toBe(1234567n);
  });

  it('accepts Arabic-Indic digits and Arabic decimal separator', () => {
    expect(normalizeDigits('١٢٫٥')).toBe('12.5');
    expect(parseMoney('١٢٫٥')).toBe(12500n);
    expect(parseMoney('۱۰')).toBe(10000n);
  });

  it('rejects more than 3 decimals and garbage (no silent rounding of input)', () => {
    expect(() => parseMoney('1.2345')).toThrow(RangeError);
    expect(() => parseMoney('abc')).toThrow(RangeError);
    expect(() => parseMoney('')).toThrow(RangeError);
    expect(() => parseMoney('1e3')).toThrow(RangeError);
  });

  it('round-trips to canonical numeric(14,3) strings', () => {
    expect(toDecimalString(12500n)).toBe('12.500');
    expect(toDecimalString(1n)).toBe('0.001');
    expect(toDecimalString(-1n)).toBe('-0.001');
    expect(toDecimalString(0n)).toBe('0.000');
  });

  it('avoids floating point error (0.1 + 0.2)', () => {
    expect(toDecimalString(parseMoney('0.1') + parseMoney('0.2'))).toBe('0.300');
    expect(toDecimalString(sumMoney([parseMoney('0.1'), parseMoney('0.2'), parseMoney('0.3')]))).toBe('0.600');
  });

  it('rounds half away from zero', () => {
    expect(divRoundHalfUp(5n, 2n)).toBe(3n);
    expect(divRoundHalfUp(-5n, 2n)).toBe(-3n);
    expect(divRoundHalfUp(4n, 3n)).toBe(1n);
    expect(() => divRoundHalfUp(1n, 0n)).toThrow(RangeError);
  });

  it('applies ratios and percentages to the fils', () => {
    expect(mulRatio(10000n, 1n, 3n)).toBe(3333n);
    expect(percentOf(parseMoney('100'), '16')).toBe(parseMoney('16'));
    expect(percentOf(parseMoney('10.005'), '50')).toBe(5003n); // 5.0025 → 5.003
    expect(percentOf(parseMoney('200'), '7.5')).toBe(parseMoney('15'));
    expect(() => percentOf(1000n, '1.00001')).toThrow(RangeError);
  });

  it('formats JOD with 3 decimals in both locales (Latin digits by default)', () => {
    const en = formatMoney(parseMoney('1234.5'), { locale: 'en' });
    expect(en).toMatch(/1,234\.500/);
    expect(en).toMatch(/JOD|JD/);
    const ar = formatMoney(parseMoney('1234.5'), { locale: 'ar' });
    expect(ar).toMatch(/1[,٬]?234[.٫]500/);
    const arIndic = formatMoney(parseMoney('5'), { locale: 'ar', latinDigits: false, withCurrency: false });
    expect(arIndic).toMatch(/٥/);
  });
});
