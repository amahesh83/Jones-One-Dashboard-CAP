// Open Commitment by age for the new Home (step H2). Pure, so Node tests can read it. It never converts or adds
// amounts: the bands and the total are the ageing report's own server sums. Only line counts are added.
import { compareExactDecimal } from '../number-format.js';
import { exactBarWidth, isUnpublishedError, parseExact } from '../compare-model.js';
import { EUR_HELD_BACK, EUR_NOT_AVAILABLE } from '../eur-view.js';

const EUR_REFUSED = Object.freeze({ EurNotAvailable: EUR_NOT_AVAILABLE, EurHeldBack: EUR_HELD_BACK });

export const AGE_BUCKETS = Object.freeze([
  { key: '0-30', label: '0 to 30 days' },
  { key: '31-60', label: '31 to 60' },
  { key: '61-90', label: '61 to 90' },
  { key: '91+', label: '91 and over' },
]);

const lineCount = (value) => {
  const count = Number(value);
  return Number.isFinite(count) && count > 0 ? Math.trunc(count) : 0;
};

// The trend's default in company currency: EUR first if a company keeps its books in it, else the currency with
// the most chosen companies, then by code. Amounts in different currencies are never compared.
function defaultCurrency(currencies, codes, companies) {
  const size = new Map();
  for (const company of companies) {
    if (!codes.includes(company?.code) || !company.currency) continue;
    size.set(company.currency, (size.get(company.currency) ?? 0) + 1);
  }
  return [...currencies].sort((a, b) => (b === 'EUR') - (a === 'EUR')
    || (size.get(b) ?? 0) - (size.get(a) ?? 0) || a.localeCompare(b))[0] ?? '';
}

function absoluteCompare(a, b) {
  const pa = parseExact(a);
  const pb = parseExact(b);
  if (!pa || !pb) return 0;
  const scale = Math.max(pa.scale, pb.scale);
  const left = pa.magnitude * 10n ** BigInt(scale - pa.scale);
  const right = pb.magnitude * 10n ** BigInt(scale - pb.scale);
  if (left === right) return 0;
  return left > right ? 1 : -1;
}

// What the Open Commitment figure says for the same currency, when it is a complete total. Null: not comparable.
function openAmount(open, currency, eur, rateType) {
  if (!open) return null;
  if (eur) {
    if (open.kind !== 'eur' || !open.cell) return null;
    if (open.eur?.rate_type && rateType && open.eur.rate_type !== rateType) return null;
    return open.cell.state === 'ready' && typeof open.cell.total === 'string' ? open.cell.total : null;
  }
  if (open.kind !== 'amounts') return null;
  const row = (open.amounts ?? []).find((item) => item?.currency === currency);
  return typeof row?.total === 'string' ? row.total : null;
}

