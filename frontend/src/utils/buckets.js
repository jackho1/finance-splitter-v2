/** Name shown for transactions without a bucket. */
export const UNCATEGORIZED = 'Uncategorized';

/**
 * Total and transaction count per bucket, as shown on the bucket cards.
 * Active buckets are included even when empty. Archived ones only appear if money
 * ends up in them again, so that the bucket totals always add up to the balance.
 */
export const summarizeBuckets = (transactions, activeBuckets = [], archivedBuckets = []) => {
  const summary = {};
  activeBuckets.forEach(bucket => { summary[bucket] = { total: 0, count: 0 }; });

  transactions.forEach(transaction => {
    const bucket = transaction.category || UNCATEGORIZED;
    if (!summary[bucket]) summary[bucket] = { total: 0, count: 0 };
    summary[bucket].total += parseFloat(transaction.amount) || 0;
    summary[bucket].count += 1;
  });

  archivedBuckets.forEach(bucket => {
    if (summary[bucket] && Math.abs(summary[bucket].total) < 0.01) delete summary[bucket];
  });
  return summary;
};

/**
 * Options for a bucket picker. The current value stays selectable even if it is no longer
 * offered (e.g. an archived bucket); otherwise the picker would show the wrong option.
 */
export const withCurrentOption = (options, current) =>
  (current && !options.includes(current) ? [current, ...options] : options);
