// Pure model helpers for the Company First Home integration (lane F).
//
// No React, DOM or browser globals, so node:test imports this file directly.
// Money stays in exact decimal strings; the only arithmetic here is BigInt
// scaling for same-company, same-basis, same-currency sums that the measure
// rules already define (Invoiced = PO + non-PO; monthly totals across origins).
// No cross-currency or cross-company monetary total is ever produced.
import { isSignInFailure } from './service-state.js';
import { formatAmount, formatCount, formatNumber, parseExactDecimal, savedNumberFormat } from './number-format.js';
import { noInvoicesText, quietCodes } from './no-invoices.js';
import { normalizeNumberPreferences } from './preferences.js';
import {
  activityModel, canonicalCodes, countOf, isUnpublishedError, isVersionError,
} from './compare-model.js';
import { fiscalPeriodMonth, monthLabel, monthWithinRange } from './home-drill.js';
import { fiscalCompanyComplete, TREND_WITHHELD_REASON, TREND_WITHHELD_TITLE } from './fiscal-complete.js';
import { datedText } from './date-format.js';

export const HOME_MEASURE_LABELS = Object.freeze({
  invoiced: 'Invoiced',
  paid: 'Paid',
  committed: 'Committed',
  openCommitment: 'Open commitment',
});

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function scaledDecimal(unscaled, scale) {
  const negative = unscaled < 0n;
  const digits = (negative ? -unscaled : unscaled).toString();
  let whole = digits;
  let fraction = '';
  if (scale > 0) {
    const padded = digits.padStart(scale + 1, '0');
    whole = padded.slice(0, padded.length - scale);
    fraction = padded.slice(padded.length - scale);
  }
  const sign = negative ? '-' : '';
  return fraction ? `${sign}${whole}.${fraction}` : `${sign}${whole}`;
}

// Exact sum of signed canonical decimal strings at their common maximum scale.
// Returns null when the list is empty or any value is missing/invalid, so a
// missing value is never treated as zero.
export function addExactDecimals(values) {
  const list = Array.isArray(values) ? values : [];
  if (list.length === 0) return null;
  const parsed = [];
  for (const value of list) {
    const item = parseExactDecimal(value);
    if (!item) return null;
    parsed.push(item);
  }
  const scale = parsed.reduce((max, item) => Math.max(max, item.scale), 0);
  let total = 0n;
  for (const item of parsed) {
    const magnitude = item.magnitude * 10n ** BigInt(scale - item.scale);
    total += item.negative ? -magnitude : magnitude;
  }
  return scaledDecimal(total, scale);
}

// Exact sum of integer counts (numbers or digit strings). Null when any count
// is missing instead of silently dropping it.
export function sumCountValues(values) {
  const list = Array.isArray(values) ? values : [];
  let total = 0n;
  for (const value of list) {
    const count = countOf(value);
    if (count === null) return null;
    total += count;
  }
  return total.toString();
}

export function shortMonthLabel(month) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(typeof month === 'string' ? month : '');
  if (!match) return typeof month === 'string' ? month : '';
  return `${SHORT_MONTHS[Number(match[2]) - 1]} ${match[1]}`;
}

export function monthSlots(first, last) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(first) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(last) || first > last) return [];
  const [startYear, startMonth] = first.split('-').map(Number);
  const [endYear, endMonth] = last.split('-').map(Number);
  const result = [];
  let year = startYear;
  let month = startMonth;
  for (let guard = 0; guard < 1200; guard += 1) {
    result.push(`${year}-${String(month).padStart(2, '0')}`);
    if (year === endYear && month === endMonth) break;
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
  return result;
}

// --- Shared exact formatter wiring -----------------------------------------

export function resolveNumberPreferences(value) {
  const source = value && typeof value === 'object' && value.preferences && typeof value.preferences === 'object'
    ? value.preferences
    : value;
  return normalizeNumberPreferences(source && typeof source === 'object' ? source : savedNumberFormat());
}

export function createFormatters(preferences) {
  const prefs = resolveNumberPreferences(preferences);
  const formatValue = (value, meta = {}) => {
    const kind = meta.kind === 'count' ? 'count' : meta.kind === 'rate' ? 'rate' : 'amount';
    if (kind === 'count') return formatCount(value, prefs);
    if (kind === 'rate') return formatNumber(value, { ...prefs, role: 'rate' });
    return formatAmount(value, {
      ...prefs,
      iso: meta.iso || '',
      ...(meta.currencyDisplay ? { currencyDisplay: meta.currencyDisplay } : {}),
    });
  };
  const formatExact = (value, meta = {}) => {
    const kind = meta.kind === 'count' ? 'count' : meta.kind === 'rate' ? 'rate' : 'amount';
    if (kind === 'count') return formatCount(value, prefs);
    if (kind === 'rate') return formatNumber(value, { ...prefs, role: 'rate', precision: 'original' });
    return formatAmount(value, {
      ...prefs,
      iso: meta.iso || '',
      precision: 'original',
      ...(meta.currencyDisplay ? { currencyDisplay: meta.currencyDisplay } : {}),
    });
  };
  return {
    preferences: prefs,
    formatValue,
    formatExact,
    formatAmount: (value, options = {}) => formatAmount(value, { ...prefs, ...options }),
    formatCount: (value, options = {}) => formatCount(value, { ...prefs, ...options }),
    formatRatio: (value, options = {}) => formatNumber(value, { ...prefs, role: 'ratio', ...options }),
    formatPercentagePoints: (value, options = {}) => formatNumber(value, { ...prefs, role: 'percentagePoints', ...options }),
  };
}

