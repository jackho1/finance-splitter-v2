import { describe, it, expect } from 'vitest';
import {
  buildCostHistory, fromAnnual, getBillHistory, getBillYear, getCompareYears, getCost, getPreviousYear, moveBillNextTo, moveBillToGroup, moveGroupNextTo,
  sortBillYears, splitByGroup, summarizeYear, toAnnual, TOTAL_ID,
} from './bills';

const bill = (id, name, costs) => ({
  id, name, shared_by: 1, costs: Object.entries(costs).map(([year, cost]) => ({ year: Number(year), ...(Array.isArray(cost) ? { annual_amount: cost[0], note: cost[1] } : { annual_amount: cost, note: null }) })),
});
const gas = bill(1, 'Gas', { 2023: 1200, 2024: [850, 'Used less'], 2026: 900 });
const insurance = bill(2, 'Car insurance', { 2023: 1800, 2024: [0, 'Sold the car'] });
const gym = bill(3, 'Gym', { 2024: 1019 });
const bills = [gas, insurance, gym];

describe('frequency', () => {
  it('converts between monthly and yearly amounts', () => {
    expect(fromAnnual(1200, 'monthly')).toBe(100);
    expect(fromAnnual(1000, 'monthly')).toBe(83.33);
    expect(toAnnual('83.33', 'monthly')).toBe(999.96);
    expect(toAnnual('1000', 'annual')).toBe(1000);
  });
});

describe('getCost', () => {
  it('uses the cost of the year, or carries over the latest earlier one without its note', () => {
    expect(getCost(gas, 2024)).toEqual({ amount: 850, note: 'Used less', year: 2024, isCarriedOver: false });
    expect(getCost(gas, 2025)).toEqual({ amount: 850, note: '', year: 2024, isCarriedOver: true });
    expect(getCost(gas, 2022)).toBeNull();
  });
});

describe('getBillYear', () => {
  it('compares with the year before', () => {
    expect(getBillYear(gas, 2024).change).toBe(-350);
    expect(getBillYear(gas, 2025).change).toBe(0);
    expect(getBillYear(gas, 2026).change).toBe(50);
  });

  it('has no change in the first year', () => {
    expect(getBillYear(gym, 2024)).toMatchObject({ amount: 1019, change: null });
    expect(getBillYear(gym, 2023)).toMatchObject({ amount: null, change: null });
  });

  it('is inactive in the years after a bill stopped, not in the year itself', () => {
    expect(getBillYear(insurance, 2024)).toMatchObject({ isInactive: false, change: -1800 });
    expect(getBillYear(insurance, 2025).isInactive).toBe(true);
  });

  it('compares with any earlier year', () => {
    expect(getBillYear(gas, 2026, 2023)).toMatchObject({ change: -300, previousAmount: 1200, previousYear: 2023 });
    expect(getBillYear(gym, 2026, 2023)).toMatchObject({ change: null, previousAmount: null });
  });

  it('is not inactive while its stop is part of the change', () => {
    expect(getBillYear(insurance, 2026, 2023)).toMatchObject({ isInactive: false, change: -1800 });
    expect(getBillYear(insurance, 2026, 2024).isInactive).toBe(true);
  });

  it('counts the change for one person of a shared bill, and keeps the full cost', () => {
    const rates = { ...bill(4, 'Council rates', { 2025: 1700.01, 2026: 1800 }), shared_by: 2 };
    expect(getBillYear(rates, 2026)).toMatchObject({ amount: 1800, share: 900, previousAmount: 1700.01, previousShare: 850.01, change: 49.99 });
    expect(getBillYear(rates, 2024)).toMatchObject({ amount: null, share: null, change: null });
  });
});

describe('sortBillYears', () => {
  const rows = bills.map(b => getBillYear(b, 2024));
  const names = (sortBy) => sortBillYears(rows, sortBy).map(row => row.bill.name);

  it('sorts by column and keeps the entry order otherwise', () => {
    expect(names('own')).toEqual(['Gas', 'Car insurance', 'Gym']);
    expect(names('amount-desc')).toEqual(['Gym', 'Gas', 'Car insurance']);
    expect(names('name-asc')).toEqual(['Car insurance', 'Gas', 'Gym']);
    expect(names('change-desc')).toEqual(['Gas', 'Car insurance', 'Gym']);
  });
});

describe('summarizeYear', () => {
  const summary = (year) => summarizeYear(bills.map(b => getBillYear(b, year)));

  it('adds up the year and compares it with the last, counting new bills', () => {
    expect(summary(2024)).toEqual({ total: 1869, fullTotal: 1869, change: -1131, previousTotal: 3000, newCount: 1 });
    expect(summary(2025)).toEqual({ total: 1869, fullTotal: 1869, change: 0, previousTotal: 1869, newCount: 0 });
  });

  it('shows no change without an earlier year', () => {
    expect(summary(2023)).toMatchObject({ total: 3000, change: null, newCount: 0 });
    expect(summarizeYear([])).toMatchObject({ total: 0, change: null });
  });
});

describe('summarizeYear with shared bills', () => {
  it('adds up the shares, and the full costs apart', () => {
    const rows = [{ ...gas, shared_by: 2 }, { ...gym, shared_by: 3 }].map(b => getBillYear(b, 2026));
    expect(summarizeYear(rows)).toMatchObject({ total: 789.67, fullTotal: 1919, change: 25, previousTotal: 764.67 });
  });
});

