// What each of the four figures on the new Home may show. Pure, so Node tests can read it. It never converts
// or adds amounts: a figure over several companies comes from the server or is not shown.
import { compareDescThenCode, exactBarWidth, formatRatioDisplay, isUnpublishedError, parseExact } from '../compare-model.js';
import { EUR_HELD_BACK, EUR_NOT_AVAILABLE } from '../eur-view.js';

const EUR_REFUSED = Object.freeze({ EurNotAvailable: EUR_NOT_AVAILABLE, EurHeldBack: EUR_HELD_BACK });

export const HOME_FIGURES = Object.freeze([
  {
    key: 'invoiced', label: 'Invoiced', report: 'invoiced', periodic: true, dates: 'Posting dates',
    url: 'odata/v4/invoiced/headline',
  },
  {
    key: 'paid', label: 'Paid', report: 'paid', periodic: true, dates: 'Event month',
    url: 'odata/v4/paid/summary',
  },
  {
    key: 'committed', label: 'Committed', report: 'committed', periodic: true, dates: 'PO document date',
    url: 'odata/v4/committed/summary',
  },
  {
    key: 'open', label: 'Open Commitment', report: 'open-commitment', periodic: false, dates: 'Key date',
    url: 'odata/v4/open-commitment/summary',
  },
]);

// The chosen companies the user may see. A code outside that list is never counted or named.
export function chosenCodes(view, companies) {
  if (!view?.companies || !Array.isArray(companies)) return [];
  const own = companies.map((company) => company.code);
  if (view.companies === 'all') return own;
  const chosen = new Set(String(view.companies).split(',').map((code) => code.trim()));
  return own.filter((code) => chosen.has(code));
}

const listed = (codes, list) => codes.filter((code) => (Array.isArray(list) ? list : []).includes(code));

// `eur`: the answer was asked for in group currency EUR. Its figure is the server's own, with its state.
export function figureView(state, codes, eur = false) {
  if (!state || state.loading) return { kind: 'loading' };
  const total = codes.length;
  const { error, data } = state;
  if (error) {
    // Both EUR refusals arrive as 424, as a report that is not published does: the code tells them apart.
    if (eur && EUR_REFUSED[error.code]) return { kind: 'eur-refused', reason: EUR_REFUSED[error.code] };
    if (isUnpublishedError(error)) {
      const quiet = listed(codes, error.noActivity);
      return {
        kind: quiet.length === total ? 'no-invoices' : 'unpublished', total, reporting: quiet.length,
        missing: codes.filter((code) => !quiet.includes(code)),
      };
    }
    if (error.status === 403 || ['AccessDenied', 'Forbidden'].includes(error.code)) return { kind: 'access-denied' };
    return { kind: error.status === 409 || error.code === 'VersionChanged' ? 'stale' : 'error' };
  }
  const notPublished = listed(codes, data?.not_published);
  const quiet = listed(notPublished, data?.no_activity);
  const missing = notPublished.filter((code) => !quiet.includes(code));
  const base = {
    total,
    reporting: total - missing.length,
    missing,
    version: data?.version ?? null,
    keyDate: data?.key_date ?? null,
    coveredFrom: data?.covered_from ?? null,
    coveredTo: data?.covered_to ?? null,
  };
  if (quiet.length === total) return { ...base, kind: 'no-invoices' };
  if (missing.length === total) return { ...base, kind: 'unpublished' };
  // Never company currency under a EUR label: without EUR figures there is no figure.
  if (eur) {
    if (!data?.eur) return { ...base, kind: 'error' };
    // One company reads its own cell of the answer, several the server's figure over them.
    const companies = data.eur.companies ?? [];
    const cell = total === 1 ? companies.find((row) => row.company_code === codes[0]) : companies.length ? data.eur : null;
    return cell ? { ...base, kind: 'eur', eur: data.eur, cell } : { ...base, kind: 'no-amounts' };
  }
  const rows = (data?.totals ?? []).filter((row) => row.basis === 'LOCAL' && codes.includes(row.company_code));
  if (!rows.length) return { ...base, kind: 'no-amounts' };
  const amount = (row) => ({ currency: row.currency, total: row.total });
  if (total === 1) return { ...base, kind: 'amounts', amounts: rows.map(amount) };

  const companiesIn = new Map();
  for (const row of rows) {
    if (!companiesIn.has(row.currency)) companiesIn.set(row.currency, new Set());
    companiesIn.get(row.currency).add(row.company_code);
  }
  // The server's sum for each currency. Until it sends one (step H3), several companies have no figure here.
  const sums = (data.currency_totals ?? []).filter((row) => row.basis === 'LOCAL' && companiesIn.has(row.currency));
  if (sums.length !== companiesIn.size) return { ...base, kind: 'several', currencies: companiesIn.size };
  // Amounts in different currencies cannot be ranked, so the order is by the number of companies.
  const amounts = sums.map(amount).sort((a, b) => companiesIn.get(b.currency).size - companiesIn.get(a.currency).size
    || a.currency.localeCompare(b.currency));
  return { ...base, kind: 'amounts', amounts };
}