// --- Source state mapping ---------------------------------------------------

function failureReason(state, label) {
  if (isSignInFailure(state?.error)) return `Sign in again to load ${label}.`;
  if (isUnpublishedError(state?.error)) return `${label} is not published for this selection.`;
  if (isVersionError(state?.error)) return `${label} version changed; refresh to continue.`;
  return `${label} could not be loaded.`;
}

export function sourceFailureState(state, label) {
  if (!state || state.loading) return { state: 'loading', reason: `Loading ${label.toLowerCase()}…` };
  if (state.error) {
    if (isUnpublishedError(state.error)) return { state: 'unpublished', reason: failureReason(state, label) };
    if (isVersionError(state.error)) return { state: 'error', reason: failureReason(state, label) };
    return { state: 'error', reason: failureReason(state, label) };
  }
  return null;
}

// --- Company summary row selection -----------------------------------------

// Select one company's published rows on one basis and currency. LOCAL with
// the company's own ISO is preferred; DOCUMENT is the fallback when no LOCAL
// row was returned. Multiple currencies inside one basis are treated as
// ambiguous instead of guessing or adding them.
export function summaryRowsForCompany(data, company) {
  const totals = Array.isArray(data?.totals) ? data.totals : [];
  const code = company?.code;
  const iso = typeof company?.currency === 'string' ? company.currency.trim().toUpperCase() : '';
  if (!code) return { rows: [], basis: null, currency: null, ambiguous: false };
  const own = totals.filter((row) => row && row.company_code === code);
  if (own.length === 0) return { rows: [], basis: null, currency: null, ambiguous: false };
  for (const basis of ['LOCAL', 'DOCUMENT']) {
    const candidates = own.filter((row) => row.basis === basis);
    if (candidates.length === 0) continue;
    if (iso) {
      const matched = candidates.filter((row) => String(row.currency ?? '').toUpperCase() === iso);
      if (matched.length > 0) return { rows: matched, basis, currency: iso, ambiguous: false };
    }
    const currencies = [...new Set(candidates.map((row) => String(row.currency ?? '').toUpperCase()).filter(Boolean))];
    if (currencies.length === 1) return { rows: candidates, basis, currency: currencies[0], ambiguous: false };
    if (currencies.length > 1) return { rows: [], basis, currency: null, ambiguous: true };
  }
  return { rows: [], basis: null, currency: null, ambiguous: false };
}

function coveredText(data, noDates) {
  if (noDates) return 'snapshot (no date range)';
  if (data?.covered_from && data?.covered_to) return `${datedText(data.covered_from)} to ${datedText(data.covered_to)}`;
  return '';
}

function sourceMetadata(measureKey, data, noDates) {
  if (!data) return null;
  const bases = {
    invoiced: 'posting date', paid: 'event month', committed: 'PO document date', openCommitment: 'snapshot as of publication',
  };
  return {
    id: measureKey,
    version: data.version ?? null,
    dateBasis: bases[measureKey] ?? '',
    coverage: coveredText(data, noDates) || 'coverage not stated',
    asOf: null,
  };
}

export function buildMeasureCell({ state, company, measureKey }) {
  const label = HOME_MEASURE_LABELS[measureKey] ?? measureKey;
  const noDates = measureKey === 'openCommitment';
  if (!state || state.loading) return { state: 'loading', reason: `Loading ${label}…` };
  if (state.error) {
    // AUD-18: a refusal can still name companies proven to have no invoices.
    if (measureKey === 'invoiced' && quietCodes(state.error, [company.code]).length) {
      return { state: 'empty', stateText: noInvoicesText(), reason: `${noInvoicesText()} for ${company.code}.` };
    }
    if (isUnpublishedError(state.error)) return { state: 'unpublished', reason: failureReason(state, label) };
    if (isVersionError(state.error)) return { state: 'error', reason: failureReason(state, label) };
    return { state: 'error', reason: failureReason(state, label) };
  }
  const data = state.data;
  if (!data) return { state: 'error', reason: `No ${label} data was returned.` };
  const notPublished = canonicalCodes(data.not_published);
  if (measureKey === 'invoiced' && quietCodes(data, [company.code]).length) {
    const words = noInvoicesText([data.covered_from, data.covered_to]);
    return { state: 'empty', stateText: words, reason: `${words} for ${company.code}.`, source: sourceMetadata(measureKey, data, noDates) };
  }
  if (notPublished.includes(company.code)) {
    return {
      state: 'unpublished',
      reason: `${label} is not published for ${company.code} in the active version.`,
      source: sourceMetadata(measureKey, data, noDates),
    };
  }
  if (data.readiness === 'wrong-period') {
    return {
      state: 'error',
      reason: `No ${label} data for ${company.code} in the selected dates (outside the published period).`,
      source: sourceMetadata(measureKey, data, noDates),
    };
  }
  const selected = summaryRowsForCompany(data, company);
  if (selected.ambiguous) {
    return {
      state: 'error',
      reason: `${label} returned more than one currency for ${company.code}; no single amount is shown.`,
      source: sourceMetadata(measureKey, data, noDates),
    };
  }
  if (selected.rows.length === 0) {
    const reason = data.readiness === 'no-data'
      ? `No ${label} activity was published for ${company.code}.`
      : `No ${label} rows were returned for ${company.code} in the selected dates.`;
    return { state: 'empty', reason, source: sourceMetadata(measureKey, data, noDates) };
  }
  const value = addExactDecimals(selected.rows.map((row) => row.total));
  if (value === null) {
    return {
      state: 'error',
      reason: `${label} for ${company.code} returned a value that is not an exact decimal; no amount is shown.`,
      source: sourceMetadata(measureKey, data, noDates),
    };
  }
  const partial = data.readiness === 'partial';
  return {
    state: partial ? 'partial' : 'ready',
    value,
    iso: selected.currency || company.currency || '',
    kind: 'money',
    reason: partial
      ? `Published coverage ${coveredText(data, noDates) || 'is narrower than the selected range'}.`
      : '',
    hint: partial ? `Coverage ${coveredText(data, noDates) || 'partial'}` : '',
    source: sourceMetadata(measureKey, data, noDates),
    basis: selected.basis,
    currency: selected.currency,
    rows: selected.rows,
  };
}

