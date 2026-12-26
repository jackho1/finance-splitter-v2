import { describe, it, expect } from 'vitest';
import { BILL_COLORS, getBillColor, suggestBillColor } from './billColors';

describe('bill colors', () => {
  const values = BILL_COLORS.map(color => color.value);

  it('has different colors', () => {
    expect(new Set(values).size).toBe(BILL_COLORS.length);
    expect(values.every(value => /^#[0-9a-f]{6}$/.test(value))).toBe(true);
  });

  it('uses the chosen color, or a default that depends on the id only', () => {
    expect(getBillColor({ id: 3, color: '#123456' })).toBe('#123456');
    expect(getBillColor({ id: 1, color: null })).toBe(values[0]);
    expect(getBillColor({ id: values.length + 2, color: null })).toBe(values[1]);
  });

  it('suggests the color that is used the least', () => {
    expect(suggestBillColor([])).toBe(values[0]);
    expect(suggestBillColor([{ id: 1 }, { id: 9, color: values[1] }])).toBe(values[2]);
    const all = values.map((color, i) => ({ id: i + 1, color }));
    expect(suggestBillColor(all)).toBe(values[0]);
    expect(suggestBillColor([...all, { id: 99, color: values[0] }])).toBe(values[1]);
  });
});
