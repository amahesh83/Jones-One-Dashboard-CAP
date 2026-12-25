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

// The same, for every date or moment inside a sentence. A date that is part of a longer word is left alone.
const IN_TEXT = /(?<![\w-])\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?(?![\w-])/g;
// A month on its own, as the Paid and monthly reads send it, is written "Jan 2026" (AUD-52).
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
export function datedText(text) {
  if (typeof text !== 'string') return text;
  const month = MONTH.exec(text);
  if (month) return `${MONTHS[Number(month[2]) - 1]} ${month[1]}`;
  return text.replace(IN_TEXT, (found) => dated(found));
}

// What a search over loaded rows looks through: a value as it is stored and as the screen writes it.
export function searchable(value) {
  const stored = String(value ?? '');
  const shown = datedText(stored);
  return (shown === stored ? stored : `${stored} ${shown}`).toLowerCase();
}

// The server sends some lists written as text, for example ["PO"] (AUD-53). They are written as a list.
export function listed(value) {
  const text = String(value ?? '');
  try {
    const list = JSON.parse(text);
    if (Array.isArray(list)) return list.map(String);
  } catch { /* plain text, such as PO,SCHEDULING_AGREEMENT */ }
  return text.split(',').map((item) => item.trim()).filter(Boolean);
}

export const listText = (value) => listed(value).join(', ') || 'Not returned';
