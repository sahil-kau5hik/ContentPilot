// Campaign days are date-only values, stored as UTC midnight of the chosen calendar date.
export const parseDateOnly = (s) => new Date(`${s}T00:00:00.000Z`);

export const addDays = (date, n) => {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + n);
  return d;
};