// `state` is the ageing summary read. `open` is the Open Commitment figure's view, used only to say when the
// ageing total covers fewer lines. `currency` is the currency chosen in the trend (company currency only).
export function ageView(state, { codes = [], eur = false, currency = '', companies = [], open = null } = {}) {
  if (!state || state.loading) return { kind: 'loading' };
  const { error, data } = state;
  if (error) {
    if (eur && EUR_REFUSED[error.code]) return { kind: 'eur-refused', reason: EUR_REFUSED[error.code] };
    if (isUnpublishedError(error)) return { kind: 'unpublished' };
    if (error.status === 409 || error.code === 'VersionChanged') return { kind: 'stale' };
    return { kind: 'error' };
  }
  if (!data || typeof data !== 'object') return { kind: 'error' };
  if (data.readiness === 'no-data') return { kind: 'empty' };
  // In EUR only the server's EUR part may be shown: never company currency under a EUR label.
  if (eur && !data.eur) return { kind: 'error' };

  const basis = eur ? 'EUR' : 'LOCAL';
  const currencyRows = Array.isArray(data.currency_totals) ? data.currency_totals : [];
  const localCurrencies = [...new Set(currencyRows
    .filter((row) => row?.basis === 'LOCAL' && typeof row.currency === 'string' && row.currency)
    .map((row) => row.currency))];
  const totalsRows = Array.isArray(data.totals) ? data.totals : [];
  const localCurrencyOf = new Map();
  for (const row of totalsRows) {
    if (row?.basis === 'LOCAL' && row.company_code && row.currency) localCurrencyOf.set(row.company_code, row.currency);
  }
  for (const company of companies) {
    if (company?.code && company.currency && !localCurrencyOf.has(company.code)) localCurrencyOf.set(company.code, company.currency);
  }

  let wanted = eur ? 'EUR' : (typeof currency === 'string' ? currency : '');
  if (!eur) {
    if (codes.length === 1) {
      const own = localCurrencyOf.get(codes[0]);
      if (own) wanted = own;
    }
    if (!wanted) wanted = defaultCurrency(localCurrencies, codes, companies);
  }

  let totalRow = currencyRows.find((row) => row?.basis === basis && row.currency === wanted);
  if (!totalRow && eur && data.eur) {
    totalRow = {
      basis: 'EUR', currency: 'EUR', state: data.eur.state, total: data.eur.total,
      lines: data.eur.lines, lines_without_rate: data.eur.lines_without_rate,
    };
  }
  if (!totalRow) return { kind: 'empty' };

  const rateType = eur ? (data.eur?.rate_type ?? null) : null;
  const totalState = eur ? (totalRow.state ?? data.eur?.state ?? 'incomplete') : 'ready';
  const total = {
    total: typeof totalRow.total === 'string' ? totalRow.total : null,
    state: totalState,
    lines: lineCount(totalRow.lines),
    lines_without_rate: lineCount(totalRow.lines_without_rate),
  };

  const bandRows = (Array.isArray(data.band_totals) ? data.band_totals : [])
    .filter((row) => row?.basis === basis && row.currency === wanted);
  const rawBands = AGE_BUCKETS.map(({ key, label }) => {
    const row = bandRows.find((item) => item.bucket === key);
    if (!row) return { key, label, total: null, state: 'missing', lines: 0, lines_without_rate: 0 };
    return {
      key, label,
      total: typeof row.total === 'string' ? row.total : null,
      state: eur ? (row.state ?? 'incomplete') : 'ready',
      lines: lineCount(row.lines),
      lines_without_rate: lineCount(row.lines_without_rate),
    };
  });
  let biggest = null;
  for (const band of rawBands) {
    if (band.total === null) continue;
    if (biggest === null || absoluteCompare(band.total, biggest) > 0) biggest = band.total;
  }
  const bands = rawBands.map((band) => ({
    ...band,
    width: band.total !== null && biggest !== null ? exactBarWidth(band.total, biggest) : '0.00',
  }));

  // Lines the look-back window left out, for the companies this currency view covers.
  const listed = new Set(codes);
  const coverageRows = (Array.isArray(data.coverage) ? data.coverage : []).filter((row) => {
    if (!row || !listed.has(row.company_code)) return false;
    return eur || localCurrencyOf.get(row.company_code) === wanted;
  });
  const included = coverageRows.reduce((sum, row) => sum + lineCount(row.included_lines), 0);
  const outside = coverageRows.reduce((sum, row) => sum + lineCount(row.lines_outside_window), 0);
  const allLines = included + outside;
  const other = openAmount(open, wanted, eur, rateType);
  const differs = total.total !== null && total.state === 'ready' && other !== null
    && compareExactDecimal(total.total, other) !== 0;
  const covers = allLines > 0 && (outside > 0 || differs) ? { included, total: allLines, outside } : null;

  return {
    kind: 'ready',
    eurView: eur,
    currency: wanted,
    keyDate: data.key_date ?? null,
    rateType,
    eur: eur ? data.eur : null,
    bands,
    total,
    covers,
    version: data.version ?? null,
  };
}
