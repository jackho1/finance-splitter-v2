import { describe, expect, test } from 'vitest';
import { formatMoney, roundToCents, sumAmounts } from './money';

describe('money helpers', () => {
  test('sums form amounts without floating point leftovers', () => {
    expect(sumAmounts([{ amount: '-1.10' }, { amount: '-2.20' }])).toBe(-3.3);
    expect(sumAmounts([{ amount: '' }, { amount: '5' }])).toBe(5);
    expect(sumAmounts([])).toBe(0);
  });

  test('a fully allocated amount leaves exactly zero, not -0', () => {
    expect(Object.is(roundToCents(-3.3 - sumAmounts([{ amount: '-1.10' }, { amount: '-2.20' }])), 0)).toBe(true);
    expect(Object.is(roundToCents(-0.0001), 0)).toBe(true);
  });

  test('formats amounts with sign, separators and cents', () => {
    expect(formatMoney(-1234.5)).toBe('-$1,234.50');
    expect(formatMoney('883')).toBe('$883.00');
    expect(formatMoney(-0.001)).toBe('$0.00');
  });
});
