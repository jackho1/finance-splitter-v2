import { describe, it, expect } from 'vitest';
import {
  buildDepositSplit, calculatePlan, distributeCents, findChangedCosts,
  findMatchingDeposits, findPendingDeposits, getDepositMonth,
} from './splitPlan';

const plan = {
  id: 1,
  name: 'Mortgage',
  contributors: [
    { user_id: 11, name: 'Alex', match_text: 'xx1111', deposit: 4000, allocations: [{ bucket: 'Alexs Savings', amount: 1000 }] },
    { user_id: 22, name: 'Sam', match_text: 'xx2222', deposit: 4000, allocations: [{ bucket: 'Sams Savings', amount: 1000 }] },
  ],
  costs: [{ name: 'Loan', bucket: 'Mortgage', amount: 4234, match_text: 'Loan Repayment' }],
  leftover_bucket: 'Extra Repayments',
  leftover_mode: 'equal',
};
const withContributors = (changes) => ({
  ...plan, contributors: plan.contributors.map((c, i) => ({ ...c, ...changes[i] })),
});
const amounts = (contributor) => Object.fromEntries(contributor.lines.map(l => [l.bucket, l.amount]));
const sumLines = (contributor) => contributor.lines.reduce((s, l) => s + Math.round(l.amount * 100), 0);
const deposit = (overrides) => ({ id: 7, date: '2026-06-01T00:00:00', description: 'Transfer from xx1111', amount: '4000.00', category: null, has_split: false, split_from_id: null, ...overrides });

