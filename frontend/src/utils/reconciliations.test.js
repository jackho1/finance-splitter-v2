import { describe, it, expect } from 'vitest';
import { findAffectedReconciliations, findReconciliation, formatDateRange } from './reconciliations';

const reconciliation = (id, start_date, end_date, amount, extra = {}) => ({
  id, start_date, end_date, shares: [{ user_id: 1, amount, settled_at: null, ...extra }, { user_id: 2, amount: -10, settled_at: null }],
});
const transaction = (id, date, amount, extra = {}) => ({ id, date: `${date}T00:00:00`, amount, has_split: false, split_from_id: null, ...extra });

const june = reconciliation(1, '2026-06-01', '2026-06-07', -458.32);
const may = reconciliation(2, '2026-05-01', '2026-05-10', -720.22);

describe('formatDateRange', () => {
  it('is short and in local time', () => {
    expect(formatDateRange('2026-06-01', '2026-06-07')).toBe('1 Jun-7 Jun');
    expect(formatDateRange('2026-06-01', '2026-06-01')).toBe('1 Jun');
  });
});

describe('findReconciliation', () => {
  const find = (payment, reconciliations = [june, may], userId = 1) => findReconciliation(payment, reconciliations, userId);

  it('finds what a payment was for by the amount of that user', () => {
    expect(find(transaction(1, '2026-05-10', '-720.22'))).toBe(may);
    expect(find(transaction(1, '2026-06-07', '-458.32'))).toBe(june);
    expect(find(transaction(1, '2026-05-10', '-1.00'))).toBeUndefined();
    expect(find(transaction(1, '2026-06-07', '-458.32'), [june, may], 2)).toBeUndefined();
  });

  it('accepts a cent of rounding, but not the opposite sign', () => {
    expect(find(transaction(1, '2026-06-08', '-458.33'))).toBe(june);
    expect(find(transaction(1, '2026-06-08', '458.32'))).toBeUndefined();
  });

  it('picks the closest range and ignores implausible dates', () => {
    const later = reconciliation(3, '2026-06-08', '2026-06-14', -458.32);
    expect(find(transaction(1, '2026-06-08', '-458.32'), [later, june])).toBe(june);
    expect(find(transaction(1, '2026-06-15', '-458.32'), [june, later])).toBe(later);
    expect(find(transaction(1, '2026-01-01', '-458.32'))).toBeUndefined();
  });

  it('skips transactions and reconciliations that were dealt with', () => {
    const settled = reconciliation(3, '2026-06-01', '2026-06-07', -458.32, { settled_at: '2026-06-08' });
    expect(find(transaction(1, '2026-06-07', '-458.32'), [settled])).toBeUndefined();
    expect(find(transaction(1, '2026-06-07', '-458.32', { has_split: true }))).toBeUndefined();
    expect(find(transaction(1, '2026-06-07', '0.00'), [reconciliation(4, '2026-06-01', '2026-06-07', 0)])).toBeUndefined();
  });
});

describe('findAffectedReconciliations', () => {
  it('counts the shared transactions and skips the rest', () => {
    const first = { id: 1, transaction_ids: [1, 2, 3] };
    const second = { id: 2, transaction_ids: [3] };
    const third = { id: 3, transaction_ids: [9] };
    expect(findAffectedReconciliations([first, second, third], [2, 3, 4])).toEqual([
      { reconciliation: first, count: 2 },
      { reconciliation: second, count: 1 },
    ]);
  });
});