describe('getCompareYears', () => {
  it('lists every earlier year since the first cost, newest first', () => {
    expect(getCompareYears(bills, 2026)).toEqual([2025, 2024, 2023]);
    expect(getCompareYears(bills, 2023)).toEqual([]);
    expect(getCompareYears(bills, 2020)).toEqual([]);
    expect(getCompareYears([], 2026)).toEqual([]);
  });
});

describe('getPreviousYear', () => {
  it('is the latest earlier year with a cost for any bill, or the year before', () => {
    expect(getPreviousYear(bills, 2026)).toBe(2024); // nothing in 2025
    expect(getPreviousYear(bills, 2024)).toBe(2023);
    expect(getPreviousYear([gym], 2024)).toBe(2023);
    expect(getPreviousYear([], 2026)).toBe(2025);
  });

  it('is known per bill', () => {
    expect(getBillYear(gas, 2026)).toMatchObject({ change: 50, previousYear: 2024 });
  });
});

describe('getBillHistory', () => {
  it('lists every year from the newest, including carried-over ones', () => {
    expect(getBillHistory(gas, 2026).map(row => [row.year, row.amount, row.isCarriedOver])).toEqual([
      [2026, 900, false], [2025, 850, true], [2024, 850, false], [2023, 1200, false],
    ]);
    expect(getBillHistory(gas, 2024)[0].year).toBe(2026);
  });
});

describe('buildCostHistory', () => {
  const { years, series } = buildCostHistory(bills);
  const amounts = (id) => series.find(s => s.id === id).points.map(p => p.amount);

  it('spans all recorded years, with gaps before a bill starts and after it stops', () => {
    expect(years).toEqual([2023, 2024, 2025, 2026]);
    expect(amounts(1)).toEqual([1200, 850, 850, 900]);
    expect(amounts(2)).toEqual([1800, 0, null, null]);
    expect(amounts(3)).toEqual([null, 1019, 1019, 1019]);
  });

  it('adds a series for all bills together', () => {
    expect(amounts(TOTAL_ID)).toEqual([3000, 1869, 1869, 1919]);
  });

  it('adds a series for each group with bills, empty before its first cost', () => {
    const grouped = [{ ...gas, group_id: 7 }, { ...insurance, group_id: 7 }, { ...gym, group_id: 8 }];
    const groups = [{ id: 7, name: 'Car and gas' }, { id: 8, name: 'Health' }, { id: 9, name: 'Empty' }];
    const sums = buildCostHistory(grouped, groups).series.filter(s => s.isSum);
    expect(sums.map(s => [s.id, s.name, s.points.map(p => p.amount)])).toEqual([
      ['group-7', 'Car and gas together', [3000, 850, 850, 900]],
      ['group-8', 'Health together', [null, 1019, 1019, 1019]],
      [TOTAL_ID, 'All bills together', [3000, 1869, 1869, 1919]],
    ]);
  });

  it('shows the share of one person, and the full cost of shared bills', () => {
    const history = buildCostHistory([{ ...gas, shared_by: 2 }, gym]);
    expect(history.series.map(s => s.points.map(p => p.amount))).toEqual([[600, 425, 425, 450], [null, 1019, 1019, 1019], [600, 1444, 1444, 1469]]);
    expect(history.series.map(s => s.points.at(-1).fullAmount ?? null)).toEqual([900, null, null]);
  });

  it('is empty without bills', () => {
    expect(buildCostHistory([])).toEqual({ years: [], series: [] });
  });
});

describe('groups', () => {
  // A and D have no group, B and C are in group 1
  const list = [['A', null], ['B', 1], ['C', 1], ['D', null]].map(([id, group_id]) => ({ id, group_id }));
  const show = (items) => items.map(b => `${b.id}${b.group_id ?? ''}`).join(' ');
  const target = (id) => list.find(b => b.id === id);

  it('lists bills per group, and those without one last', () => {
    const sections = splitByGroup(list.map(bill => ({ bill })), [{ id: 2 }, { id: 1 }]);
    expect(sections.map(s => [s.group?.id, s.rows.map(row => row.bill.id).join('')])).toEqual([[2, ''], [1, 'BC'], [undefined, 'AD']]);
  });

  it('moves a bill next to another one and into its group', () => {
    expect(show(moveBillNextTo(list, 'D', target('B'), false))).toBe('A D1 B1 C1');
    expect(show(moveBillNextTo(list, 'A', target('C'), true))).toBe('B1 C1 A1 D');
    expect(show(moveBillNextTo(list, 'B', target('C'), true))).toBe('A C1 B1 D');
    expect(show(moveBillNextTo(list, 'C', target('D'), true))).toBe('A B1 D C');
  });

  it('returns the same list when the bill is there already, so a held row does not flicker', () => {
    expect(moveBillNextTo(list, 'B', target('C'), false)).toBe(list);
    expect(moveBillNextTo(list, 'A', target('D'), false)).toBe(list); // other groups in between do not count
    expect(moveBillNextTo(list, 'A', target('A'), true)).toBe(list);
    expect(moveBillToGroup(list, 'B', 1)).toBe(list);
  });

  it('moves a bill to the start of a group, or out of its group', () => {
    expect(show(moveBillToGroup(list, 'D', 1))).toBe('D1 A B1 C1');
    expect(show(moveBillToGroup(list, 'C', null))).toBe('C A B1 D');
  });

  it('moves a group', () => {
    const groups = [1, 2, 3].map(id => ({ id }));
    const ids = (moved) => moved.map(g => g.id).join('');
    expect(ids(moveGroupNextTo(groups, 1, 3, true))).toBe('231');
    expect(ids(moveGroupNextTo(groups, 3, 1, false))).toBe('312');
    expect(moveGroupNextTo(groups, 1, 2, false)).toBe(groups);
  });
});