// Per-measure coverage truth for one company row. Published empty/no-activity
// counts as covered; loading is still checking; unpublished/error/missing are
// missing measures. The label never says "Complete" for a partial check set.
export function companyCoverage(cells = {}) {
  const keys = ['invoiced', 'paid', 'committed', 'openCommitment'];
  const states = keys.map((key) => cells?.[key]?.state ?? 'empty');
  const loading = states.some((state) => state === 'loading');
  const coveredStates = new Set(['ready', 'partial', 'stale', 'empty']);
  const covered = states.filter((state) => coveredStates.has(state)).length;
  const missing = keys
    .filter((key, index) => !coveredStates.has(states[index]))
    .map((key) => HOME_MEASURE_LABELS[key]);
  const partial = states.some((state) => state === 'partial');
  if (loading) {
    return { label: 'Checking measures', tone: 'tag', covered, missing, partial, checking: true };
  }
  if (covered === keys.length) {
    if (partial) return { label: '4 of 4 measures published · Partial coverage', tone: 'warn', covered, missing, partial: true };
    return { label: '4 of 4 measures published', tone: 'good', covered, missing, partial: false };
  }
  if (covered === 0) {
    const allUnpublished = states.every((state) => state === 'unpublished');
    return {
      label: allUnpublished ? 'Not published' : 'No measures published',
      tone: 'warn', covered, missing, partial,
    };
  }
  return {
    label: `${covered} of 4 measures · Missing ${missing.join(', ')}`,
    tone: 'warn', covered, missing, partial,
  };
}

function sourceStatusRows(states, company, view) {
  const definitions = [
    { key: 'invoiced', label: 'Invoiced', state: states.invoiced, noDates: false, basis: 'posting dates' },
    { key: 'paid', label: 'Paid', state: states.paid, noDates: false, basis: 'event month' },
    { key: 'committed', label: 'Committed', state: states.committed, noDates: false, basis: 'PO document date' },
    { key: 'openCommitment', label: 'Open commitment', state: states.open, noDates: true, basis: 'snapshot, no date range' },
  ];
  return definitions.map(({ key, label, state, noDates, basis }) => {
    let stateLabel = 'Checking';
    let detail = '';
    if (!state || state.loading) {
      stateLabel = 'Checking';
      detail = 'Loading publication.';
    } else if (state.error) {
      if (key === 'invoiced' && quietCodes(state.error, [company.code]).length) { stateLabel = 'No invoices'; detail = `${noInvoicesText()} for ${company.code}.`; }
      else if (isUnpublishedError(state.error)) { stateLabel = 'Not published'; detail = 'Not published for this selection.'; }
      else if (isVersionError(state.error)) { stateLabel = 'Version changed'; detail = 'Data version changed; refresh required.'; }
      else { stateLabel = 'Unavailable'; detail = 'Could not be loaded.'; }
    } else if (!state.data) {
      stateLabel = 'Unavailable';
      detail = 'No response was returned.';
    } else {
      const data = state.data;
      const missing = canonicalCodes(data.not_published);
      const covered = coveredText(data, noDates);
      const version = data.version !== null && data.version !== undefined ? `version ${data.version}` : '';
      const coverage = covered ? `coverage ${covered}` : '';
      const missingText = missing.length ? ` · not published: ${missing.join(', ')}` : '';
      const facts = [basis, coverage, missingText.replace(/^ · /, ''), version].filter(Boolean).join(' · ');
      if (key === 'invoiced' && quietCodes(data, [company.code]).length) {
        stateLabel = 'No invoices';
        detail = `${noInvoicesText([data.covered_from, data.covered_to])} for ${company.code}${version ? ` · ${version}` : ''}.`;
      } else if (missing.includes(company.code)) {
        stateLabel = 'Not published';
        detail = `Not published for ${company.code}${version ? ` · ${version}` : ''}.`;
      } else if (data.readiness === 'wrong-period') {
        stateLabel = 'Outside published period';
        detail = `No data for ${view?.from && view?.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'the selected dates'}${coverage ? ` · ${coverage}` : ''}${version ? ` · ${version}` : ''}.`;
      } else if (data.readiness === 'no-data') {
        stateLabel = 'Published, no activity';
        detail = `No activity for ${company.code}${facts ? ` · ${facts}` : ''}.`;
      } else if (data.readiness === 'partial') {
        stateLabel = 'Partial coverage';
        detail = `${facts || 'Coverage is partial'}.`;
      } else {
        stateLabel = 'Published';
        detail = `${facts || 'Published'}.`;
      }
    }
    return { key, label, stateLabel, detail };
  });
}

