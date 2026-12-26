import { describe, it, expect } from 'vitest';
import { summarizeBuckets, withCurrentOption } from './buckets';

describe('summarizeBuckets', () => {
  const transactions = [
    { amount: '100.00', category: 'Savings' },
    { amount: '-40.00', category: 'Savings' },
    { amount: '5.00', category: null },
    { amount: '20.00', category: 'Old' },
    { amount: '-20.00', category: 'Old' },
  ];

  it('totals each bucket and shows empty active buckets', () => {
    expect(summarizeBuckets(transactions, ['Savings', 'New'])).toEqual({
      Savings: { total: 60, count: 2 },
      New: { total: 0, count: 0 },
      Uncategorized: { total: 5, count: 1 },
      Old: { total: 0, count: 2 },
    });
  });

  it('hides archived buckets once they are empty', () => {
    expect(summarizeBuckets(transactions, ['Savings'], ['Old'])).not.toHaveProperty('Old');
  });

  it('shows an archived bucket that holds money, so totals still add up', () => {
    const summary = summarizeBuckets([...transactions, { amount: '7.00', category: 'Old' }], ['Savings'], ['Old']);
    expect(summary.Old.total).toBe(7);
  });
});

describe('withCurrentOption', () => {
  it('adds a current value that is no longer offered', () => {
    expect(withCurrentOption(['A', 'B'], 'Archived')).toEqual(['Archived', 'A', 'B']);
  });

  it('leaves the options alone otherwise', () => {
    expect(withCurrentOption(['A', 'B'], 'A')).toEqual(['A', 'B']);
    expect(withCurrentOption(['A', 'B'], '')).toEqual(['A', 'B']);
    expect(withCurrentOption(['A', 'B'], null)).toEqual(['A', 'B']);
  });
});
