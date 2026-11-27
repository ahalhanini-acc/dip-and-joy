import { describe, expect, it } from 'vitest';
import { addQty, compareQty, costPerInventoryUnit, stockValue, subQty, toDecimalString, weightedAverage } from '../src';

describe('inventory arithmetic', () => {
  it('moving weighted average (worked example)', () => {
    // 10 kg @ 4.000 + 5 kg @ 5.500 → 15 kg @ 4.500
    expect(weightedAverage('10', '4', '5', '5.5')).toEqual({ quantity: '15.0000', averageUnitCost: '4.500000' });
    // from empty stock the average is the receipt cost
    expect(weightedAverage('0', '0', '3', '2.333333')).toEqual({ quantity: '3.0000', averageUnitCost: '2.333333' });
    // rounding half-up at 6 decimals: (1×1 + 2×2)/3 = 1.6666666… → 1.666667
    expect(weightedAverage('1', '1', '2', '2').averageUnitCost).toBe('1.666667');
  });

  it('rejects non-positive receipts and bad numbers', () => {
    expect(() => weightedAverage('1', '1', '0', '1')).toThrow(RangeError);
    expect(() => weightedAverage('1', '1', '-2', '1')).toThrow(RangeError);
    expect(() => weightedAverage('1', '1', '1.00001', '1')).toThrow(/decimals/);
  });

  it('values stock to the fil and converts purchase-unit cost to inventory units', () => {
    expect(toDecimalString(stockValue('2.5', '4.25'))).toBe('10.625');
    expect(toDecimalString(stockValue('0.3333', '1.000001'))).toBe('0.333');
    // a 12-piece box at 6.000 → 0.500000 per piece
    expect(costPerInventoryUnit('6', '1', '12')).toBe('0.500000');
    // 2 boxes (24 pcs) at 6.000/box → 0.500000 per piece
    expect(costPerInventoryUnit('6', '2', '24')).toBe('0.500000');
  });

  it('adds/subtracts/compares quantities exactly', () => {
    expect(addQty('0.1', '0.2')).toBe('0.3000');
    expect(subQty('1', '1.0001')).toBe('-0.0001');
    expect(compareQty('2.0000', '2')).toBe(0);
    expect(compareQty('1.9999', '2')).toBe(-1);
  });
});
