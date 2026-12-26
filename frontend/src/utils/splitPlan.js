/**
 * Arithmetic for the Offset page's split plans: how each contributor's recurring deposit
 * is divided between their own savings, the shared costs and what is left over.
 * Works in whole cents, so the parts of a deposit always add up to the deposit.
 */
import { toLocalDateString } from './dates';

const toCents = (amount) => Math.round((parseFloat(amount) || 0) * 100);
const fromCents = (cents) => cents / 100;
const sum = (numbers) => numbers.reduce((total, n) => total + n, 0);
const formatCents = (cents) => `$${fromCents(Math.abs(cents)).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;

/** Divide cents in proportion to the weights. Odd cents go to the largest remainders. */
export const distributeCents = (total, weights) => {
  const totalWeight = sum(weights);
  if (totalWeight === 0) return weights.map(() => 0);
  const exact = weights.map(weight => (total * weight) / totalWeight);
  const shares = exact.map(Math.floor);
  const byRemainder = exact
    .map((value, index) => ({ index, remainder: value - shares[index] }))
    .sort((a, b) => b.remainder - a.remainder);
  const oddCents = total - sum(shares);
  for (let i = 0; i < oddCents; i++) shares[byRemainder[i].index] += 1;
  return shares;
};

/**
 * Work out a plan for one round of deposits.
 * @returns {{ error: string|null, leftover: number, contributors: Array<{ name, lines, leftover }> }}
 *   lines: [{ bucket, amount, kind: 'allocation' | 'cost' | 'leftover' }]
 */
export const calculatePlan = (plan) => {
  const contributors = plan.contributors.map(c => ({
    name: c.name,
    deposit: toCents(c.deposit),
    allocated: sum(c.allocations.map(a => toCents(a.amount))),
  }));
  const costs = plan.costs.map(cost => toCents(cost.amount));
  const totalCosts = sum(costs);
  const leftover = sum(contributors.map(c => c.deposit - c.allocated)) - totalCosts;
  const fail = (error) => ({ error, leftover: fromCents(leftover), contributors: [] });

  const overcommitted = contributors.find(c => c.allocated > c.deposit);
  if (overcommitted) return fail(`${overcommitted.name}'s savings are more than their deposit`);
  if (leftover < 0) return fail(`The deposits are ${formatCents(leftover)} short of covering savings and shared costs`);

  // How much of the shared costs each contributor carries
  const equally = contributors.map(() => 1);
  const costParts = plan.leftover_mode === 'own'
    ? distributeCents(totalCosts, equally)
    : distributeCents(leftover, equally).map((share, i) => contributors[i].deposit - contributors[i].allocated - share);
  const tooSmall = contributors.find((c, i) => costParts[i] < 0 || c.deposit - c.allocated - costParts[i] < 0);
  if (tooSmall) return fail(`${tooSmall.name}'s deposit is too small for this way of sharing the leftover`);

  // Spread each cost over what the contributors still have to carry
  const remaining = [...costParts];
  const costShares = costs.map(cost => {
    const shares = distributeCents(cost, remaining);
    shares.forEach((share, i) => { remaining[i] -= share; });
    return shares;
  });

  return {
    error: null,
    leftover: fromCents(leftover),
    contributors: contributors.map((c, i) => {
      const ownLeftover = c.deposit - c.allocated - costParts[i];
      return {
        name: c.name,
        leftover: fromCents(ownLeftover),
        lines: [
          ...plan.contributors[i].allocations.map(a => ({ kind: 'allocation', bucket: a.bucket, amount: fromCents(toCents(a.amount)) })),
          ...plan.costs.map((cost, k) => ({ kind: 'cost', bucket: cost.bucket, amount: fromCents(costShares[k][i]) })),
          { kind: 'leftover', bucket: plan.leftover_bucket, amount: fromCents(ownLeftover) },
        ],
      };
    }),
  };
};

/** Month a deposit is meant for, e.g. "Dec 26": one made in the last week of a month pays for the next. */
export const getDepositMonth = (date) => {
  const day = new Date(date);
  const month = new Date(day.getFullYear(), day.getMonth() + (day.getDate() >= 25 ? 1 : 0), 1);
  return `${month.toLocaleString('en-US', { month: 'short' })} ${String(month.getFullYear()).slice(-2)}`;
};

