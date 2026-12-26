/**
 * Yearly bills: { id, name, color, group_id, shared_by, costs: [{ year, annual_amount, note }] }, oldest year first.
 * Amounts are always stored per year. A year without its own cost carries over the latest
 * earlier one, so only bills that changed need an update.
 * Costs are what the whole bill costs. shared_by people split it evenly; totals and changes only
 * count the share of the user.
 * Bills and groups ({ id, name, color }) are kept in the order the user arranged them.
 */
import { getBillColor } from './billColors';
import { roundToCents } from './money';

export const FREQUENCIES = {
  annual: { label: 'Annual', per: 'per year', perYear: 1 },
  monthly: { label: 'Monthly', per: 'per month', perYear: 12 },
};

/** Most people that can share a bill, including the user. The server allows the same. */
export const MAX_SHARED_BY = 10;

/** A yearly amount as shown for the chosen frequency. */
export const fromAnnual = (annualAmount, frequency) => roundToCents(annualAmount / FREQUENCIES[frequency].perYear);

/** An amount entered for the chosen frequency, per year. */
export const toAnnual = (amount, frequency) => roundToCents(parseFloat(amount) * FREQUENCIES[frequency].perYear);

/**
 * What a bill costs in a year, or null before its first cost.
 * @returns {{ amount: number, note: string, year: number, isCarriedOver: boolean } | null}
 */
export const getCost = (bill, year) => {
  const cost = [...bill.costs].reverse().find(c => c.year <= year);
  if (!cost) return null;
  const isCarriedOver = cost.year !== year;
  return { amount: cost.annual_amount, note: isCarriedOver ? '' : (cost.note || ''), year: cost.year, isCarriedOver };
};

/**
 * The year to compare with: the latest one before this year with a cost for any of the bills.
 * Years without any are skipped, as they only repeat it. Without one, simply the year before.
 */
export const getPreviousYear = (bills, year) => {
  const earlier = bills.flatMap(bill => bill.costs.map(cost => cost.year)).filter(y => y < year);
  return earlier.length ? Math.max(...earlier) : year - 1;
};

/** Years to choose from to compare with, newest first: every earlier one since the first cost. */
export const getCompareYears = (bills, year) => {
  const first = Math.min(...bills.flatMap(bill => bill.costs.map(cost => cost.year)));
  return Array.from({ length: Math.max(0, Number.isFinite(first) ? year - first : 0) }, (_, i) => year - 1 - i);
};

/** What one person pays of an amount. */
export const getShare = (amount, sharedBy) => roundToCents(amount / sharedBy);

/**
 * A bill in one year, compared with what it cost in compareYear.
 * Amounts are for the whole bill, shares and the change for one person. Change is null when
 * there is nothing to compare.
 */
export const getBillYear = (bill, year, compareYear = year - 1) => {
  const cost = getCost(bill, year);
  const previous = getCost(bill, compareYear);
  const share = cost ? getShare(cost.amount, bill.shared_by) : null;
  const previousShare = previous ? getShare(previous.amount, bill.shared_by) : null;
  const change = cost && previous ? roundToCents(share - previousShare) : null;
  return {
    bill,
    year,
    amount: cost ? cost.amount : null,
    share,
    note: cost ? cost.note : '',
    isCarriedOver: Boolean(cost?.isCarriedOver),
    carriedOverFrom: cost?.isCarriedOver ? cost.year : null,
    previousAmount: previous ? previous.amount : null,
    previousShare,
    previousYear: previous ? previous.year : null,
    change,
    // Stopped in an earlier year and nothing recorded since. Not while it explains part of the change
    isInactive: Boolean(cost?.isCarriedOver) && cost.amount === 0 && !change,
  };
};

const compare = {
  name: (a, b) => a.bill.name.localeCompare(b.bill.name),
  amount: (a, b) => (a.amount ?? -1) - (b.amount ?? -1),
  share: (a, b) => (a.share ?? -1) - (b.share ?? -1),
  change: (a, b) => (a.change ?? -Infinity) - (b.change ?? -Infinity),
};

/** Order of the user, instead of a column. */
export const OWN_ORDER = 'own';

/** Sort by a column such as "amount-desc", or keep the user's own order. */
export const sortBillYears = (rows, sortBy) => {
  const [column, direction] = sortBy.split('-');
  if (!compare[column]) return rows;
  return [...rows].sort((a, b) => (direction === 'desc' ? -1 : 1) * compare[column](a, b));
};

