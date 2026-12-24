// The monthly Invoiced amounts of the new Home. The browser never adds amounts: one company shows its own rows,
// several companies show the server's sum for each month (`month_totals`, step H3) or nothing.
import { compareDescThenCode, exactBarWidth } from '../compare-model.js';

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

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

export function trendView(data, codes, currencies, chosen) {
  const several = codes.length > 1;
  if (several && !Array.isArray(data?.month_totals)) return { kind: 'one-company-only' };
  const rows = ((several ? data.month_totals : data?.months) ?? []).filter((row) => row.basis === 'LOCAL'
    && MONTH.test(row.month) && (several || codes.includes(row.company_code)));
  if (!rows.length) return { kind: 'no-amounts' };
  // EUR first if a company keeps its books in it, otherwise the currency with most companies.
  const size = new Map();
  for (const code of codes) size.set(currencies[code], (size.get(currencies[code]) ?? 0) + 1);
  const offered = [...new Set(rows.map((row) => row.currency))].sort((a, b) => (b === 'EUR') - (a === 'EUR')
    || (size.get(b) ?? 0) - (size.get(a) ?? 0) || a.localeCompare(b));
  const currency = offered.includes(chosen) ? chosen : offered[0];
  const own = new Map(rows.filter((row) => row.currency === currency).map((row) => [row.month, row]));
  const months = calendar(own.keys()).map((month) => {
    const row = own.get(month);
    return { month, total: row?.total ?? null, lines: row?.lines ?? null };
  });
  return { kind: 'months', currency, currencies: offered, months };
}

// Is `a` larger than `b`, both exact decimal texts.
const larger = (a, b) => compareDescThenCode(a, b, '', '') < 0;

export const highest = (months) => months.filter((item) => item.total !== null)
  .reduce((best, item) => (best === null || larger(item.total, best.total) ? item : best), null);

// Heights for the picture only, in percent from the bottom. The amounts shown are always the server's own text.
export function plot(months) {
  const amounts = months.filter((item) => item.total !== null).map((item) => item.total);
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
  return {
    zero,
    top: top === null ? null : { total: top, at: 100 },
    points: months.map((item, index) => ({
      ...item,
      x: ((index + 0.5) / months.length) * 100,
      y: item.total === null ? null : zero + (item.total.startsWith('-') ? -1 : 1) * (share(item.total.replace('-', '')) / span) * 100,
    })),
  };
}