/**
 * Split request for one contributor's deposit. The deposit itself keeps the shared-cost part
 * and the rest becomes new transactions. If the deposit differs from the plan, the
 * difference goes to the leftover. Every part belongs to the contributor (user_id).
 * @returns {{ error: string } | { error: null, category, user_id, remainingAmount, splits: [{ description, amount, category, user_id }] }}
 */
export const buildDepositSplit = (plan, contributorIndex, deposit) => {
  const { error, contributors } = calculatePlan(plan);
  if (error) return { error };

  const contributor = contributors[contributorIndex];
  const { user_id } = plan.contributors[contributorIndex];
  const difference = toCents(deposit.amount) - toCents(plan.contributors[contributorIndex].deposit);
  const parts = new Map(); // one part per bucket, in cents
  let kept = null; // bucket that stays on the deposit
  for (const line of contributor.lines) {
    const cents = toCents(line.amount) + (line.kind === 'leftover' ? difference : 0);
    if (cents < 0) return { error: `This deposit is ${formatCents(cents)} too small for the plan` };
    if (cents === 0) continue;
    parts.set(line.bucket, (parts.get(line.bucket) || 0) + cents);
    if (line.kind === 'cost' && !kept) kept = line.bucket;
  }
  if (!parts.size) return { error: 'There is nothing to split' };
  if (!kept) kept = parts.has(plan.leftover_bucket) ? plan.leftover_bucket : [...parts.keys()][0];

  const month = getDepositMonth(deposit.date);
  const describe = (bucket) => {
    const isOwnBucket = bucket.toLowerCase().startsWith(contributor.name.toLowerCase());
    return `${isOwnBucket ? '' : `${contributor.name}: `}${bucket} - ${month}`;
  };
  return {
    error: null,
    category: kept,
    user_id,
    remainingAmount: fromCents(parts.get(kept)),
    splits: [...parts]
      .filter(([bucket]) => bucket !== kept)
      .map(([bucket, cents]) => ({ description: describe(bucket), amount: fromCents(cents), category: bucket, user_id })),
  };
};

const matchesText = (transaction, text) =>
  Boolean(text) && (transaction.description || '').toLowerCase().includes(text.trim().toLowerCase());

/** Deposits that a plan recognises and that have not been split or categorised yet. */
export const findPendingDeposits = (plans, transactions) => {
  const pending = [];
  transactions.forEach(transaction => {
    if (transaction.has_split || transaction.split_from_id || transaction.category) return;
    for (const plan of plans) {
      const contributorIndex = plan.contributors.findIndex(c =>
        toCents(c.deposit) === toCents(transaction.amount) && matchesText(transaction, c.match_text));
      if (contributorIndex !== -1) {
        pending.push({
          transaction,
          plan,
          contributor: plan.contributors[contributorIndex].name,
          split: buildDepositSplit(plan, contributorIndex, transaction),
        });
        return;
      }
    }
  });
  return pending;
};

/** Amount a transaction had before it was split. */
const getOriginalCents = (transaction, transactions) => toCents(transaction.amount)
  + (transaction.has_split
    ? sum(transactions.filter(t => t.split_from_id === transaction.id).map(t => toCents(t.amount)))
    : 0);

const newestFirst = (a, b) => new Date(b.date) - new Date(a.date);

/** Past and present deposits that a contributor's text and amount recognise, newest first. */
export const findMatchingDeposits = ({ match_text: text, deposit }, transactions) => transactions
  .filter(t => !t.split_from_id && matchesText(t, text) && getOriginalCents(t, transactions) === toCents(deposit))
  .sort(newestFirst);

/** Shared costs whose latest bank payment differs from the amount in the plan. */
export const findChangedCosts = (plan, transactions) => plan.costs.flatMap((cost, index) => {
  const [latest] = transactions
    .filter(t => !t.split_from_id && toCents(t.amount) < 0 && matchesText(t, cost.match_text))
    .sort(newestFirst);
  if (!latest) return [];
  const actual = -getOriginalCents(latest, transactions);
  if (actual === toCents(cost.amount)) return [];
  return [{ index, cost, actualAmount: fromCents(actual), date: toLocalDateString(latest.date) }];
});