/** Totals of one year for one person; fullTotal is for everyone. Without any earlier costs there is no change to show. */
export const summarizeYear = (rows) => {
  const sum = (amounts) => roundToCents(amounts.reduce((total, amount) => total + (amount || 0), 0));
  const total = sum(rows.map(row => row.share));
  const previousTotal = sum(rows.map(row => row.previousShare));
  const hasPrevious = rows.some(row => row.previousAmount !== null);
  return {
    total,
    fullTotal: sum(rows.map(row => row.amount)),
    change: hasPrevious ? roundToCents(total - previousTotal) : null,
    previousTotal,
    newCount: hasPrevious ? rows.filter(row => row.amount !== null && row.previousAmount === null).length : 0,
  };
};

/** The bills of each group, followed by those without one (group is null). */
export const splitByGroup = (rows, groups) => [
  ...groups.map(group => ({ group, rows: rows.filter(row => row.bill.group_id === group.id) })),
  { group: null, rows: rows.filter(row => !groups.some(group => group.id === row.bill.group_id)) },
];

/** Take an item out of a list and put it before or after another one. */
const moveNextTo = (items, item, targetId, isAfter) => {
  const rest = items.filter(i => i.id !== item.id);
  const index = rest.findIndex(i => i.id === targetId) + (isAfter ? 1 : 0);
  return [...rest.slice(0, index), item, ...rest.slice(index)];
};

const isSameOrder = (a, b) => a.every((item, i) => item.id === b[i].id);

/**
 * Move a bill next to another one, joining its group. Returns the same list if it is there already.
 */
export const moveBillNextTo = (bills, billId, target, isAfter) => {
  if (billId === target.id) return bills;
  const bill = bills.find(b => b.id === billId);
  const moved = moveNextTo(bills, { ...bill, group_id: target.group_id }, target.id, isAfter);
  const inGroup = (list) => list.filter(b => b.group_id === target.group_id);
  return bill.group_id === target.group_id && isSameOrder(inGroup(bills), inGroup(moved)) ? bills : moved;
};

/** Move a bill to the start of another group, or out of its group with null. */
export const moveBillToGroup = (bills, billId, groupId) => {
  const bill = bills.find(b => b.id === billId);
  return bill.group_id === groupId ? bills : [{ ...bill, group_id: groupId }, ...bills.filter(b => b.id !== billId)];
};

/** Move a group before or after another one. Returns the same list if it is there already. */
export const moveGroupNextTo = (groups, groupId, targetId, isAfter) => {
  if (groupId === targetId) return groups;
  const moved = moveNextTo(groups, groups.find(g => g.id === groupId), targetId, isAfter);
  return isSameOrder(groups, moved) ? groups : moved;
};

/** Every year of a bill up to lastYear, newest first, for its history. */
export const getBillHistory = (bill, lastYear) => {
  const last = Math.max(lastYear, bill.costs[bill.costs.length - 1].year);
  const history = [];
  for (let year = last; year >= bill.costs[0].year; year--) history.push(getBillYear(bill, year));
  return history;
};

export const TOTAL_ID = 'total';

/**
 * Data for the cost history chart: the years that have costs, and one series per bill, per group
 * and for all bills together, which has no color of its own. Amounts are the share of one person,
 * null before a bill starts and after it has stopped.
 */
export const buildCostHistory = (bills, groups = []) => {
  const recorded = bills.flatMap(bill => bill.costs.map(cost => cost.year));
  if (!recorded.length) return { years: [], series: [] };
  const first = Math.min(...recorded);
  const years = Array.from({ length: Math.max(...recorded) - first + 1 }, (_, i) => first + i);

  const billSeries = bills.map(bill => ({
    id: bill.id,
    name: bill.name,
    color: getBillColor(bill),
    isSum: false,
    points: years.map(year => {
      const point = getBillYear(bill, year);
      return { ...point, amount: point.isInactive ? null : point.share, fullAmount: bill.shared_by > 1 ? point.amount : null };
    }),
  }));
  const buildSum = (id, name, color, summedBills) => ({
    id,
    name,
    color,
    isSum: true,
    points: years.map(year => {
      const rows = summedBills.map(bill => getBillYear(bill, year));
      const { total, change } = summarizeYear(rows);
      const hasCosts = rows.some(row => row.amount !== null);
      return {
        year, amount: hasCosts ? total : null, change, previousYear: getPreviousYear(summedBills, year),
        note: '', isCarriedOver: false, carriedOverFrom: null,
      };
    }),
  });
  const groupSeries = groups
    .map(group => ({ group, groupBills: bills.filter(bill => bill.group_id === group.id) }))
    .filter(({ groupBills }) => groupBills.length > 0)
    .map(({ group, groupBills }) => buildSum(`group-${group.id}`, `${group.name} together`, getBillColor(group), groupBills));
  return { years, series: [...billSeries, ...groupSeries, buildSum(TOTAL_ID, 'All bills together', null, bills)] };
};
