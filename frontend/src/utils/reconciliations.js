const DAY = 24 * 60 * 60 * 1000;

/** "1 Jun-7 Jun" for two YYYY-MM-DD dates. */
export const formatDateRange = (startDate, endDate) => {
  const format = (isoDate) => {
    // Without a time, the date would be read as UTC and could show as the day before
    const date = new Date(`${isoDate}T00:00:00`);
    return `${date.getDate()} ${date.toLocaleString('default', { month: 'short' })}`;
  };
  return startDate === endDate ? format(startDate) : `${format(startDate)}-${format(endDate)}`;
};

export const getShare = (reconciliation, userId) =>
  reconciliation.shares.find(share => share.user_id === userId);

// Allow for shares that were rounded differently by a cent
const isSameAmount = (a, b) => Math.abs(parseFloat(a) - parseFloat(b)) < 0.011;

// A payment is normally made on or shortly after the last day, but can be early or slow to sync
const isPlausibleDate = (transaction, reconciliation) => {
  const daysAfter = (new Date(transaction.date) - new Date(`${reconciliation.end_date}T00:00:00`)) / DAY;
  return daysAfter > -8 && daysAfter < 45;
};

const daysApart = (transaction, reconciliation) =>
  Math.abs(new Date(transaction.date) - new Date(`${reconciliation.end_date}T00:00:00`));

/** The open reconciliation that a transaction pays off, going by its amount and date, if any. */
export const findReconciliation = (transaction, reconciliations, userId) => {
  if (transaction.has_split || transaction.split_from_id) return undefined;
  return reconciliations
    .filter(reconciliation => {
      const share = getShare(reconciliation, userId);
      return share && !share.settled_at && Math.abs(share.amount) >= 0.01
        && isSameAmount(transaction.amount, share.amount) && isPlausibleDate(transaction, reconciliation);
    })
    .sort((a, b) => daysApart(transaction, a) - daysApart(transaction, b))[0];
};

/** Reconciliations that contain any of these transactions, with how many of them. */
export const findAffectedReconciliations = (reconciliations, transactionIds) => {
  const ids = new Set(transactionIds);
  return reconciliations
    .map(reconciliation => ({ reconciliation, count: reconciliation.transaction_ids.filter(id => ids.has(id)).length }))
    .filter(({ count }) => count > 0);
};
