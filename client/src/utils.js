// Scheduled dates are date-only values stored at UTC midnight, so always format them in UTC.
export const fmtDay = (iso, opts = { dateStyle: 'medium' }) =>
  new Date(iso).toLocaleDateString(undefined, { ...opts, timeZone: 'UTC' });

export const toDateInput = (iso) => new Date(iso).toISOString().slice(0, 10);

// The user's local calendar date as YYYY-MM-DD (not the UTC date).
export const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const pad = (n) => String(n).padStart(2, '0');

export const fmtTime = (hhmm) => {
  if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return '';
  const [h, m] = hhmm.split(':').map(Number);
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 || 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${period}`;
};

export const cadenceLabel = (skipDays = 0) =>
  skipDays > 0 ? `Every ${skipDays + 1} days (skip ${skipDays} day${skipDays === 1 ? '' : 's'})` : 'Daily';

export const endDateFor = (startDate, durationDays, skipDays = 0) => {
  const end = new Date(startDate);
  end.setUTCDate(end.getUTCDate() + (durationDays - 1) * (skipDays + 1));
  return end;
};
