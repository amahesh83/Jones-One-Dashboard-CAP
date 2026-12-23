// AUD-52: one way to write a date on the screens, "23 Dec 2026", and one way to write a moment,
// "23 Dec 2026, 13:35", in the reader's own local time. A plain date (a posting date, a business date)
// is written as it is, so no time zone can move it. A value that is not a date as the server writes it
// is shown as it came.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const STAMP = /^(\d{4})-(\d{2})-(\d{2})(T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/;
const two = (number) => String(number).padStart(2, '0');
const written = (day, month, year) => `${day} ${MONTHS[month]} ${year}`;

export function dated(value) {
  const match = typeof value === 'string' ? STAMP.exec(value) : null;
  if (!match) return value;
  const [, year, month, day, time] = match;
  const calendar = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (calendar.getUTCMonth() !== Number(month) - 1 || calendar.getUTCDate() !== Number(day)) return value;
  if (!time) return written(Number(day), Number(month) - 1, year);
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return value;
  return `${written(at.getDate(), at.getMonth(), at.getFullYear())}, ${two(at.getHours())}:${two(at.getMinutes())}`;
}
