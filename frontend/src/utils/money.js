/** Round to whole cents, so that e.g. 1.10 + 2.20 equals 3.30 when compared. */
export const roundToCents = (amount) => Math.round((parseFloat(amount) || 0) * 100) / 100 || 0;

/** Sum of the amounts of split form rows, in whole cents. */
export const sumAmounts = (rows) => roundToCents(rows.reduce((sum, row) => sum + (parseFloat(row.amount) || 0), 0));

/** e.g. -1234.5 as "-$1,234.50" */
export const formatMoney = (amount) => {
  const value = roundToCents(amount);
  const formatted = Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${value < 0 ? '-' : ''}$${formatted}`;
};