// Companies without an amount come last: no amounts in the period, then no invoices, then not published.
const RANK = { amounts: 0, loading: 1, error: 1, stale: 1, 'no-amounts': 2, 'no-invoices': 3, unpublished: 4 };

// A company's share of a server total, as an exact ratio text. Null when an amount is missing or the total is
// zero or negative: a share is never invented.
export function shareRatio(value, total) {
  const top = parseExact(value);
  const bottom = parseExact(total);
  if (!top || !bottom || bottom.negative || bottom.magnitude === 0n) return null;
  const scale = Math.max(top.scale, bottom.scale);
  const numerator = top.magnitude * 10n ** BigInt(scale - top.scale);
  const denominator = bottom.magnitude * 10n ** BigInt(scale - bottom.scale);
  const fourths = (numerator * 10000n + denominator / 2n) / denominator;
  const sign = top.negative && fourths !== 0n ? '-' : '';
  return `${sign}${fourths / 10000n}.${String(fourths % 10000n).padStart(4, '0')}`;
}

// Share text in the user's number format, and a bar width that never draws a negative share to the right.
export function shareOf(value, total, preferences) {
  const ratio = shareRatio(value, total);
  if (!ratio) return null;
  const text = formatRatioDisplay(ratio, preferences);
  if (!text) return null;
  return { ratio, text, width: ratio.startsWith('-') ? '0.00' : exactBarWidth(value, total) };
}

// The user's home company comes first, when it is one of these companies and the user may still see it.
const homeFirst = (rows, homeCompany) => {
  if (typeof homeCompany !== 'string' || !homeCompany) return rows;
  const at = rows.findIndex((row) => row.code === homeCompany);
  if (at <= 0) return rows;
  const next = [...rows];
  const [home] = next.splice(at, 1);
  next.unshift(home);
  return next;
};

// Group currency EUR: every amount compares, highest first. A company with lines without a rate is not ranked among
// the complete ones. The home company comes before the others.
export function orderCompaniesEur(rows, sort, homeCompany = '') {
  if (sort === 'code') return homeFirst(orderCompanies(rows, sort), homeCompany);
  const rank = (cell) => (cell.kind !== 'eur' ? 2 + RANK[cell.kind] : cell.cell.state === 'ready' ? 0 : 1);
  const value = (cell) => (cell.kind === 'eur' && cell.cell.state === 'ready' ? cell.cell.total : null);
  const sorted = [...rows].sort((a, b) => rank(a.cells[sort]) - rank(b.cells[sort])
    || compareDescThenCode(value(a.cells[sort]), value(b.cells[sort]), a.code, b.code));
  return homeFirst(sorted, homeCompany);
}

// Company currency: companies stay together by currency, the currency with most companies first, because amounts in
// different currencies cannot be ranked. Inside a currency the chosen column, highest first.
export function orderCompanies(rows, sort, homeCompany = '') {
  if (sort === 'code') return homeFirst([...rows].sort((a, b) => a.code.localeCompare(b.code)), homeCompany);
  const size = new Map();
  for (const row of rows) size.set(row.currency, (size.get(row.currency) ?? 0) + 1);
  const value = (row) => (row.cells[sort].kind === 'amounts' ? row.cells[sort].amounts[0].total : null);
  const sorted = [...rows].sort((a, b) => size.get(b.currency) - size.get(a.currency)
    || String(a.currency ?? '').localeCompare(String(b.currency ?? ''))
    || RANK[a.cells[sort].kind] - RANK[b.cells[sort].kind]
    || compareDescThenCode(value(a), value(b), a.code, b.code));
  return homeFirst(sorted, homeCompany);
}
