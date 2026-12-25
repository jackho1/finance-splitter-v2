/**
 * Filters transactions by category and/or label
 * @param {Array} transactions - Array of transactions to filter
 * @param {Array} categoryFilter - Array of categories to filter by
 * @param {Array} labelFilter - Array of labels to filter by
 * @param {Function} getTransactionLabel - Function to get transaction label
 * @returns {Array} - Filtered transactions
 */
export const filterTransactionsByCategoryAndLabel = (
  transactions,
  categoryFilter,
  labelFilter,
  getTransactionLabel
) => {
  let filtered = transactions;

  // Apply category filter
  if (categoryFilter.length > 0) {
    filtered = filtered.filter(transaction => {
      if (categoryFilter.includes(null) && !transaction.category) {
        return true;
      }
      return categoryFilter.includes(transaction.category);
    });
  }

  // Apply label filter
  if (labelFilter.length > 0) {
    filtered = filtered.filter(transaction => {
      const transactionLabel = getTransactionLabel(transaction);
      if (labelFilter.includes(null) && !transactionLabel) {
        return true;
      }
      return labelFilter.includes(transactionLabel);
    });
  }

  return filtered;
};

/**
 * Groups split transactions together with their original transactions
 * Handles cases where parent transactions might be filtered out
 * @param {Array} transactions - Array of transactions to group
 * @returns {Array} - Grouped transactions with split transactions following their originals
 */
export const groupSplitTransactions = (transactions) => {
  const grouped = [];
  const processedIds = new Set();
  const transactionMap = new Map(transactions.map(t => [t.id, t]));
  const splitsByParent = new Map();

  transactions.forEach(transaction => {
    if (!transaction.split_from_id) return;
    if (!splitsByParent.has(transaction.split_from_id)) splitsByParent.set(transaction.split_from_id, []);
    splitsByParent.get(transaction.split_from_id).push(transaction);
  });

  // Add a transaction followed by its splits. A split can itself have been split again.
  const addWithSplits = (transaction) => {
    if (processedIds.has(transaction.id)) return;
    processedIds.add(transaction.id);
    grouped.push(transaction);

    [...(splitsByParent.get(transaction.id) || [])]
      .sort((a, b) => new Date(a.date) - new Date(b.date))
      .forEach(addWithSplits);
  };

  transactions.forEach(transaction => {
    if (processedIds.has(transaction.id)) return;

    // Start at the topmost original in this list. Parents that were filtered out are
    // ignored, so their splits are listed on their own.
    const chain = new Set();
    let original = transaction;
    while (transactionMap.has(original.split_from_id) && !chain.has(original.id)) {
      chain.add(original.id);
      original = transactionMap.get(original.split_from_id);
    }

    addWithSplits(original);
    addWithSplits(transaction);
  });

  return grouped;
};

/**
 * Applies month filtering to transactions and re-groups split transactions
 * @param {Array} transactions - Array of transactions to filter
 * @param {number} currentMonth - Month to filter by (0-11)
 * @param {number} currentYear - Year to filter by
 * @returns {Array} - Filtered and grouped transactions
 */
export const filterByMonth = (transactions, currentMonth, currentYear) => {
  const filtered = transactions.filter(transaction => {
    const date = new Date(transaction.date);
    return date.getMonth() === currentMonth && date.getFullYear() === currentYear;
  });

  // Re-group after month filtering to maintain split transaction grouping
  return groupSplitTransactions(filtered);
};