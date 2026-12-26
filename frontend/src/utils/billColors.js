/**
 * Default colors of bills and their groups. Picked to differ as much as possible from each other,
 * the first ones the most, and to stand out on both the light and the dark theme.
 */
export const BILL_COLORS = [
  { name: 'Blue', value: '#2f86e8' },
  { name: 'Orange', value: '#ee6a28' },
  { name: 'Teal', value: '#00ab89' },
  { name: 'Gold', value: '#c98d00' },
  { name: 'Pink', value: '#e8609a' },
  { name: 'Green', value: '#12981f' },
  { name: 'Violet', value: '#7a60ea' },
  { name: 'Red', value: '#e5484d' },
  { name: 'Plum', value: '#864c79' },
  { name: 'Lavender', value: '#b6a4ea' },
  { name: 'Magenta', value: '#b32fb4' },
  { name: 'Brown', value: '#9c470d' },
  { name: 'Sage', value: '#a4ba8a' },
  { name: 'Steel blue', value: '#6a98b9' },
  { name: 'Moss', value: '#618560' },
  { name: 'Denim', value: '#3b649b' },
  { name: 'Indigo', value: '#5443db' },
  { name: 'Aqua', value: '#51bfbb' },
  { name: 'Crimson', value: '#a92e52' },
  { name: 'Purple', value: '#a665cb' },
  { name: 'Periwinkle', value: '#8d90ff' },
  { name: 'Rose', value: '#f693c0' },
  { name: 'Peach', value: '#f49665' },
  { name: 'Mauve', value: '#a46189' },
];

/** Color of a bill or group. The default depends on its id only, so it never changes by itself. */
export const getBillColor = ({ id, color }) => color || BILL_COLORS[(id - 1) % BILL_COLORS.length].value;

/** Color for a new bill or group: the first one that the others use the least. */
export const suggestBillColor = (others) => {
  const used = others.map(getBillColor);
  const counts = BILL_COLORS.map(({ value }) => used.filter(color => color === value).length);
  return BILL_COLORS[counts.indexOf(Math.min(...counts))].value;
};
