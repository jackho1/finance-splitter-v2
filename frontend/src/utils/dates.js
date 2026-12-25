/**
 * YYYY-MM-DD of a date in the user's time zone, as used by <input type="date">.
 *
 * Transaction dates are stored as local midnight. toISOString() converts to UTC, which
 * east of Greenwich gives the day before (all day for stored dates, and until mid-morning
 * for "today").
 */
export const toLocalDateString = (value = new Date()) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};