function periodText(view) {
  return view?.from && view?.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'All dates';
}

// --- Monthly trend models ---------------------------------------------------

function fiscalFailure(fiscalState) {
  if (fiscalState?.error) {
    if (isUnpublishedError(fiscalState.error)) {
      return { state: 'unpublished', reason: 'Fiscal periods are not published for this selection.' };
    }
    if (isVersionError(fiscalState.error)) {
      return { state: 'error', reason: 'Fiscal periods version changed; refresh to continue.' };
    }
    return { state: 'error', reason: 'Fiscal periods could not be loaded.' };
  }
  return null;
}

// Single-company amount trend from published fiscal-period totals. Chooses one
// company, one basis (LOCAL preferred) and one currency (the company's own ISO
// when known). Months with no returned row stay gaps; no month is invented.
export function buildAmountTrendModel({ fiscalState, company = {}, view = {} } = {}) {
  const code = typeof company.code === 'string' ? company.code : '';
  const iso = typeof company.currency === 'string' ? company.currency.trim().toUpperCase() : '';
  if (!fiscalState || fiscalState.loading) {
    return { state: 'loading', reason: 'Loading fiscal periods…', rows: [], company: code, iso, companyCode: code };
  }
  const failure = fiscalFailure(fiscalState);
  if (failure) return { ...failure, rows: [], company: code, iso, companyCode: code };
  const allRows = Array.isArray(fiscalState.data?.rows) ? fiscalState.data.rows : [];
  if (!fiscalCompanyComplete(allRows, fiscalState.data?.more, code)) {
    return {
      state: 'truncated', stateTitle: TREND_WITHHELD_TITLE, reason: TREND_WITHHELD_REASON,
      rows: [], company: code, iso, companyCode: code,
    };
  }
  const companyRows = allRows.filter((row) => row && row.company_code === code);
  if (companyRows.length === 0) {
    return {
      state: 'empty', rows: [], company: code, iso, companyCode: code,
      reason: `No monthly amount history was returned for ${code}. A trend will appear once monthly data is available.`,
    };
  }
  let basis = null;
  let currency = null;
  let selected = [];
  for (const candidateBasis of ['LOCAL', 'DOCUMENT']) {
    const candidates = companyRows.filter((row) => row.basis === candidateBasis);
    if (candidates.length === 0) continue;
    if (iso) {
      const matched = candidates.filter((row) => String(row.currency ?? '').toUpperCase() === iso);
      if (matched.length > 0) {
        basis = candidateBasis;
        currency = iso;
        selected = matched;
        break;
      }
    }
    const currencies = [...new Set(candidates.map((row) => String(row.currency ?? '').toUpperCase()).filter(Boolean))];
    if (currencies.length === 1) {
      basis = candidateBasis;
      currency = currencies[0];
      selected = candidates;
      break;
    }
  }
  if (selected.length === 0) {
    return {
      state: 'unsupported', rows: [], company: code, iso, companyCode: code,
      reason: `The returned monthly rows for ${code} do not resolve to one ${iso ? `${iso} ` : ''}currency; an amount trend needs one currency.`,
    };
  }
  const from = typeof view?.from === 'string' ? view.from : '';
  const to = typeof view?.to === 'string' ? view.to : '';
  let specialExcluded = 0;
  const buckets = new Map();
  for (const row of selected) {
    const month = fiscalPeriodMonth(row.fiscal_year, row.fiscal_period);
    if (!month) { specialExcluded += 1; continue; }
    if ((from || to) && !monthWithinRange(month, from, to)) continue;
    const bucket = buckets.get(month) ?? [];
    bucket.push(row.total);
    buckets.set(month, bucket);
  }
  const months = [...buckets.keys()].sort();
  if (months.length === 0) {
    return {
      state: 'empty', rows: [], company: code, iso: currency, basis, companyCode: code, specialExcluded,
      reason: 'No published fiscal periods fall in the selected date range for this company.',
    };
  }
  const slots = monthSlots(months[0], months[months.length - 1]);
  const rows = [];
  for (const month of slots) {
    const values = buckets.get(month);
    if (!values) {
      rows.push({ key: month, label: shortMonthLabel(month), value: null, gap: true });
      continue;
    }
    const total = addExactDecimals(values);
    if (total === null) {
      return {
        state: 'error', rows: [], company: code, iso: currency, basis, companyCode: code, specialExcluded,
        reason: `A returned monthly amount for ${code} is not a valid exact decimal; no trend is shown.`,
      };
    }
    rows.push({ key: month, label: shortMonthLabel(month), value: total, gap: false });
  }
  return {
    state: 'ready',
    reason: '',
    rows,
    company: code,
    iso: currency,
    currency,
    basis,
    companyCode: code,
    version: fiscalState.data?.version ?? null,
    specialExcluded,
    firstMonth: months[0],
    lastMonth: months[months.length - 1],
  };
}