describe('distributeCents', () => {
  it('never loses a cent', () => {
    expect(distributeCents(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(distributeCents(1, [1, 1])).toEqual([1, 0]);
    expect(distributeCents(500, [0, 0])).toEqual([0, 0]);
  });
});

describe('calculatePlan', () => {
  it('shares what is left after savings and the repayment', () => {
    const { error, leftover, contributors } = calculatePlan(plan);
    expect(error).toBeNull();
    expect(leftover).toBe(1766);
    contributors.forEach(c => expect(c.leftover).toBe(883));
    expect(amounts(contributors[0])).toEqual({ 'Alexs Savings': 1000, Mortgage: 2117, 'Extra Repayments': 883 });
  });

  it('follows a changed repayment and changed savings', () => {
    const changed = withContributors([{ allocations: [{ bucket: 'Alexs Savings', amount: 1500 }] }, {}]);
    const { contributors } = calculatePlan({ ...changed, costs: [{ ...plan.costs[0], amount: 4072 }] });
    // (8000 - 2500 - 4072) / 2
    expect(contributors.map(c => c.leftover)).toEqual([714, 714]);
    expect(amounts(contributors[0]).Mortgage + amounts(contributors[1]).Mortgage).toBe(4072);
  });

  it('lets each contributor keep their own leftover', () => {
    const changed = withContributors([{ deposit: 5000 }, {}]);
    const { contributors } = calculatePlan({ ...changed, leftover_mode: 'own' });
    expect(contributors.map(c => amounts(c).Mortgage)).toEqual([2117, 2117]);
    expect(contributors.map(c => c.leftover)).toEqual([1883, 883]);
  });

  it('adds up to the cent with odd amounts, three contributors and several costs', () => {
    const three = {
      ...plan,
      contributors: [1000.01, 2000.02, 1500.55].map((amount, i) => ({ name: `P${i}`, match_text: 'x', deposit: amount, allocations: [{ bucket: `S${i}`, amount: 100.33 }] })),
      costs: [{ name: 'a', bucket: 'A', amount: 2234.57 }, { name: 'b', bucket: 'B', amount: 99.99 }, { name: 'c', bucket: 'C', amount: 0.01 }],
    };
    for (const leftover_mode of ['equal', 'own']) {
      const { error, contributors } = calculatePlan({ ...three, leftover_mode });
      expect(error).toBeNull();
      expect(contributors.map(sumLines)).toEqual([100001, 200002, 150055]);
      three.costs.forEach(cost => {
        const covered = contributors.reduce((s, c) => s + Math.round(amounts(c)[cost.bucket] * 100), 0);
        expect(covered).toBe(Math.round(cost.amount * 100));
      });
      contributors.forEach(c => c.lines.forEach(l => expect(l.amount).toBeGreaterThanOrEqual(0)));
    }
  });

  it('explains plans that cannot work', () => {
    expect(calculatePlan({ ...plan, costs: [{ ...plan.costs[0], amount: 6500 }] }).error).toMatch(/\$500\.00 short/);
    expect(calculatePlan(withContributors([{ allocations: [{ bucket: 'S', amount: 4001 }] }, {}])).error).toMatch(/Alex's savings are more/);
    expect(calculatePlan(withContributors([{ deposit: 2500 }, {}])).error).toBeNull();
    expect(calculatePlan({ ...withContributors([{ deposit: 2500 }, {}]), leftover_mode: 'own' }).error).toMatch(/Alex's deposit is too small/);
  });
});

describe('buildDepositSplit', () => {
  it('keeps the repayment on the deposit and splits off the rest', () => {
    expect(buildDepositSplit(plan, 0, deposit())).toEqual({
      error: null,
      category: 'Mortgage',
      user_id: 11,
      remainingAmount: 2117,
      splits: [
        { description: 'Alexs Savings - Jun 26', amount: 1000, category: 'Alexs Savings', user_id: 11 },
        { description: 'Alex: Extra Repayments - Jun 26', amount: 883, category: 'Extra Repayments', user_id: 11 },
      ],
    });
  });

  it('assigns every part to the contributor who made the deposit', () => {
    const split = buildDepositSplit(plan, 1, deposit());
    expect([split.user_id, ...split.splits.map(part => part.user_id)]).toEqual([22, 22, 22]);
  });

  it('puts a difference from the planned deposit in the leftover', () => {
    const split = buildDepositSplit(plan, 0, deposit({ amount: 4100 }));
    expect(split.splits[1].amount).toBe(983);
    expect(buildDepositSplit(plan, 0, deposit({ amount: 3000 })).error).toMatch(/\$117\.00 too small/);
  });

  it('only categorises when everything goes to one bucket', () => {
    const solar = { ...plan, contributors: [{ user_id: 11, name: 'Alex', match_text: 'solar', deposit: 15, allocations: [] }], costs: [], leftover_bucket: 'Solar' };
    expect(buildDepositSplit(solar, 0, deposit({ amount: 15 }))).toEqual({ error: null, category: 'Solar', user_id: 11, remainingAmount: 15, splits: [] });
  });

  it('merges parts that go to the same bucket', () => {
    const split = buildDepositSplit({ ...plan, leftover_bucket: 'Mortgage' }, 0, deposit());
    expect(split).toMatchObject({ category: 'Mortgage', remainingAmount: 3000 });
    expect(split.splits).toHaveLength(1);
  });
});

describe('getDepositMonth', () => {
  it('counts a deposit in the last week towards the next month', () => {
    expect(getDepositMonth('2026-05-27T00:00:00')).toBe('Jun 26');
    expect(getDepositMonth('2026-05-24T00:00:00')).toBe('May 26');
    expect(getDepositMonth('2026-12-29T00:00:00')).toBe('Jan 27');
  });
});

describe('finding transactions', () => {
  it('recognises untouched deposits only', () => {
    const pending = findPendingDeposits([plan], [
      deposit(),
      deposit({ id: 8, description: 'TRANSFER FROM XX2222', date: '2026-06-02T00:00:00' }),
      deposit({ id: 1, has_split: true }),
      deposit({ id: 2, category: 'Mortgage' }),
      deposit({ id: 3, split_from_id: 1 }),
      deposit({ id: 4, amount: '15.00' }),
      deposit({ id: 5, description: 'Someone else' }),
    ]);
    expect(pending.map(p => [p.transaction.id, p.contributor])).toEqual([[7, 'Alex'], [8, 'Sam']]);
  });

  it('counts past deposits by their amount before splitting', () => {
    const history = [
      deposit({ id: 1, amount: '2117.00', has_split: true }),
      deposit({ id: 2, amount: '1000.00', split_from_id: 1 }),
      deposit({ id: 3, amount: '883.00', split_from_id: 1 }),
      deposit({ id: 4, amount: '15.00' }),
    ];
    expect(findMatchingDeposits(plan.contributors[0], history).map(t => t.id)).toEqual([1]);
    expect(findMatchingDeposits({ match_text: '', deposit: 4000 }, history)).toEqual([]);
  });

  it('notices when the latest repayment differs from the plan', () => {
    const repayment = (date, amount) => ({ id: Date.parse(date), date: `${date}T00:00:00`, description: 'Loan Repayment, LN REPAY 1', amount });
    const history = [repayment('2026-05-11', '-4234.00'), repayment('2026-06-11', '-4300.00')];
    expect(findChangedCosts(plan, history)).toEqual([{ index: 0, cost: plan.costs[0], actualAmount: 4300, date: '2026-06-11' }]);
    expect(findChangedCosts(plan, history.slice(0, 1))).toEqual([]);
    expect(findChangedCosts({ ...plan, costs: [{ ...plan.costs[0], match_text: '' }] }, history)).toEqual([]);
  });
});
