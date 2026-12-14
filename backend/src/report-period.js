// Sri Lanka uses UTC+05:30; report boundaries are local calendar boundaries.
const DAY = 86400000;
const invalid = () => { const error = new Error('Invalid report period or date range.'); error.status = 400; throw error; };
function calendar(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) invalid();
  const [year, month, day] = value.split('-').map(Number);
  if (year < 2000 || year > 2100) invalid();
  const timestamp = Date.UTC(year, month - 1, day);
  const parsed = new Date(timestamp);
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) invalid();
  return timestamp;
}
export function reportPeriod(query) {
  const { period, date, start_date, end_date } = query;
  if (!['daily', 'weekly', 'monthly', 'custom'].includes(period)) invalid();
  let start, end;
  if (period === 'custom') {
    if (date || !start_date || !end_date) invalid();
    start = calendar(start_date); end = calendar(end_date) + DAY;
  } else {
    if (!date || start_date || end_date) invalid();
    start = calendar(date);
    if (period === 'weekly') start -= ((new Date(start).getUTCDay() + 6) % 7) * DAY;
    if (period === 'monthly') { const d = new Date(start); start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); }
    else end = start + (period === 'weekly' ? 7 : 1) * DAY;
  }
  if (end <= start || end - start > 366 * DAY) invalid();
  return { period, timezone: 'Asia/Colombo', start: new Date(start - 19800000).toISOString(), end: new Date(end - 19800000).toISOString() };
}
