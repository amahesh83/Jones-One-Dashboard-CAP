// The monthly Invoiced amounts of the new Home. The browser never adds amounts: one company shows its own rows,
// several companies show the server's sum for each month (`month_totals`, step H3) or nothing.
import { compareDescThenCode, exactBarWidth } from '../compare-model.js';

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

const WORDS = {
  unpublished: 'Not published yet', 'no-invoices': 'No amounts in this period', 'no-amounts': 'No amounts in this period',
};

// Why there are no months to show, and what the reader can do. No message while the answer is still on its way.
export function monthsMessage(figure, state) {
  if (figure.kind === 'eur-refused') return { message: figure.reason };
  if (figure.kind === 'unpublished' || figure.kind === 'no-invoices') return { message: WORDS[figure.kind] };
  if (state.loading || figure.kind === 'loading') return { message: null };
  if (state.error) return { message: 'The monthly amounts could not be loaded', action: 'retry' };
  // The months have to add up to the figure above them, so two versions are never shown together.
  const version = figure.version ?? null;
  if (version !== null && state.data.version !== version) return { message: 'Data was updated.', action: 'reload' };
  // In EUR they also have to be at the figure's rate type.
  if (figure.eur && state.data.eur?.rate_type !== figure.eur.rate_type) return { message: 'Data was updated.', action: 'reload' };
  return { message: null };
}

// Every calendar month from the first to the last one with an amount, so that a month without one is a gap.
function calendar(months) {
  const sorted = [...months].sort();
  if (!sorted.length) return [];
  const [, year, month] = MONTH.exec(sorted[0]);
  const all = [];
  for (let at = Number(year) * 12 + Number(month) - 1; all.at(-1) !== sorted.at(-1); at += 1) {
    all.push(`${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, '0')}`);
  }
  return all;
}

// The rows one answer may show: a company's own, or the server's sums for several. Null: several without sums.
// In EUR a month also says whether every line was converted; a month with none has no amount.
function shownRows(data, codes, eur) {
  const several = codes.length > 1;
  if (eur) {
    const rows = several ? data?.eur?.months
      : data?.months?.filter((row) => row.basis === 'EUR' && codes.includes(row.company_code));
    return (rows ?? []).filter((row) => MONTH.test(row.month)).map((row) => ({
      month: row.month, currency: 'EUR', total: row.state === 'none' ? null : row.total, lines: row.lines, state: row.state,
    }));
  }
  if (several && !Array.isArray(data?.month_totals)) return null;
  return ((several ? data.month_totals : data?.months) ?? []).filter((row) => row.basis === 'LOCAL'
    && MONTH.test(row.month) && (several || codes.includes(row.company_code)));
}

// One currency at a time for all the series drawn together, month by month.
export function chartView(series, codes, currencies, chosen, eur = false) {
  const read = series.map(({ key, data }) => ({ key, rows: shownRows(data, codes, eur) })).filter((item) => item.rows);
  if (!read.length) return { kind: 'one-company-only' };
  const rows = read.flatMap((item) => item.rows);
  if (!rows.length) return { kind: 'no-amounts' };
  // EUR first if a company keeps its books in it, otherwise the currency with most companies.
  const size = new Map();
  for (const code of codes) size.set(currencies[code], (size.get(currencies[code]) ?? 0) + 1);
  const offered = [...new Set(rows.map((row) => row.currency))].sort((a, b) => (b === 'EUR') - (a === 'EUR')
    || (size.get(b) ?? 0) - (size.get(a) ?? 0) || a.localeCompare(b));
  const currency = offered.includes(chosen) ? chosen : offered[0];
  const own = read.map((item) => ({
    key: item.key, byMonth: new Map(item.rows.filter((row) => row.currency === currency).map((row) => [row.month, row])),
  }));
  const months = calendar(new Set(own.flatMap((item) => [...item.byMonth.keys()]))).map((month) => ({
    month,
    values: Object.fromEntries(own.map((item) => {
      const row = item.byMonth.get(month);
      return [item.key, row ? { total: row.total, lines: row.lines, ...(eur ? { state: row.state } : null) } : null];
    })),
  }));
  return { kind: 'months', currency, currencies: offered, keys: own.map((item) => item.key), months };
}

export function trendView(data, codes, currencies, chosen) {
  const view = chartView([{ key: 'only', data }], codes, currencies, chosen);
  if (view.kind !== 'months') return view;
  const months = view.months.map(({ month, values }) => ({
    month, total: values.only?.total ?? null, lines: values.only?.lines ?? null,
  }));
  return { kind: 'months', currency: view.currency, currencies: view.currencies, months };
}

// The companies an answer leaves out, for when the figure above could not say.
export function leftOut(data, codes) {
  const quiet = data?.no_activity ?? [];
  return codes.filter((code) => (data?.not_published ?? []).includes(code) && !quiet.includes(code));
}

// Do the chosen dates cut a month? A Paid month always counts in full.
export function cutsAMonth(from, to) {
  if (from && !from.endsWith('-01')) return true;
  if (!to) return false;
  const [year, month, day] = to.split('-').map(Number);
  return day !== new Date(Date.UTC(year, month, 0)).getUTCDate();
}

// Is `a` larger than `b`, both exact decimal texts.
const larger = (a, b) => compareDescThenCode(a, b, '', '') < 0;

export const highest = (months) => months.filter((item) => item.total !== null)
  .reduce((best, item) => (best === null || larger(item.total, best.total) ? item : best), null);

// Heights for the picture only, in percent from the bottom. The amounts shown are always the server's own text.
export function scaleOf(totals) {
  const amounts = totals.filter((value) => value !== null);
  const up = amounts.filter((value) => !value.startsWith('-'));
  const down = amounts.filter((value) => value.startsWith('-')).map((value) => value.slice(1));
  const biggest = (list) => list.reduce((best, value) => (best === null || larger(value, best) ? value : best), null);
  const top = biggest(up);
  const bottom = biggest(down);
  const reference = [top, bottom].filter(Boolean).reduce((a, b) => (larger(b, a) ? b : a), '0');
  const share = (value) => Number(exactBarWidth(value, reference));
  const above = top ? share(top) : 0;
  const below = bottom ? share(bottom) : 0;
  const span = above + below || 1;
  const zero = (below / span) * 100;
  const height = (total) => (total === null ? null
    : zero + (total.startsWith('-') ? -1 : 1) * (share(total.replace('-', '')) / span) * 100);
  return { zero, top: top === null ? null : { total: top, at: 100 }, height };
}

export function plot(months) {
  const scale = scaleOf(months.map((item) => item.total));
  return {
    zero: scale.zero,
    top: scale.top,
    points: months.map((item, index) => ({ ...item, x: ((index + 0.5) / months.length) * 100, y: scale.height(item.total) })),
  };
}