// Multi-company / All comparable invoice-line counts by month from published
// fiscal periods. Counts are summed across companies (counts are comparable;
// no money is added across currencies).
export function buildCountTrendModel({ fiscalState, view = {}, selectedCodes = null, currency = null } = {}) {
  if (!fiscalState || fiscalState.loading) {
    return { state: 'loading', reason: 'Loading fiscal periods…', rows: [], total: null };
  }
  const failure = fiscalFailure(fiscalState);
  if (failure) return { ...failure, rows: [], total: null };
  // A count across companies needs every one of them, so any further page withholds it.
  if (fiscalState.data?.more) {
    return {
      state: 'truncated', stateTitle: TREND_WITHHELD_TITLE, reason: TREND_WITHHELD_REASON,
      rows: [], total: null,
    };
  }
  const model = activityModel({
    fiscalState,
    view,
    selectedCodesList: selectedCodes,
    selectedCurrency: currency,
    mode: 'volume',
    originChoice: 'all',
  });
  if (model.status === 'loading') return { state: 'loading', reason: 'Loading fiscal periods…', rows: [], total: null };
  if (model.status === 'unpublished') return { state: 'unpublished', reason: model.reason, rows: [], total: null };
  if (model.status === 'stale') return { state: 'error', reason: model.reason, rows: [], total: null };
  if (model.status === 'error') return { state: 'error', reason: model.reason, rows: [], total: null };
  if (model.status === 'empty') {
    return {
      state: 'empty', reason: model.reason, rows: [], total: null,
      basis: model.basis ?? null, specialExcluded: model.specialExcluded ?? 0,
    };
  }
  const rows = model.rows.map((row) => ({
    key: row.month,
    label: shortMonthLabel(row.month),
    value: row.gap ? null : row.value,
    gap: row.gap,
    month: row.month,
  }));
  const total = sumCountValues(rows.filter((row) => !row.gap).map((row) => row.value));
  return {
    state: 'ready',
    reason: '',
    rows,
    total,
    basis: model.basis,
    currency: model.currency ?? currency,
    version: model.version,
    specialExcluded: model.specialExcluded ?? 0,
    invalidLines: Boolean(model.invalidLines),
    seriesLabel: model.seriesLabel,
  };
}

