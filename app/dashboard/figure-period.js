// AUD-47: the dates an amount covers, written beside it. Measures are published
// over different periods, so figures side by side must each say their own.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// 'YYYY-MM-DD' reads "1 Jan 2025"; 'YYYY-MM' (Paid goes by month) reads "Jan 2025".
function dated(value) {
  const [year, month, day] = value.split('-');
  const named = MONTHS[Number(month) - 1];
  if (!named) return value;
  return day ? `${Number(day)} ${named} ${year}` : `${named} ${year}`;
}

const range = (from, to) => (from === to ? dated(from) : `${dated(from)} to ${dated(to)}`);

// The published dates of one summary answer, narrowed to the chosen dashboard
// dates when there are any. Open amounts are a snapshot with no date range.
export function figurePeriod(data, { noDates = false, view } = {}) {
  if (!data) return '';
  if (noDates) return 'Snapshot, no date range';
  let from = data.covered_from;
  let to = data.covered_to;
  if (!from || !to) return '';
  if (view?.from && view.from.slice(0, from.length) > from) from = view.from.slice(0, from.length);
  if (view?.to && view.to.slice(0, to.length) < to) to = view.to.slice(0, to.length);
  return from > to ? 'Outside the published dates' : range(from, to);
}

// The server gives one period for the chosen companies together, so say that when there are several.
export const GROUP_DATES_NOTE = 'Dates run from the first to the last entry of all chosen companies together. One company can start later or end earlier.';

// One company's own first and last entry, cut to the chosen dates; '' when the
// answer does not give it. The server's two dates cover all of the version, so
// a company with no amount in the chosen dates is said to have no records there.
export function companyPeriod(data, code, view) {
  const own = data?.company_dates?.find((entry) => entry.company_code === code);
  if (!own?.covered_from || !own?.covered_to) return '';
  const none = 'No records in the chosen dates';
  if ((view?.from || view?.to) && !data.totals?.some((row) => row.company_code === code)) return none;
  const period = figurePeriod(own, { view });
  if (period === 'Outside the published dates') return none;
  return period.includes(' to ') ? `Records from ${period}` : `Records: ${period}`;
}

// PO counts carry their own dates per company and are never narrowed by the dashboard dates.
export function countPeriod(row) {
  return row?.date_from && row?.date_to ? range(row.date_from, row.date_to) : '';
}
