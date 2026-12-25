import { describe, expect, test } from 'vitest';
import { toLocalDateString } from './dates';
import { normalizeValue, valuesAreEqual } from './updateHandlers';

// A transaction dated 25 December, as the API returns it: local midnight in UTC
const stored = new Date(2026, 11, 25).toISOString();

describe('toLocalDateString', () => {
  test('gives the calendar day in local time, at any time of the day', () => {
    expect(toLocalDateString(stored)).toBe('2026-12-25');
    expect(toLocalDateString(new Date(2026, 11, 25, 23, 59))).toBe('2026-12-25');
    expect(toLocalDateString(new Date(2026, 0, 5, 0, 1))).toBe('2026-01-05');
  });

  test('gives an empty string for something that is not a date', () => {
    expect(toLocalDateString('nonsense')).toBe('');
  });
});

describe('date comparison when editing', () => {
  test('a stored date equals its own calendar day only', () => {
    expect(normalizeValue(stored, 'date')).toBe('2026-12-25');
    expect(valuesAreEqual(stored, '2026-12-25', 'date')).toBe(true);
    expect(valuesAreEqual(stored, '2026-12-24', 'date')).toBe(false);
    expect(valuesAreEqual(stored, '2026-12-26', 'date')).toBe(false);
  });
});