// Per-company line counts for one calendar month and basis, for the month
// detail dialog. Counts only, summed exactly; no money is read here.
export function buildMonthCompanyCounts({ fiscalState, selectedCodes = null, basis = null, month = '' } = {}) {
  const rows = Array.isArray(fiscalState?.data?.rows) ? fiscalState.data.rows : [];
  if (!rows.length || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { rows: [], basis: null, invalid: false };
  const wanted = Array.isArray(selectedCodes) && selectedCodes.length ? new Set(selectedCodes) : null;
  const inMonth = rows.filter((row) => row && fiscalPeriodMonth(row.fiscal_year, row.fiscal_period) === month
    && (!wanted || wanted.has(row.company_code)));
  let chosenBasis = basis;
  if (!chosenBasis) {
    chosenBasis = inMonth.some((row) => row.basis === 'LOCAL') ? 'LOCAL'
      : inMonth.some((row) => row.basis === 'DOCUMENT') ? 'DOCUMENT' : null;
  }
  if (!chosenBasis) return { rows: [], basis: null, invalid: false };
  const byCompany = new Map();
  let invalid = false;
  for (const row of inMonth) {
    if (row.basis !== chosenBasis) continue;
    const lineCount = countOf(row.lines);
    if (lineCount === null) { invalid = true; continue; }
    byCompany.set(row.company_code, (byCompany.get(row.company_code) ?? 0n) + lineCount);
  }
  const out = [...byCompany.entries()]
    .sort(([left], [right]) => String(left).localeCompare(String(right)))
    .map(([code, value]) => ({ code, value: value.toString() }));
  return { rows: out, basis: chosenBasis, invalid };
}

// --- Invoice origin composition --------------------------------------------

// Per-company invoice-origin line counts. Each company chooses LOCAL when it
// has LOCAL rows for its own code currency (DOCUMENT otherwise), matching the
// company table selection. A global basis choice would silently drop an
// AE01-style DOCUMENT-only company when another company publishes LOCAL rows.
function invoiceOriginCounts(data, companies = [], wanted = null) {
  const list = Array.isArray(companies) ? companies.slice() : [];
  if (list.length === 0) {
    const codes = [...new Set((Array.isArray(data?.totals) ? data.totals : [])
      .map((row) => row?.company_code)
      .filter((code) => typeof code === 'string' && code))];
    for (const code of codes) list.push({ code, currency: null });
  }
  const seen = new Set();
  const selectedList = list.filter((company) => {
    const code = company?.code;
    if (!code || seen.has(code)) return false;
    if (wanted && !wanted.has(code)) return false;
    seen.add(code);
    return true;
  });
  let po = 0n;
  let nonPo = 0n;
  let other = 0n;
  let hasRows = false;
  let anyRows = false;
  let invalid = false;
  let reason = '';
  const bases = new Set();
  for (const company of selectedList) {
    const selected = summaryRowsForCompany(data, company);
    if (selected.ambiguous) {
      invalid = true;
      reason = `Published invoice origin counts use more than one currency for ${company.code}; the invoice mix is not shown.`;
      continue;
    }
    if (selected.rows.length === 0) continue;
    hasRows = true;
    if (selected.basis) bases.add(selected.basis);
    for (const row of selected.rows) {
      const lines = countOf(row.lines);
      if (lines === null) {
        invalid = true;
        reason = 'Published invoice origin counts are incomplete; the invoice mix is not shown.';
        continue;
      }
      anyRows = true;
      if (row.origin === 'PO') po += lines;
      else if (row.origin === 'NON_PO') nonPo += lines;
      else other += lines;
    }
  }
  const basisList = [...bases].sort();
  const basis = basisList.length === 0 ? null : basisList.length === 1 ? basisList[0] : 'MIXED';
  return { invalid, reason, hasRows, anyRows, po, nonPo, other, basis };
}

// Invoice mix ring model from the published Invoiced summary counts. The ring
// is only offered when authorised origin counts exist and add to a positive
// denominator; unresolved origins stay outside the share and are labelled.
export function buildInvoiceMixModel({ invoicedState, companies = [] } = {}) {
  if (!invoicedState || invoicedState.loading) {
    return { state: 'loading', reason: 'Loading Invoiced origin counts…' };
  }
  const failure = sourceFailureState(invoicedState, 'Invoiced');
  if (failure) {
    const chosen = (Array.isArray(companies) ? companies : []).map((company) => company?.code).filter(Boolean);
    return chosen.length && quietCodes(invoicedState.error, chosen).length === chosen.length
      ? { state: 'empty', reason: `${noInvoicesText()} for this selection.` }
      : failure;
  }
  const data = invoicedState.data;
  if (!data) return { state: 'empty', reason: 'No Invoiced summary was returned for this selection.' };
  const companyCodes = (Array.isArray(companies) ? companies : []).map((company) => company?.code).filter(Boolean);
  const wanted = companyCodes.length ? new Set(companyCodes) : null;
  // A company without invoices adds no lines, so it does not make the mix partial.
  const listed = canonicalCodes(data.not_published).filter((code) => !wanted || wanted.has(code));
  const quiet = quietCodes(data, listed);
  const notPublished = listed.filter((code) => !quiet.includes(code));
  if (data.readiness === 'wrong-period') {
    return {
      state: 'empty',
      reason: `No Invoiced data for the selected dates (outside the published period${
        data.covered_from && data.covered_to ? ` ${datedText(data.covered_from)} to ${datedText(data.covered_to)}` : ''
      }).`,
      missing: notPublished,
    };
  }
  const counts = invoiceOriginCounts(data, companies, wanted);
  if (counts.invalid) {
    return {
      state: 'unsupported',
      reason: counts.reason || 'Published invoice origin counts are incomplete; the invoice mix is not shown.',
      missing: notPublished,
    };
  }
  if (!counts.basis || !counts.hasRows || data.readiness === 'no-data') {
    return { state: 'empty', reason: 'No invoice lines are published for this selection.', missing: notPublished };
  }
  const { po, nonPo, other } = counts;
  if (!counts.anyRows) {
    return { state: 'empty', reason: 'No invoice lines are published for the selected companies.', missing: notPublished };
  }
  const resolved = po + nonPo;
  if (resolved === 0n) {
    if (other > 0n) {
      return {
        state: 'unsupported',
        reason: 'All published invoice lines have unresolved origins; a PO-linked versus No PO share cannot be shown.',
        missing: notPublished,
        counts: { po: '0', nonPo: '0', other: other.toString() },
      };
    }
    return {
      state: 'empty',
      reason: 'No PO-linked or No PO invoice lines are published for this selection.',
      missing: notPublished,
      counts: { po: '0', nonPo: '0', other: '0' },
    };
  }
  const partial = data.readiness === 'partial' || notPublished.length > 0;
  const reason = partial
    ? (notPublished.length
      ? `Partial coverage: Invoiced is not published for ${notPublished.join(', ')}.`
      : `Partial coverage: the selected range extends beyond the published period${
        data.covered_from && data.covered_to ? ` ${datedText(data.covered_from)} to ${datedText(data.covered_to)}` : ''
      }.`)
    : '';
  const parts = [
    { key: 'po', label: 'PO linked', value: po.toString() },
    { key: 'nonpo', label: 'No PO', value: nonPo.toString() },
  ];
  if (other > 0n) {
    parts.push({ key: 'unresolved', label: 'Unresolved origin', value: other.toString(), kind: 'unresolved' });
  }
  return {
    state: partial ? 'partial' : 'ready',
    reason,
    variant: 'origin',
    originSupported: true,
    parts,
    denominator: resolved.toString(),
    counts: { po: po.toString(), nonPo: nonPo.toString(), other: other.toString() },
    basis: counts.basis,
    version: data.version ?? null,
    missing: notPublished,
    partial,
    centerKey: 'po',
    // AUD-10: the share counts invoice lines, not value, and the ring says so. Kept
    // short to sit inside the ring; the subtitle and legend name the PO link.
    centerLabel: 'of lines',
  };
}

// --- Company rows for CompanyHierarchy -------------------------------------

// AUD-66: companies with figures come first. The order is left alone while a
// figure is still being read, so rows do not move under the reader.
const FIGURE_STATES = new Set(['ready', 'partial', 'stale']);

function figuresFirst(rows) {
  const states = rows.map((row) => Object.values(row.cells).map((cell) => cell?.state));
  if (states.some((list) => list.includes('loading'))) return rows;
  const has = states.map((list) => list.some((state) => FIGURE_STATES.has(state)));
  return [...rows.filter((_, index) => has[index]), ...rows.filter((_, index) => !has[index])];
}

export function buildCompanyRows({ companies = [], states = {}, view = {}, fiscalState = null } = {}) {
  const list = Array.isArray(companies) ? companies : [];
  return figuresFirst(list.map((company) => {
    const invoicedCell = buildMeasureCell({ state: states.invoiced, company, measureKey: 'invoiced' });
    const paidCell = buildMeasureCell({ state: states.paid, company, measureKey: 'paid' });
    const committedCell = buildMeasureCell({ state: states.committed, company, measureKey: 'committed' });
    const openCell = buildMeasureCell({ state: states.open, company, measureKey: 'openCommitment' });
    const cells = {
      invoiced: stripMeasureInfo(invoicedCell),
      paid: stripMeasureInfo(paidCell),
      committed: stripMeasureInfo(committedCell),
      openCommitment: stripMeasureInfo(openCell),
    };
    const inferredIso = [invoicedCell, paidCell, committedCell, openCell]
      .map((cell) => cell.iso || cell.currency)
      .find(Boolean) || '';
    const iso = company.currency || inferredIso || '';
    const coverage = companyCoverage(cells);
    const invoiceRows = Array.isArray(invoicedCell.rows) ? invoicedCell.rows : [];
    const breakdown = invoiceRows.map((row) => {
      const origin = row.origin === 'PO' ? 'PO linked' : row.origin === 'NON_PO' ? 'No PO' : (row.origin || 'Unresolved origin');
      return {
        key: `${row.origin ?? 'origin'}-${row.currency ?? iso}`,
        label: `Invoiced · ${origin}`,
        value: row.total,
        iso: row.currency || iso,
        kind: 'money',
      };
    });
    const invoicedReadiness = states.invoiced?.data?.readiness;
    const invoicedUsable = states.invoiced && !states.invoiced.loading && !states.invoiced.error
      && invoicedReadiness !== 'wrong-period' && invoicedReadiness !== 'no-data';
    const trend = fiscalState && invoicedUsable
      ? buildAmountTrendModel({ fiscalState, company: { ...company, code: company.code, currency: iso }, view })
      : null;
    const invoicedFailure = invoicedUsable ? null : sourceFailureState(states.invoiced, 'Invoiced');
    const trendModel = trend && (trend.state === 'ready' || trend.state === 'partial')
      ? {
        state: trend.state,
        reason: trend.reason,
        title: 'Invoice trend',
        subtitle: `${company.code}${iso ? ` · ${iso}` : ''} · Invoiced amount by month`,
        kind: 'money',
        iso: trend.iso,
        company: company.code,
        rows: trend.rows,
        meta: {
          metric: 'Invoiced amount',
          unit: 'company currency',
          population: company.code,
          period: periodText(view),
          coverage: `${trend.basis === 'DOCUMENT' ? 'Document' : 'Local'} basis${trend.version !== null && trend.version !== undefined ? ` · Fiscal periods version ${trend.version}` : ''}`,
        },
        note: trend.specialExcluded > 0
          ? `${trend.specialExcluded} special fiscal period row${trend.specialExcluded === 1 ? '' : 's'} (13-16) have no calendar month and are not plotted.`
          : '',
      }
      : null;
    const sources = sourceStatusRows(states, company, view);
    const periods = sources.map((entry) => `${entry.label}: ${entry.stateLabel}`).filter(Boolean);
    const detail = {
      periodLabel: periodText(view),
      effectivePeriods: periods,
      status: coverage.label,
      sources,
      breakdown,
      trendModel,
      trendNote: trend && !trendModel
        ? trend.reason
        : (invoicedFailure ? `Invoice trend withheld: ${invoicedFailure.reason}` : ''),
      note: `Amounts are in each company's own code currency (${iso || 'ISO unavailable'}). No multi-currency total is shown.`,
      message: coverage.covered === 0 && !coverage.checking
        ? `No published measures are available for ${company.code}${company.name ? ` (${company.name})` : ''} in this selection. No amount has been assumed.`
        : '',
    };
    return {
      code: company.code,
      permittedName: company.name ?? null,
      nameWithheld: Boolean(company.nameWithheld || !company.name),
      iso,
      currency: iso,
      cells,
      coverage: coverage.label,
      coverageTone: coverage.tone,
      detail,
      drill: { report: 'invoiced', company: company.code },
    };
  }));
}

function stripMeasureInfo(cell) {
  const clean = { ...cell };
  delete clean.rows;
  delete clean.basis;
  delete clean.currency;
  return clean;
}

// --- Applied summary and Home UI state -------------------------------------

export function appliedSummary({ companies = [], view = {}, invoicedState = null, currencyCount = 0 } = {}) {
  const list = Array.isArray(companies) ? companies : [];
  const codes = list.map((company) => company.code).filter(Boolean);
  const all = view?.companies === 'all';
  let companiesLabel;
  if (all) companiesLabel = `All authorised companies${list.length ? ` (${list.length})` : ''}`;
  else if (codes.length === 1) {
    const company = list[0];
    companiesLabel = company?.name ? `${company.code} · ${company.name}` : company?.code || 'No companies selected';
  } else if (codes.length > 1) {
    const shown = codes.slice(0, 6).join(', ');
    companiesLabel = `${codes.length} companies selected${shown ? ` · ${shown}${codes.length > 6 ? '…' : ''}` : ''}`;
  } else companiesLabel = 'No companies selected';
  const periodLabel = periodText(view);
  const isos = [...new Set(list.map((company) => company.currency).filter(Boolean))];
  const currency = 'company';
  const iso = isos.length === 1 ? isos[0] : '';
  const knownCurrencyCount = Number.isInteger(currencyCount) && currencyCount > 0 ? currencyCount : isos.length;
  let reportingLabel = '';
  let partial = false;
  let missingCount = 0;
  if (invoicedState && !invoicedState.loading) {
    if (invoicedState.error) {
      if (codes.length && quietCodes(invoicedState.error, codes).length === codes.length) reportingLabel = `0 of ${list.length} companies reporting · Invoiced · No invoices`;
      else if (isUnpublishedError(invoicedState.error)) reportingLabel = `0 of ${list.length} companies reporting · Invoiced · Not published`;
      else if (isVersionError(invoicedState.error)) reportingLabel = 'Reporting check unavailable · version changed';
      else reportingLabel = 'Reporting unavailable';
    } else if (invoicedState.data) {
      const data = invoicedState.data;
      const missing = canonicalCodes(data.not_published);
      const withoutRows = missing.filter((code) => codes.includes(code));
      const quiet = quietCodes(data, withoutRows);
      const missingSelected = withoutRows.filter((code) => !quiet.includes(code));
      missingCount = missingSelected.length;
      const reported = Math.max(0, list.length - withoutRows.length);
      const parts = [`${reported} of ${list.length} companies reporting`, 'Invoiced'];
      if (quiet.length) parts.push(`${quiet.length} with no invoices`);
      if (knownCurrencyCount > 0) parts.push(`${knownCurrencyCount} ${knownCurrencyCount === 1 ? 'currency' : 'currencies'}`);
      reportingLabel = parts.join(' · ');
      partial = data.readiness === 'partial' || missingSelected.length > 0;
      if (data.readiness === 'wrong-period') {
        reportingLabel = `0 of ${list.length} companies reporting · Invoiced · Outside selected period`;
        partial = false;
      }
    } else {
      reportingLabel = 'Reporting status unavailable';
    }
  } else if (invoicedState) {
    reportingLabel = 'Checking reporting coverage…';
  }
  return {
    companies: view?.companies ?? '',
    companiesLabel,
    periodLabel,
    currency,
    iso,
    currencyCount: knownCurrencyCount,
    reportingLabel,
    coverage: partial
      ? {
        partial: true,
        missingCount,
        label: missingCount > 0
          ? `${missingCount} ${missingCount === 1 ? 'company is' : 'companies are'} missing published Invoiced data`
          : 'Partial Invoiced coverage for the selected range',
      }
      : null,
  };
}

export function defaultHomeUiState({ singleCode = '' } = {}) {
  return {
    focusCode: singleCode || '',
    metricMode: singleCode ? 'amount' : 'count',
    modeTouched: false,
    expanded: singleCode ? [singleCode] : [],
    query: '',
    sort: null,
    selectedPoint: null,
  };
}

// Keep only focus/expansions that remain in the authorised selection. The
// metric mode and query/sort survive; a single company keeps its own focus.
export function reconcileHomeUiState(ui, { companies = [], singleCode = '' } = {}) {
  const source = ui && typeof ui === 'object' ? ui : {};
  const codes = new Set((Array.isArray(companies) ? companies : []).map((company) => company?.code).filter(Boolean));
  let focusCode = typeof source.focusCode === 'string' ? source.focusCode : '';
  if (focusCode && !codes.has(focusCode)) focusCode = '';
  if (singleCode && codes.has(singleCode)) focusCode = singleCode;
  if (!singleCode && focusCode && !codes.has(focusCode)) focusCode = '';
  const expanded = [...new Set((Array.isArray(source.expanded) ? source.expanded : []).filter((code) => codes.has(code)))];
  const modeTouched = source.modeTouched === true;
  let metricMode;
  if (singleCode) {
    if (!modeTouched) metricMode = 'amount';
    else metricMode = source.metricMode === 'count' ? 'count' : 'amount';
  } else {
    metricMode = source.metricMode === 'amount' ? 'amount' : 'count';
  }
  return {
    focusCode,
    metricMode,
    modeTouched,
    expanded,
    query: typeof source.query === 'string' ? source.query : '',
    sort: source.sort && typeof source.sort === 'object' && typeof source.sort.key === 'string'
      ? { key: source.sort.key, direction: source.sort.direction === 'desc' ? 'desc' : 'asc' }
      : null,
    selectedPoint: typeof source.selectedPoint === 'string' ? source.selectedPoint : null,
  };
}

// Resolve focus for the chart from UI state and the authorised selection.
export function chartFocus({ ui, companies = [], metricMode = 'count' } = {}) {
  const list = Array.isArray(companies) ? companies : [];
  const codes = list.map((company) => company.code);
  if (metricMode !== 'amount') return { mode: 'count', company: null, code: '', iso: '' };
  const focusCode = ui?.focusCode && codes.includes(ui.focusCode) ? ui.focusCode : '';
  if (!focusCode) return { mode: 'amount', company: null, code: '', iso: '', needsCompany: true };
  const company = list.find((entry) => entry.code === focusCode) ?? null;
  const iso = company?.currency || '';
  return { mode: 'amount', company, code: focusCode, iso, needsCompany: false };
}

// Build the Invoiced rows hash for a company (and optional month/basis/currency).
export function invoicedDrillHash({ company = '', month = '', basis = '', currency = '' } = {}) {
  const parts = [];
  if (month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)) parts.push(`month=${month}`);
  if (company && /^[A-Z0-9]{1,4}$/.test(company)) parts.push(`company=${company}`);
  if (basis === 'DOCUMENT' || basis === 'LOCAL') parts.push(`basis=${basis}`);
  if (/^[A-Z]{3}$/.test(currency)) parts.push(`currency=${currency}`);
  const serialized = parts.join(';');
  return serialized
    ? `#/report/invoiced/rows?slice=${encodeURIComponent(serialized)}`
    : '#/report/invoiced';
}

export { monthLabel, monthWithinRange };
