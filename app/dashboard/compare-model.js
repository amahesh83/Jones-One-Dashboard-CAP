// Pure display and comparison helpers for the Jones One Overview and Compare
// companies screens.
//
// No React, DOM or browser globals, so Node unit tests can import this file.
// Money is an exact decimal string returned by the service: it is never parsed
// through Number, never added or converted here. Compact labels use BigInt only
// and keep the exact string for exact mode, titles and tables. Counts come from
// server-returned integer fields; percentages are BigInt ratios over the same
// published population and are never averages of other percentages.
import { parseDecimal } from './home-chart.js';
import { sortRecords } from './sort-utils.js';
import {
  fiscalPeriodMonth,
  monthLabel,
  monthWithinRange,
} from './home-drill.js';
import { noInvoicesText, quietCodes } from './no-invoices.js';
import { parseSlice, serializeSlice, sliceMonthRange } from './report-slice.js';
import {
  savedNumberFormat,
  formatNumber,
  parseExactDecimal,
} from './number-format.js';
import { normalizeNumberPreferences } from './preferences.js';
import { datedText } from './date-format.js';
import { EUR_HELD_BACK, EUR_NOT_AVAILABLE } from './eur-view.js';

export const THRESHOLDS = Object.freeze({
  overduePct: 8,
  directPct: 14,
  marginPp: 2,
  note: 'Illustration defaults only: 8% overdue orders, 14% direct invoices and a decline of at least 2 percentage points in project margin. They are not approved policy or evidence of financial risk. Direct invoices may be legitimate.',
});

const ISO_CURRENCY = /^[A-Z]{3}$/;
const COMPANY_CODE = /^[A-Z0-9]{1,4}$/;

export function validCurrency(value) {
  return typeof value === 'string' && ISO_CURRENCY.test(value.trim().toUpperCase())
    ? value.trim().toUpperCase() : null;
}

export function canonicalCodes(value) {
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  const set = new Set();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const code = item.trim().toUpperCase();
    if (code && code !== 'ALL' && COMPANY_CODE.test(code)) set.add(code);
  }
  return [...set].sort();
}

export function explicitCodes(view) {
  if (!view || !view.companies || view.companies === 'all') return null;
  return String(view.companies).split(',').map((code) => code.trim().toUpperCase())
    .filter((code) => COMPANY_CODE.test(code));
}

// --- exact decimal display -------------------------------------------------

export function parseExact(value) {
  return parseExactDecimal(value);
}

// Shared exact monetary formatter (number-format.js). Money is never coerced
// through Number: grouping, rounding, accounting negatives, compact K/M/B and
// the unrounded source value all come from the typed shared renderer. Display
// mode follows the caller's preferences (default exact grouped, two decimals).
export function compareNumberPreferences(preferences) {
  return normalizeNumberPreferences(preferences ?? savedNumberFormat());
}

export function formatMoneyResult(value, options = {}) {
  const preferences = compareNumberPreferences(options.preferences);
  const display = options.display ?? (options.exact ? 'exact' : preferences.display);
  return formatNumber(value, {
    ...preferences,
    role: 'amount',
    iso: options.currency ?? undefined,
    display,
    currencyDisplay: options.currencyDisplay ?? 'iso-before',
  });
}

export function formatMoney(value, exact = false, options = {}) {
  const result = formatMoneyResult(value, {
    ...options,
    exact,
    currencyDisplay: options.currencyDisplay ?? 'plain',
  });
  return result.ok ? result.text : null;
}

export function formatCompactMoney(value) {
  const result = formatCompactMoneyResult(value);
  return result.ok ? result.text : null;
}

export function formatCompactMoneyResult(value) {
  return formatNumber(value, {
    ...savedNumberFormat(),
    role: 'amount',
    display: 'compact',
    currencyDisplay: 'plain',
  });
}

export function formatCountDisplay(value, preferences) {
  const source = typeof value === 'bigint' ? value.toString() : value;
  const result = formatNumber(source, {
    ...compareNumberPreferences(preferences),
    role: 'count',
  });
  return result.ok ? result.text : null;
}

export function formatCountLocale(value, preferences) {
  return formatCountDisplay(value, preferences) ?? '—';
}

// A published ratio/rate string is already a percentage value (for example
// "50.0" from ratioPercent, or "50.0" stored as a percentage). Format it with
// the typed percentage renderer at the one-decimal KPI precision.
export function formatRateDisplay(rate, preferences) {
  if (typeof rate !== 'string' || rate === '') return null;
  const result = formatNumber(rate, {
    ...compareNumberPreferences(preferences),
    role: 'percentage',
    percentDigits: 1,
  });
  return result.ok ? result.text : null;
}

export function formatRatioDisplay(ratio, preferences) {
  if (typeof ratio !== 'string' || ratio === '') return null;
  const result = formatNumber(ratio, {
    ...compareNumberPreferences(preferences),
    role: 'ratio',
    percentDigits: 1,
  });
  return result.ok ? result.text : null;
}

export function basisLabel(basis) {
  if (basis === 'LOCAL') return 'Local';
  if (basis === 'DOCUMENT') return 'Document';
  if (basis === 'MIXED') return 'Mixed (per company)';
  return basis ? String(basis) : '—';
}

export function originLabel(origin) {
  if (origin === 'NON_PO') return 'No PO';
  if (origin === 'PO') return 'PO';
  return origin ? String(origin) : '';
}

export function countOf(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  }
  if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value);
  return null;
}

export function countText(value) {
  const count = countOf(value);
  return count === null ? '—' : grouped(count);
}

// A count inside a sentence, with the reader's separators.
const grouped = (count) => formatCountDisplay(count.toString()) ?? count.toString();

// One-decimal percentage text from two counts over the same population.
// Returns null when there is no denominator; never invents 0%.
export function ratioPercent(numerator, denominator) {
  const top = typeof numerator === 'bigint' ? numerator : countOf(numerator);
  const bottom = typeof denominator === 'bigint' ? denominator : countOf(denominator);
  if (top === null || bottom === null || bottom === 0n) return null;
  const tenths = (top * 1000n + bottom / 2n) / bottom;
  return `${tenths / 10n}.${tenths % 10n}`;
}

// Sort a list by an exact numeric value descending with a stable text tie-break
// when both values are equal or missing.
export function compareDescThenCode(leftValue, rightValue, leftCode, rightCode) {
  const a = leftValue === null || leftValue === undefined ? null : leftValue;
  const b = rightValue === null || rightValue === undefined ? null : rightValue;
  if (a !== null && b !== null) {
    if (typeof a === 'bigint' && typeof b === 'bigint' && a !== b) return a > b ? -1 : 1;
    if (typeof a === 'string' && typeof b === 'string' && a !== b && /^-?\d/.test(a) && /^-?\d/.test(b)) {
      const ma = parseDecimal(a);
      const mb = parseDecimal(b);
      if (ma && mb) {
        const scale = Math.max(ma.scale, mb.scale);
        const na = ma.magnitude * 10n ** BigInt(scale - ma.scale) * (ma.negative ? -1n : 1n);
        const nb = mb.magnitude * 10n ** BigInt(scale - mb.scale) * (mb.negative ? -1n : 1n);
        if (na !== nb) return na > nb ? -1 : 1;
      }
    }
  }
  if (a !== null && b === null) return -1;
  if (a === null && b !== null) return 1;
  return String(leftCode ?? '').localeCompare(String(rightCode ?? ''));
}

// --- company comparison table sorting -------------------------------------

// Columns whose value is a monetary amount on a Local or Document basis. A
// single ISO group can still mix bases across companies; amount sorts must
// never interleave or rank those rows together.
export const TABLE_AMOUNT_BASIS_FIELDS = Object.freeze({
  invPo: 'invoicedBasis',
  invNonPo: 'invoicedBasis',
  paid: 'paidBasis',
  committed: 'committedBasis',
  open: 'openBasis',
});

export function tableSortBasis(row, key) {
  const field = TABLE_AMOUNT_BASIS_FIELDS[key];
  if (!field) return null;
  const basis = row?.[field];
  return basis === 'LOCAL' || basis === 'DOCUMENT' ? basis : null;
}

export function tableSortMixesBases(rows, key) {
  if (!Object.hasOwn(TABLE_AMOUNT_BASIS_FIELDS, key)) return false;
  const bases = new Set((Array.isArray(rows) ? rows : []).map((row) => tableSortBasis(row, key)).filter(Boolean));
  return bases.size > 1;
}

function compareTableSortValue(left, right, key) {
  if (key === 'name') return String(left ?? '').localeCompare(String(right ?? ''));
  if (typeof left === 'bigint' && typeof right === 'bigint') return left === right ? 0 : left > right ? 1 : -1;
  if (typeof left === 'string' && typeof right === 'string') {
    const a = parseExact(left);
    const b = parseExact(right);
    if (!a || !b) return 0;
    const scale = Math.max(a.scale, b.scale);
    const na = (a.negative ? -a.magnitude : a.magnitude) * 10n ** BigInt(scale - a.scale);
    const nb = (b.negative ? -b.magnitude : b.magnitude) * 10n ** BigInt(scale - b.scale);
    return na === nb ? 0 : na > nb ? 1 : -1;
  }
  return 0;
}

function tableSortValue(row, key) {
  switch (key) {
    case 'po': return row.poCount;
    case 'invPo': return row.invoicedPoValue;
    case 'invNonPo': return row.invoicedNonPoValue;
    case 'paid': return row.paidValue;
    case 'committed': return row.committedValue;
    case 'open': return row.openValue;
    default: return row.name || row.code;
  }
}

// Sort a company table within one compatible basis. For a monetary column the
// visible ISO group may contain Local and Document rows; those are grouped
// (Local, then Document, then any with no basis) and sorted inside each group,
// so rows from different bases are never interleaved or ranked together.
// Same-basis rows sort by the exact value; missing values stay last and ties
// stay stable by company code.
export function sortCompanyTableRows(rows, sort) {
  const list = Array.isArray(rows) ? rows.slice() : [];
  const key = typeof sort?.key === 'string' && sort.key ? sort.key : 'name';
  const dir = sort?.dir === 'desc' ? 'desc' : 'asc';
  const sortSubset = (subset) => subset.slice().sort((left, right) => {
    const a = tableSortValue(left, key);
    const b = tableSortValue(right, key);
    if (a === null || a === undefined) {
      if (b === null || b === undefined) return String(left.code ?? '').localeCompare(String(right.code ?? ''));
      return 1;
    }
    if (b === null || b === undefined) return -1;
    const compared = compareTableSortValue(a, b, key);
    if (compared !== 0) return dir === 'asc' ? compared : -compared;
    return String(left.code ?? '').localeCompare(String(right.code ?? ''));
  });
  if (!tableSortMixesBases(list, key)) return sortSubset(list);
  const groups = new Map();
  for (const row of list) {
    const groupKey = tableSortBasis(row, key) ?? '';
    if (!groups.has(groupKey)) groups.set(groupKey, []);
    groups.get(groupKey).push(row);
  }
  const rank = (basis) => (basis === 'LOCAL' ? 0 : basis === 'DOCUMENT' ? 1 : 2);
  const orderedKeys = [...groups.keys()].sort((left, right) => rank(left) - rank(right) || left.localeCompare(right));
  return orderedKeys.flatMap((groupKey) => sortSubset(groups.get(groupKey)));
}

// --- company identity and currency groups ----------------------------------

function inferLocalCurrency(code, summaries, fiscalRows) {
  for (const summary of Array.isArray(summaries) ? summaries : []) {
    const totals = Array.isArray(summary?.totals) ? summary.totals : [];
    const row = totals.find((item) => item?.company_code === code && item?.basis === 'LOCAL' && validCurrency(item.currency));
    if (row) return validCurrency(row.currency);
  }
  for (const row of Array.isArray(fiscalRows) ? fiscalRows : []) {
    if (row?.company_code === code && row?.basis === 'LOCAL' && validCurrency(row.currency)) {
      return validCurrency(row.currency);
    }
  }
  return null;
}

// Resolve the selected companies with role-safe names and ISO currency.
// `rows` is the server's companies/myCompanies() list; an explicit company scope
// never expands to All, and 'all' uses only the authorised rows returned.
export function buildCompanies({ rows = [], view = null, summaries = [], fiscalRows = [] } = {}) {
  if (view && !view.companies) return [];
  const known = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row.code !== 'string' || !COMPANY_CODE.test(row.code.trim().toUpperCase())) continue;
    const code = row.code.trim().toUpperCase();
    known.set(code, {
      code,
      name: typeof row.name === 'string' && row.name.trim() ? row.name : null,
      currency: validCurrency(row.currency) ?? validCurrency(row.local_currency) ?? null,
    });
  }
  const explicit = explicitCodes(view);
  let codes;
  if (explicit) {
    codes = explicit;
  } else if (known.size > 0) {
    codes = [...known.keys()];
  } else {
    const found = new Set();
    for (const summary of Array.isArray(summaries) ? summaries : []) {
      for (const row of Array.isArray(summary?.totals) ? summary.totals : []) {
        if (typeof row?.company_code === 'string' && COMPANY_CODE.test(row.company_code)) found.add(row.company_code);
      }
      for (const code of canonicalCodes(summary?.not_published)) found.add(code);
    }
    for (const row of Array.isArray(fiscalRows) ? fiscalRows : []) {
      if (typeof row?.company_code === 'string' && COMPANY_CODE.test(row.company_code)) found.add(row.company_code);
    }
    codes = [...found];
  }
  return codes.map((code) => {
    const entry = known.get(code) ?? { code, name: null, currency: null };
    return {
      code,
      name: entry.name,
      currency: entry.currency ?? inferLocalCurrency(code, summaries, fiscalRows),
      nameWithheld: entry.name === null,
    };
  });
}

export function currencyGroups(companies) {
  const map = new Map();
  for (const company of Array.isArray(companies) ? companies : []) {
    const key = company.currency || 'UNSPECIFIED';
    const group = map.get(key) ?? { currency: key, code: key, count: 0, codes: [], companies: [] };
    group.count += 1;
    group.codes.push(company.code);
    group.companies.push(company);
    map.set(key, group);
  }
  return [...map.values()].sort((left, right) => {
    if (left.currency === 'UNSPECIFIED') return right.currency === 'UNSPECIFIED' ? 0 : 1;
    if (right.currency === 'UNSPECIFIED') return -1;
    if (left.count !== right.count) return right.count - left.count;
    return left.currency.localeCompare(right.currency);
  });
}

// Default currency: the first selected company's own ISO currency when known,
// otherwise the first group. The choice never changes the company selection.
export function initialCurrency(companies, groups) {
  for (const company of Array.isArray(companies) ? companies : []) {
    if (company.currency && groups.some((group) => group.currency === company.currency)) return company.currency;
  }
  return groups[0]?.currency ?? '';
}

// Scope wording shared by Overview and Compare companies. It always describes
// the actual applied selection: All companies (with or without its authorised
// rows yet), a specific single or multi company selection, or truly none. It
// never says "No company selected" while a scope is selected or still loading.
export function scopeSummary({ companies = [], groups = null, view = null, companyList = null, eur = false } = {}) {
  const list = Array.isArray(companies) ? companies : [];
  const count = list.length;
  const companyGroups = Array.isArray(groups) ? groups : currencyGroups(list);
  const selected = typeof view?.companies === 'string' && view.companies.length > 0;
  const all = view?.companies === 'all';
  const loading = Boolean(companyList?.loading);
  const rowsKnown = Array.isArray(companyList?.rows);
  const hasCompanyRows = rowsKnown && companyList.rows.length > 0;
  const loadingList = loading && !hasCompanyRows;
  const listError = Boolean(companyList?.error);
  const noRowsSettled = rowsKnown && !loading && !listError && companyList.rows.length === 0;
  if (!selected) {
    return {
      state: 'none', selected: false, all: false, count: 0,
      desc: 'No company selected', selectionText: 'Choose companies',
    };
  }
  if (all && loadingList) {
    return {
      state: 'checking', selected: true, all: true, count,
      desc: 'All companies · checking authorised companies…', selectionText: 'All companies · checking…',
    };
  }
  if (all && noRowsSettled) {
    return {
      state: 'empty', selected: true, all: true, count: 0,
      desc: 'All companies · no authorised companies', selectionText: 'All companies (0)',
    };
  }
  if (all && count === 0) {
    if (listError) {
      return {
        state: 'unavailable', selected: true, all: true, count: 0,
        desc: 'All companies · authorised list unavailable', selectionText: 'All companies · list unavailable',
      };
    }
    return {
      state: 'empty', selected: true, all: true, count: 0,
      desc: 'All companies · no authorised companies', selectionText: 'All companies (0)',
    };
  }
  if (!all && count === 0) {
    return {
      state: 'empty', selected: true, all: false, count: 0,
      desc: 'Selected companies · no valid company code', selectionText: 'Choose companies',
    };
  }
  const single = count === 1 ? list[0] : null;
  const unknownCurrency = loadingList ? 'checking currency…' : 'currency unavailable';
  const prefix = all ? `All companies (${count})` : `${count} companies selected`;
  let desc;
  if (eur) {
    desc = single && !all ? `${single.code} · Group currency EUR`
      : single && all ? `${prefix} · ${single.code} · Group currency EUR`
        : `${prefix} · Group currency EUR · one scale`;
  } else if (single && !all) {
    desc = `${single.code} · ${single.currency || unknownCurrency}`;
  } else if (single && all) {
    desc = `${prefix} · ${single.code} · ${single.currency || unknownCurrency}`;
  } else if (companyGroups.some((group) => group.currency === 'UNSPECIFIED')) {
    // A currency that is not known is not a currency: while any is missing, say so instead of counting it.
    desc = `${prefix} · ${unknownCurrency}`;
  } else if (companyGroups.length === 1) {
    desc = `${prefix} · ${companyGroups[0].currency} · same currency`;
  } else if (companyGroups.length > 1) {
    desc = `${prefix} · ${companyGroups.length} currencies · amounts kept separate`;
  } else {
    desc = `${prefix} · ${unknownCurrency}`;
  }
  const selectionText = all
    ? `All companies (${count})`
    : count === 1
      ? desc
      : `${count} companies`;
  return { state: 'selected', selected: true, all, count, desc, selectionText };
}

// --- summary helpers -------------------------------------------------------

export function isUnpublishedError(error) {
  return error?.code === 'SourceNotPublished' || error?.status === 424;
}

export function isVersionError(error) {
  return error?.code === 'VersionChanged' || error?.status === 409;
}

export function summaryReadinessText(data) {
  if (!data) return '';
  if (data.readiness === 'partial') return 'Partial coverage';
  if (data.readiness === 'wrong-period') return 'No data for the selected dates';
  if (data.readiness === 'no-data') return 'No activity in published data';
  return '';
}

// Invoice posting-line counts by company from the Invoiced summary. Basis is
// chosen per company: LOCAL (the company's own currency) when that company has
// LOCAL rows, otherwise that company's DOCUMENT rows. A single global basis
// choice dropped a selected company that only published DOCUMENT rows and then
// reported a confident rate. `byBasis` keeps every basis so aggregates can
// refuse to combine across bases; `byCompany` holds each company's chosen entry
// (with its `basis`). The counts are posting lines, not distinct invoice
// documents; labels say so.
export function invoiceCounts(invoicedData) {
  const totals = Array.isArray(invoicedData?.totals) ? invoicedData.totals : [];
  const byBasis = new Map();
  if (totals.length === 0) {
    return { basis: null, byCompany: new Map(), byBasis, mixed: false, invalid: false, hasRows: false };
  }
  let invalid = false;
  for (const row of totals) {
    const basis = row?.basis;
    if (basis !== 'LOCAL' && basis !== 'DOCUMENT' && basis !== 'EUR') { invalid = true; continue; }
    const code = typeof row.company_code === 'string' ? row.company_code : '';
    if (!code) continue;
    if (!byBasis.has(basis)) byBasis.set(basis, new Map());
    const map = byBasis.get(basis);
    const entry = map.get(code) ?? { code, basis, total: 0n, po: 0n, nonPo: 0n, other: 0n };
    const lines = countOf(row.lines);
    if (lines === null) {
      invalid = true;
    } else {
      entry.total += lines;
      if (row.origin === 'PO') entry.po += lines;
      else if (row.origin === 'NON_PO') entry.nonPo += lines;
      else entry.other += lines;
    }
    map.set(code, entry);
  }
  if (byBasis.size === 0) {
    return { basis: null, byCompany: new Map(), byBasis, mixed: false, invalid, hasRows: false };
  }
  const codes = new Set();
  for (const map of byBasis.values()) for (const code of map.keys()) codes.add(code);
  const byCompany = new Map();
  for (const code of codes) {
    const local = byBasis.get('LOCAL')?.get(code);
    const document = byBasis.get('DOCUMENT')?.get(code);
    const euro = byBasis.get('EUR')?.get(code);
    const chosen = local ?? document ?? euro;
    if (chosen) byCompany.set(code, { ...chosen, basis: local ? 'LOCAL' : document ? 'DOCUMENT' : 'EUR' });
  }
  const basesUsed = new Set([...byCompany.values()].map((entry) => entry.basis));
  const basis = basesUsed.size === 1 ? [...basesUsed][0] : null;
  return {
    basis,
    byCompany,
    byBasis,
    mixed: basesUsed.size > 1,
    invalid,
    hasRows: byCompany.size > 0,
  };
}

// "Invoices without PO" indicator from the Invoiced summary totals: no-PO
// posting lines divided by all posting lines on one company-chosen basis.
// When selected companies publish on different bases (Local and Document) no
// combined rate is invented: the mixed state carries each basis separately and
// marks the figure partial. Never labels a legitimate direct invoice an error.
export function noPoIndicator(invoicedState, selectedCodesList) {
  if (!invoicedState || invoicedState.loading) {
    return { state: 'loading', reason: 'Checking Invoiced summary…' };
  }
  if (invoicedState.error) {
    if (isUnpublishedError(invoicedState.error)) {
      return { state: 'unavailable', reason: 'Invoiced summary not published for this selection.' };
    }
    if (isVersionError(invoicedState.error)) {
      return { state: 'stale', reason: 'Invoiced data version changed; refresh to continue.' };
    }
    return { state: 'unavailable', reason: 'Invoiced summary could not be loaded.' };
  }
  const data = invoicedState.data;
  if (!data) return { state: 'unavailable', reason: 'Invoiced summary not available.' };
  if (data.readiness === 'wrong-period') {
    return { state: 'unavailable', reason: 'No Invoiced data for the selected dates.' };
  }
  if (data.version === null || data.version === undefined) {
    return { state: 'stale', reason: 'Invoiced summary did not return a publication version; refresh to continue.' };
  }
  const counts = invoiceCounts(data);
  if (counts.byCompany.size === 0) {
    return { state: 'no-activity', reason: 'No invoice posting lines in the published selection.' };
  }
  const wanted = selectedCodesList && selectedCodesList.length
    ? (() => {
      const allowed = new Set(canonicalCodes(selectedCodesList));
      return [...counts.byCompany.values()].filter((entry) => allowed.has(entry.code));
    })()
    : [...counts.byCompany.values()];
  const notPublished = canonicalCodes(data.not_published);
  if (wanted.length === 0) {
    return {
      state: 'no-activity',
      reason: 'No invoice posting lines were returned for the selected companies.',
      partial: notPublished.length > 0 || data.readiness === 'partial',
      notPublished,
      invalid: counts.invalid,
    };
  }
  const groups = new Map();
  for (const entry of wanted) {
    const group = groups.get(entry.basis) ?? { basis: entry.basis, numerator: 0n, denominator: 0n, codes: [] };
    group.numerator += entry.nonPo;
    group.denominator += entry.total;
    group.codes.push(entry.code);
    groups.set(entry.basis, group);
  }
  const groupList = [...groups.values()].sort((left, right) => left.basis.localeCompare(right.basis));
  if (groupList.length > 1) {
    return {
      state: 'mixed',
      numerator: null,
      denominator: null,
      rate: null,
      basis: null,
      byBasis: groupList.map((group) => ({
        basis: group.basis,
        numerator: group.numerator.toString(),
        denominator: group.denominator.toString(),
        rate: ratioPercent(group.numerator, group.denominator),
        codes: group.codes.sort(),
        text: `${grouped(group.numerator)} of ${grouped(group.denominator)} invoice lines`,
      })),
      text: 'Companies report on different invoice bases',
      reason: 'Selected companies report invoice lines on different bases (Local and Document); no combined rate is calculated. Each company row names its own basis.',
      partial: true,
      notPublished,
      invalid: counts.invalid,
    };
  }
  const only = groupList[0];
  const rate = ratioPercent(only.numerator, only.denominator);
  return {
    state: 'ready',
    numerator: only.numerator.toString(),
    denominator: only.denominator.toString(),
    rate,
    basis: only.basis,
    text: `${grouped(only.numerator)} of ${grouped(only.denominator)} invoice lines`,
    partial: notPublished.length > 0 || data.readiness === 'partial' || counts.invalid,
    notPublished,
    invalid: counts.invalid,
  };
}

// Per-company rows for one measure on the preferred basis and currency. LOCAL
// is preferred (the company's own currency); DOCUMENT is used only when no
// LOCAL row was returned for that company, and the basis is named in the UI.
export function rowsForCompany(summaryData, code, currency = null, preferredBasis = null) {
  const totals = Array.isArray(summaryData?.totals) ? summaryData.totals : [];
  const bases = preferredBasis ? [preferredBasis] : ['LOCAL', 'DOCUMENT'];
  for (const basis of bases) {
    const rows = totals.filter((row) => row?.company_code === code
      && row?.basis === basis
      && (!currency || row?.currency === currency));
    if (rows.length > 0) return { basis, rows };
  }
  return { basis: null, rows: [] };
}

export function figureOfRows(rows, exact = false, options = {}) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const origins = new Set(rows.map((row) => row.origin).filter(Boolean));
  const preferences = compareNumberPreferences(options.preferences);
  const display = options.display ?? (exact ? 'exact' : preferences.display);
  return rows.map((row) => {
    const result = formatNumber(row.total, {
      ...preferences,
      role: 'amount',
      iso: row.currency || undefined,
      display,
      currencyDisplay: 'iso-before',
      basis: row.basis,
      company: row.company_code,
    });
    const amount = result.ok ? result.text : null;
    const origin = origins.size > 1 && row.origin ? ` (${originLabel(row.origin)})` : '';
    return {
      key: `${row.company_code}|${row.basis}|${row.currency}|${row.origin ?? ''}`,
      currency: row.currency,
      exactAmount: typeof row.total === 'string' ? row.total : null,
      amount,
      fullText: result.ok ? result.fullText : null,
      accessibleText: result.ok ? result.accessibleText : null,
      text: amount ? `${amount}${origin}` : '—',
      lines: row.lines ?? null,
      origin: row.origin ?? null,
    };
  });
}

export function eurRefusalReason(error) {
  if (!error) return null;
  if (error.code === 'EurHeldBack') return EUR_HELD_BACK;
  if (error.code === 'EurNotAvailable') return EUR_NOT_AVAILABLE;
  if (error.code === 'EurNothingPublished') return 'Nothing is published for this selection, so there is no EUR view.';
  return null;
}

// The EUR rate types of the server's answers, in a stable order. More than one means the reads are being
// refreshed: the page never shows figures from two rate types together.
export function eurRateTypes(states = {}) {
  const types = new Set();
  for (const key of ['invoiced', 'paid', 'committed', 'open']) {
    const type = states?.[key]?.data?.eur?.rate_type;
    if (typeof type === 'string' && type) types.add(type);
  }
  return [...types].sort();
}

export function eurRatesMixed(states = {}) {
  return eurRateTypes(states).length > 1;
}

// What one measure may show in group currency EUR. Never another currency under a EUR label and never a made-up
// figure: the server's `eur` answer carries the state and the total over the chosen companies.
export function eurMeasureView(state) {
  if (!state || state.loading) return { kind: 'loading' };
  if (state.error) {
    const refused = eurRefusalReason(state.error);
    if (refused) return { kind: 'refused', reason: refused, code: state.error.code };
    if (isUnpublishedError(state.error)) return { kind: 'unpublished' };
    if (isVersionError(state.error)) return { kind: 'stale' };
    return { kind: 'error' };
  }
  const data = state.data;
  if (!data) return { kind: 'error' };
  const eur = data.eur;
  if (!eur || typeof eur !== 'object') return { kind: 'error', reason: 'The service returned no EUR figures.' };
  const hasAmount = eur.total !== null && eur.total !== undefined && eur.state !== 'none';
  if ((!Array.isArray(eur.companies) || eur.companies.length === 0) && !hasAmount) {
    return { kind: 'no-amounts', eur, message: 'No amounts in this report' };
  }
  return { kind: 'eur', eur };
}

// EUR rows of one company, from the server's `totals` in group currency. No browser conversion or addition.
export function eurRowsForCompany(summaryData, code, origin = null) {
  const totals = Array.isArray(summaryData?.totals) ? summaryData.totals : [];
  return totals.filter((row) => row?.company_code === code && row?.basis === 'EUR' && row?.currency === 'EUR'
    && (!origin || row?.origin === origin));
}

// The same as figureOfRows, keeping the server's EUR state of each row. Missing lines are never zero or one.
export function eurFigureOfRows(rows, exact = false, options = {}) {
  const figures = figureOfRows(rows, exact, options);
  if (!Array.isArray(figures)) return figures;
  return figures.map((figure, at) => ({
    ...figure,
    state: rows[at]?.state ?? 'ready',
    linesWithoutRate: Number(rows[at]?.lines_without_rate) || 0,
  }));
}

// One company's line of the Compare table in group currency EUR. Amounts are only formatted from server rows.
export function eurCompanyRow({ company, states, poState, exact = false, format = {} }) {
  const invoicedData = states?.invoiced?.data ?? null;
  const invoicePo = eurRowsForCompany(invoicedData, company.code, 'PO');
  const invoiceNonPo = eurRowsForCompany(invoicedData, company.code, 'NON_PO');
  const paid = eurRowsForCompany(states?.paid?.data, company.code);
  const committed = eurRowsForCompany(states?.committed?.data, company.code);
  const open = eurRowsForCompany(states?.open?.data, company.code);
  const poRows = Array.isArray(poState?.data?.rows) ? poState.data.rows : [];
  const poRow = poRows.find((row) => row?.company_code === company.code);
  const counts = invoicedData ? invoiceCounts(invoicedData) : { byCompany: new Map() };
  const countEntry = counts.byCompany.get(company.code) ?? null;
  const nonPo = countEntry ? countEntry.nonPo : null;
  const totalLines = countEntry ? countEntry.total : null;
  const options = { ...format, exact };
  return {
    code: company.code,
    name: company.name,
    nameWithheld: company.nameWithheld,
    currency: company.currency,
    invoicedBasis: invoicePo.length || invoiceNonPo.length ? 'EUR' : null,
    invoicedPo: eurFigureOfRows(invoicePo, exact, options),
    invoicedNonPo: eurFigureOfRows(invoiceNonPo, exact, options),
    invoicedPoValue: invoicePo[0]?.total ?? null,
    invoicedNonPoValue: invoiceNonPo[0]?.total ?? null,
    paid: eurFigureOfRows(paid, exact, options),
    paidValue: paid[0]?.total ?? null,
    paidBasis: paid.length ? 'EUR' : null,
    committed: eurFigureOfRows(committed, exact, options),
    committedValue: committed[0]?.total ?? null,
    committedBasis: committed.length ? 'EUR' : null,
    open: eurFigureOfRows(open, exact, options),
    openValue: open[0]?.total ?? null,
    openBasis: open.length ? 'EUR' : null,
    poCount: poRow ? countOf(poRow.po_headers) : null,
    poLines: poRow ? countOf(poRow.po_lines) : null,
    nonPoRate: nonPo !== null && totalLines !== null ? ratioPercent(nonPo, totalLines) : null,
    nonPoLines: nonPo === null ? null : nonPo.toString(),
    totalLines: totalLines === null ? null : totalLines.toString(),
  };
}

export function eurCompanyRows({ companies, states, poState, exact = false, format = {} }) {
  return (Array.isArray(companies) ? companies : []).map((company) => eurCompanyRow({
    company, states, poState, exact, format,
  }));
}

// Coverage for one measure over a group of companies (usually one currency).
// AUD-18: `not_published` also lists companies the load read and found no invoices
// for. The server names those, and they are said so instead of "not published".
export function splitNotPublished(data, codes) {
  const listed = codes ?? canonicalCodes(data?.not_published);
  const quiet = quietCodes(data, listed);
  return {
    missing: listed.filter((code) => !quiet.includes(code)),
    quiet,
    quietText: noInvoicesText([data?.covered_from, data?.covered_to]),
  };
}

export function coverageGapText({ missing, quiet, quietText } = {}) {
  return [
    missing?.length ? `Not published: ${missing.join(', ')}` : null,
    quiet?.length ? `${quietText}: ${quiet.join(', ')}` : null,
  ].filter(Boolean).join(' · ');
}

// `not_published` from the service is the only source of missing companies; a
// published company with no rows is no activity, not missing.
export function measureCoverage(state, groupCodes) {
  const codes = Array.isArray(groupCodes) ? groupCodes : [];
  const total = codes.length;
  if (!total) return { status: 'none', total: 0, reported: 0, missing: [], partial: false, label: 'No companies selected' };
  if (!state || state.loading) {
    return { status: 'loading', total, reported: null, missing: [], partial: false, label: 'Checking publication…' };
  }
  if (state.error) {
    const refused = eurRefusalReason(state.error);
    if (refused) {
      return { status: 'eur-refused', total, reported: null, missing: [], partial: false, label: refused };
    }
    if (isUnpublishedError(state.error)) {
      // A refusal carries the list too, without any dates.
      const quiet = quietCodes(state.error, codes);
      const missing = codes.filter((code) => !quiet.includes(code));
      if (!missing.length) {
        return {
          status: 'empty', total, reported: 0, missing, quiet, quietText: noInvoicesText(), partial: false,
          label: noInvoicesText(),
        };
      }
      return {
        status: 'unpublished', total, reported: 0, missing, quiet, quietText: noInvoicesText(), partial: true,
        label: `0 of ${total} reporting · Not published`,
      };
    }
    if (isVersionError(state.error)) {
      return {
        status: 'stale', total, reported: null, missing: [], partial: false,
        label: 'Version changed · refresh required',
      };
    }
    return { status: 'error', total, reported: null, missing: [], partial: false, label: 'Could not be loaded' };
  }
  const data = state.data;
  if (!data) {
    return { status: 'unknown', total, reported: null, missing: [], partial: false, label: 'Status unavailable' };
  }
  if (data.readiness === 'wrong-period') {
    return {
      status: 'outside', total, reported: 0, missing: [], partial: false,
      label: `Outside published period · 0 of ${total} reporting`,
      version: data.version ?? null,
      coveredFrom: data.covered_from ?? null, coveredTo: data.covered_to ?? null,
    };
  }
  if (data.version === null || data.version === undefined) {
    return {
      status: 'unknown', total, reported: null, missing: [], partial: false,
      refreshRequired: true,
      label: 'Version unavailable · refresh required',
      version: null,
      coveredFrom: data.covered_from ?? null, coveredTo: data.covered_to ?? null,
    };
  }
  const notPublished = canonicalCodes(data.not_published);
  const listed = codes.filter((code) => notPublished.includes(code)).sort();
  const reported = total - listed.length;
  const noActivity = data.readiness === 'no-data' || !(Array.isArray(data.totals) && data.totals.length > 0);
  const partial = listed.length > 0 || data.readiness === 'partial';
  const { missing, quiet, quietText } = splitNotPublished(data, listed);
  return {
    status: reported > 0 ? 'ready' : missing.length ? 'unpublished' : 'empty',
    total,
    reported,
    missing,
    quiet,
    quietText,
    partial,
    noActivity,
    readiness: data.readiness ?? null,
    version: data.version ?? null,
    coveredFrom: data.covered_from ?? null,
    coveredTo: data.covered_to ?? null,
    label: `${reported} of ${total} reporting${partial ? ' · Partial coverage' : ''}`,
  };
}

// PO counts have their own service coverage dates per company and a row
// version. Missing rows mean no eligible PO count was returned for that
// company (not an invented zero); a missing version is never treated as
// published and asks for a refresh, matching the other measures.
export function poCountsCoverage(state, groupCodes) {
  const codes = Array.isArray(groupCodes) ? groupCodes : [];
  const total = codes.length;
  const base = { key: 'po', measure: 'PO counts', dateBasis: 'service coverage dates (dashboard period not applied)' };
  if (!total) return { ...base, status: 'none', total: 0, reported: 0, missing: [], partial: false, label: 'No companies selected' };
  if (!state || state.loading) {
    return { ...base, status: 'loading', total, reported: null, missing: [], partial: false, label: 'Checking publication…' };
  }
  if (state.error) {
    if (isUnpublishedError(state.error)) {
      return { ...base, status: 'unpublished', total, reported: 0, missing: [...codes], partial: true, label: `0 of ${total} published · Not published` };
    }
    if (isVersionError(state.error)) {
      return { ...base, status: 'stale', total, reported: null, missing: [], partial: false, label: 'Version changed · refresh required' };
    }
    return { ...base, status: 'error', total, reported: null, missing: [], partial: false, label: 'Could not be loaded' };
  }
  const data = state.data;
  if (!data) return { ...base, status: 'unknown', total, reported: null, missing: [], partial: false, label: 'Status unavailable' };
  if (data.version === null || data.version === undefined) {
    return {
      ...base, status: 'unknown', total, reported: null, missing: [], partial: false,
      refreshRequired: true, label: 'Version unavailable · refresh required',
      detail: 'PO counts did not return a publication version; refresh before relying on counts or coverage dates.',
    };
  }
  const rows = Array.isArray(data.rows) ? data.rows : [];
  const byCode = new Map(rows.filter((row) => typeof row?.company_code === 'string').map((row) => [row.company_code, row]));
  const covered = codes.filter((code) => byCode.has(code));
  const missing = codes.filter((code) => !byCode.has(code)).sort();
  const ranges = [...new Set(covered.map((code) => {
    const row = byCode.get(code);
    return row.date_from && row.date_to ? `${row.date_from} to ${row.date_to}` : null;
  }).filter(Boolean))].sort();
  const zero = covered.filter((code) => countOf(byCode.get(code).po_headers) === 0n).sort();
  const partial = covered.length < total;
  const status = covered.length === 0 ? 'empty' : partial ? 'partial' : 'ready';
  const label = covered.length === 0
    ? `No PO counts returned · 0 of ${total}`
    : `${covered.length} of ${total} with published PO counts${partial ? ' · Partial coverage' : ''}`;
  const detail = [
    ranges.length ? datedText(`Service coverage ${ranges.join(' · ')}`) : 'Service coverage dates unavailable',
    `Version ${data.version}`,
    zero.length ? `Published zero PO counts: ${zero.join(', ')}` : null,
    missing.length ? `No PO counts returned for: ${missing.join(', ')}` : null,
  ].filter(Boolean).join(' · ');
  return {
    ...base,
    status,
    total,
    reported: covered.length,
    missing,
    partial,
    noActivity: covered.length === 0,
    zero,
    ranges,
    version: data.version,
    coverageText: ranges.join(' · ') || null,
    label,
    detail,
  };
}

function summaryChipPresentation(key, measure, coverage, state, dateBasis) {
  const versionText = state?.data?.version !== null && state?.data?.version !== undefined
    ? `Version ${state.data.version}` : null;
  const covered = state?.data?.covered_from && state?.data?.covered_to
    ? `Coverage ${datedText(state.data.covered_from)} to ${datedText(state.data.covered_to)}` : null;
  let statusKey = coverage.status === 'ready' && coverage.noActivity ? 'empty'
    : coverage.status === 'ready' && coverage.partial ? 'partial'
      : coverage.status;
  let label;
  let tone = '';
  if (coverage.status === 'loading') label = 'Checking…';
  else if (coverage.status === 'eur-refused') { label = coverage.label; tone = 'warn'; }
  else if (coverage.status === 'unpublished') { label = 'Not published'; tone = 'warn'; }
  else if (coverage.status === 'stale') { label = 'Version changed · refresh required'; tone = 'warn'; }
  else if (coverage.status === 'error') { label = 'Unavailable'; tone = 'warn'; }
  else if (coverage.status === 'outside') { label = 'Outside published period'; tone = 'warn'; }
  else if (coverage.status === 'unknown') { label = coverage.refreshRequired ? 'Version unavailable · refresh required' : 'Unknown'; tone = coverage.refreshRequired ? 'warn' : ''; }
  else if (coverage.status === 'ready' && coverage.noActivity) { label = `No reported activity · ${coverage.reported} of ${coverage.total} reporting`; tone = ''; }
  else if (coverage.status === 'ready' && coverage.partial) { label = `Partial · ${coverage.reported} of ${coverage.total} reporting`; tone = 'warn'; }
  else if (coverage.status === 'ready') { label = `Published · ${coverage.reported} of ${coverage.total} reporting`; tone = 'good'; }
  else label = coverage.label ?? 'Unknown';
  const detail = [
    dateBasis,
    versionText,
    covered,
    coverageGapText(coverage) || null,
  ].filter(Boolean).join(' · ');
  return {
    key,
    measure,
    status: statusKey,
    statusLabel: label,
    tone,
    total: coverage.total,
    reported: coverage.reported,
    partial: Boolean(coverage.partial),
    missing: coverage.missing ?? [],
    version: state?.data?.version ?? null,
    coverageText: covered ?? null,
    dateBasis,
    refreshRequired: Boolean(coverage.refreshRequired),
    detail,
  };
}

// Per-measure coverage chips for Compare. There is deliberately no single
// 'Complete' summary: each measure can be published, partial, empty, zero,
// stale, unpublished or unavailable on its own version and date basis.
export function compareCoverageChips({ companies, states = {}, poState = null }) {
  const codes = (Array.isArray(companies) ? companies : []).map((company) => company.code).filter(Boolean);
  const defs = [
    ['invoiced', 'Invoiced', states.invoiced, 'Posting dates'],
    ['paid', 'Paid', states.paid, 'Event month'],
    ['committed', 'Committed', states.committed, 'PO document date'],
    ['open', 'Open commitment', states.open, 'No date range applies'],
  ];
  const chips = defs.map(([key, measure, state, dateBasis]) => summaryChipPresentation(
    key, measure, measureCoverage(state, codes), state, dateBasis,
  ));
  const po = poCountsCoverage(poState, codes);
  const poChip = {
    key: 'po',
    measure: 'PO counts',
    status: po.status === 'ready' && po.noActivity ? 'empty' : po.status,
    statusLabel: po.status === 'partial'
      ? `Partial · ${po.reported} of ${po.total} with published PO counts`
      : po.status === 'ready'
        ? `${po.reported} of ${po.total} with published PO counts`
        : po.status === 'empty' ? `No PO counts returned · 0 of ${po.total}`
          : po.label,
    tone: po.status === 'ready' ? 'good' : po.status === 'empty' || po.status === 'loading' ? '' : po.status === 'none' ? '' : 'warn',
    total: po.total,
    reported: po.reported,
    partial: Boolean(po.partial),
    missing: po.missing ?? [],
    version: po.version ?? null,
    coverageText: po.coverageText ?? null,
    dateBasis: po.dateBasis,
    refreshRequired: Boolean(po.refreshRequired),
    detail: po.detail ?? [
      po.dateBasis,
      po.version !== null && po.version !== undefined ? `Version ${po.version}` : null,
    ].filter(Boolean).join(' · '),
  };
  chips.push(poChip);
  return {
    chips,
    refreshRequired: chips.some((chip) => chip.refreshRequired),
    partial: chips.some((chip) => chip.partial || ['partial', 'stale', 'unpublished', 'error', 'unknown'].includes(chip.status)),
  };
}

// --- company performance and indicators ------------------------------------

export const PUBLICATION_SOURCE_LABELS = Object.freeze({
  invoiced: 'Invoiced',
  paid: 'Paid',
  committed: 'Committed',
  open: 'Open Commitment',
  fiscal: 'Fiscal periods',
  poCompanies: 'PO counts',
  poVendors: 'Supplier PO counts',
});

export function publicationSourceLabel(key) {
  return PUBLICATION_SOURCE_LABELS[key] ?? String(key);
}

// Publication gaps are derived only from settled service truth. A service
// still checking is never treated as clear; a failed, stale, unpublished or
// version-less service is never treated as clear either. `partialSources`
// keeps its existing meaning (a 424 source or a partial-readiness summary)
// while the new arrays let the screen say explicitly that checks are still
// running or unavailable. Only an all-settled, fully published, gap-free set
// returns allClear true.
// `chosen` is the list of chosen company codes: with it, a refusal that names every one of them as having no
// invoices is no gap (AUD-18). A refusal alone does not say which companies were asked for.
export function publicationGaps(states = {}, chosen = []) {
  const sourceStates = states && typeof states === 'object' && !Array.isArray(states) ? states : {};
  const keys = Object.keys(sourceStates).filter((key) => Object.hasOwn(PUBLICATION_SOURCE_LABELS, key));
  const missing = new Set();
  const partialSources = [];
  const unavailableSources = [];
  const checkingSources = [];
  const failedSources = [];
  const staleSources = [];
  const unpublishedSources = [];
  const unknownSources = [];
  const checks = [];
  for (const key of keys) {
    const state = sourceStates[key];
    let status = 'unknown';
    let codes = [];
    let detail = '';
    let partialReadiness = false;
    if (!state) {
      status = 'unknown';
      detail = 'No check state was returned.';
    } else if (state.loading) {
      status = 'checking';
      detail = 'Still checking.';
    } else if (state.error) {
      if (isUnpublishedError(state.error) && chosen.length
        && quietCodes(state.error, chosen).length === chosen.length) {
        status = 'empty';
        detail = `${noInvoicesText()} for this selection.`;
      } else if (isUnpublishedError(state.error)) {
        status = 'unpublished';
        detail = 'Not published for this selection.';
      } else if (isVersionError(state.error)) {
        status = 'stale';
        detail = 'Version changed; refresh required.';
      } else {
        status = 'failed';
        detail = 'Could not be loaded.';
      }
    } else if (!state.data) {
      status = 'unknown';
      detail = 'No data was returned.';
    } else {
      const data = state.data;
      const summaryLike = Array.isArray(data.not_published) || Array.isArray(data.totals) || typeof data.readiness === 'string';
      if (summaryLike) {
        // AUD-18: a company read with no invoices is no publication gap.
        const split = splitNotPublished(data);
        codes = split.missing;
        for (const code of codes) missing.add(code);
        partialReadiness = data.readiness === 'partial';
        if (partialReadiness || codes.length > 0) {
          status = 'partial';
          detail = codes.length > 0 ? `Not published for: ${codes.join(', ')}.` : 'Partial coverage.';
        } else if (data.readiness === 'no-data' || data.readiness === 'wrong-period') {
          status = 'empty';
          detail = data.readiness === 'wrong-period' ? 'Outside the published period.' : 'Published empty result.';
        } else if (data.readiness === 'ready') {
          status = 'published';
          detail = 'Published.';
        } else if (data.version === null || data.version === undefined) {
          status = 'unknown';
          detail = 'No row version returned; publication status unknown.';
        } else {
          status = 'published';
          detail = 'Published.';
        }
        if (split.quiet.length) detail = `${detail} ${split.quietText}: ${split.quiet.join(', ')}.`;
      } else if (Array.isArray(data.rows)) {
        if (data.version === null || data.version === undefined) {
          status = 'unknown';
          detail = data.rows.length > 0
            ? 'No row version returned; publication status unknown.'
            : 'Empty result with no row version; publication status unknown.';
        } else {
          status = data.rows.length > 0 ? 'published' : 'empty';
          detail = data.rows.length > 0 ? 'Published.' : 'Published empty result.';
        }
      } else {
        status = 'unknown';
        detail = 'Unrecognised response; publication status unknown.';
      }
    }
    if (status === 'checking') checkingSources.push(key);
    if (status === 'unpublished') {
      unpublishedSources.push(key);
      partialSources.push(key);
    }
    if (status === 'partial' && partialReadiness && !partialSources.includes(key)) partialSources.push(key);
    if (status === 'failed') failedSources.push(key);
    if (status === 'stale') staleSources.push(key);
    if (status === 'unknown') unknownSources.push(key);
    if (['unpublished', 'failed', 'stale', 'unknown'].includes(status)) unavailableSources.push(key);
    checks.push({ key, label: publicationSourceLabel(key), status, codes, detail });
  }
  const companies = [...missing].sort();
  const checking = checkingSources.length > 0;
  const unavailable = [...new Set(unavailableSources)].sort();
  const partial = [...new Set(partialSources)];
  const allClear = checking === false
    && companies.length === 0
    && partial.length === 0
    && unavailable.length === 0;
  let status = 'clear';
  if (checking) status = 'checking';
  else if (companies.length > 0 || partial.length > 0) status = 'gaps';
  else if (unavailable.length > 0) status = 'unavailable';
  return {
    companies,
    count: companies.length,
    partialSources: partial,
    unavailableSources: unavailable,
    checkingSources,
    failedSources,
    staleSources,
    unpublishedSources,
    unknownSources,
    checks,
    checking,
    settled: !checking,
    unavailableCount: unavailable.length,
    allClear,
    status,
  };
}

// Server-side order for the bounded supplier PO-count read. The service ranks the whole
// published population by PO count before LIMIT, with stable company/vendor/currency ties,
// so the first returned row is the true top supplier group for the scope, never the top of
// an alphabetical sample (05 F: IE01 873 vs 2,115).
export const SUPPLIER_RANK_ORDER = 'po_count desc,company_code,vendor_code,currency';
const SUPPLIER_RANK_TYPES = { po_count: 'integer', company_code: 'text', vendor_code: 'text', currency: 'text' };
const SUPPLIER_RANK_TIES = ['company_code', 'vendor_code', 'currency'];

export function supplierRankUrl(servicePath, companies, page = 200) {
  if (typeof servicePath !== 'string' || !/\/$/.test(servicePath)) {
    throw new TypeError('Expected a service path ending in /');
  }
  if (typeof companies !== 'string' || companies === '') {
    throw new TypeError('A company scope is required for supplier PO counts');
  }
  return `${servicePath}Vendors?companies=${encodeURIComponent(companies)}`
    + `&$orderby=${encodeURIComponent(SUPPLIER_RANK_ORDER)}&$top=${page}&$skip=0`;
}

// Top supplier by PO count from po-counts/Vendors, role-safe: the service
// withholds vendor_name for roles that may not see names. A single returned
// vendor/company/currency row is shown, never joined across companies. The
// caller reads the server-ranked top rows so the winner is over the full
// published population; ties use the same numeric-aware order as the report.
//
// A share is only a PO header count share of the same company and the same
// publication version; it is not a spend share. When the two published reads
// disagree on version, omit a version, or would produce a share above 100%,
// the count is returned count-only with a reason and never a percent.
export function topSupplier({ vendorState, poCompaniesState, selectedCodesList }) {
  if (!vendorState || vendorState.loading || !poCompaniesState || poCompaniesState.loading) {
    return { state: 'loading', reason: 'Checking supplier PO counts…' };
  }
  if (vendorState.error) {
    if (isUnpublishedError(vendorState.error)) {
      return { state: 'unavailable', reason: 'Supplier PO counts not published for this selection.' };
    }
    if (isVersionError(vendorState.error)) {
      return { state: 'unavailable', reason: 'Supplier PO counts version changed; refresh to continue.' };
    }
    return { state: 'unavailable', reason: 'Supplier PO counts could not be loaded.' };
  }
  if (poCompaniesState.error) {
    if (isUnpublishedError(poCompaniesState.error)) {
      return { state: 'unavailable', reason: 'Company PO counts not published for this selection.' };
    }
    if (isVersionError(poCompaniesState.error)) {
      return { state: 'unavailable', reason: 'Company PO counts version changed; refresh to continue.' };
    }
    return { state: 'unavailable', reason: 'Company PO counts could not be loaded; no supplier share is calculated.' };
  }
  const vendorData = vendorState.data;
  const companiesData = poCompaniesState.data;
  if (!vendorData || !companiesData) {
    return { state: 'unavailable', reason: 'Supplier PO counts or company PO counts are unavailable.' };
  }
  const vendors = Array.isArray(vendorData.rows) ? vendorData.rows : [];
  if (vendors.length === 0) return { state: 'no-activity', reason: 'No supplier PO counts in the published selection.' };
  const wanted = selectedCodesList && selectedCodesList.length ? new Set(canonicalCodes(selectedCodesList)) : null;
  const candidates = sortRecords(
    vendors.filter((row) => row && typeof row.company_code === 'string'
      && (!wanted || wanted.has(row.company_code))
      && countOf(row.po_count) !== null && countOf(row.po_count) > 0n),
    { field: 'po_count', direction: 'desc' }, SUPPLIER_RANK_TYPES, SUPPLIER_RANK_TIES,
  );
  if (candidates.length === 0) return { state: 'no-activity', reason: 'No supplier PO counts in the published selection.' };
  const top = candidates[0];
  const poCount = countOf(top.po_count);
  const vendorVersion = vendorData.version ?? null;
  const companyVersion = companiesData.version ?? null;
  const versionComplete = vendorVersion !== null && vendorVersion !== undefined
    && companyVersion !== null && companyVersion !== undefined;
  const versionMatches = versionComplete && vendorVersion === companyVersion;
  const companies = Array.isArray(companiesData.rows) ? companiesData.rows : [];
  const companyRow = companies.find((row) => row?.company_code === top.company_code);
  const headers = companyRow && versionMatches ? countOf(companyRow.po_headers) : null;
  const named = typeof top.vendor_name === 'string' && top.vendor_name.trim() ? top.vendor_name : null;
  const base = {
    vendorName: named,
    roleSafeLabel: named ?? 'Supplier name withheld for your role',
    vendorCode: top.vendor_code ?? null,
    companyCode: top.company_code,
    currency: top.currency ?? null,
    poCount: poCount.toString(),
    companyHeaders: headers === null ? null : headers.toString(),
    partial: vendors.length >= 200,
    coverage: companyRow ? { from: companyRow.date_from ?? null, to: companyRow.date_to ?? null } : null,
    version: versionMatches ? vendorVersion : null,
    vendorVersion,
    companyVersion,
  };
  if (!versionComplete) {
    return {
      ...base,
      state: 'count-only',
      rate: null,
      text: `${grouped(poCount)} POs · PO header total unavailable (publication version missing)`,
      reason: 'The supplier PO counts or company PO counts response did not include a publication version, so no PO count share is calculated. PO count only.',
    };
  }
  if (!versionMatches) {
    return {
      ...base,
      state: 'count-only',
      rate: null,
      text: `${grouped(poCount)} POs · PO header total withheld (versions differ)`,
      reason: `Supplier PO counts (version ${vendorVersion}) and company PO counts (version ${companyVersion}) come from different publications, so no PO count share is calculated. PO count only.`,
    };
  }
  if (!companyRow || headers === null) {
    return {
      ...base,
      state: 'count-only',
      rate: null,
      text: `${grouped(poCount)} POs · company PO total unavailable`,
      reason: `Company PO headers are not published for ${top.company_code} in this version, so no PO count share is calculated. PO count only.`,
    };
  }
  if (headers === 0n) {
    return {
      ...base,
      state: 'count-only',
      rate: null,
      text: `${grouped(poCount)} POs · company PO headers report zero`,
      reason: 'The supplier PO count cannot be divided by zero company PO headers; no share is shown.',
    };
  }
  if (poCount > headers) {
    return {
      ...base,
      state: 'count-only',
      rate: null,
      text: `${grouped(poCount)} POs · exceeds ${grouped(headers)} company PO headers`,
      reason: 'The supplier PO count exceeds the published company PO headers, so the populations are not compatible and no share is shown.',
    };
  }
  const rate = ratioPercent(poCount, headers);
  return {
    ...base,
    state: 'ready',
    rate,
    text: `${grouped(poCount)} of ${grouped(headers)} POs for ${top.company_code}`,
    shareNote: 'PO count share of the company’s eligible PO headers, not spend or spend share.',
  };
}

export function performanceRows({ companies, invoicedState, poCompaniesState }) {
  const list = Array.isArray(companies) ? companies : [];
  const invoicedData = invoicedState?.data ?? null;
  const counts = invoicedData
    ? invoiceCounts(invoicedData)
    : { basis: null, byCompany: new Map(), byBasis: new Map(), mixed: false, invalid: false, hasRows: false };
  const invoiceMissing = new Set(canonicalCodes(invoicedData?.not_published));
  const invoiceUnavailable = Boolean(invoicedState?.error)
    && !isUnpublishedError(invoicedState.error);
  // AUD-18: read by the load with no invoices is not a missing publication.
  const quietSet = new Set(quietCodes(invoicedData ?? invoicedState?.error, list.map((company) => company.code)));
  const quietWords = noInvoicesText([invoicedData?.covered_from, invoicedData?.covered_to]);
  const invoiceNotPublished = Boolean(invoicedState?.error && isUnpublishedError(invoicedState.error));
  const poRows = Array.isArray(poCompaniesState?.data?.rows) ? poCompaniesState.data.rows : [];
  const poByCode = new Map(poRows.filter((row) => row?.company_code).map((row) => [row.company_code, row]));
  const poError = Boolean(poCompaniesState?.error);
  const poLoading = Boolean(poCompaniesState?.loading);
  const invoiceLoading = Boolean(invoicedState?.loading);
  const invoiceVersionMissing = Boolean(invoicedData
    && (invoicedData.version === null || invoicedData.version === undefined));
  const poVersionMissing = Boolean(poCompaniesState?.data
    && (poCompaniesState.data.version === null || poCompaniesState.data.version === undefined));

  const rows = list.map((company) => {
    const code = company.code;
    const invoiceRow = counts.byCompany.get(code);
    const invoiceBasis = invoiceRow?.basis ?? null;
    const totalLines = invoiceRow?.total ?? null;
    const nonPoLines = invoiceRow?.nonPo ?? null;
    const rate = totalLines !== null && nonPoLines !== null ? ratioPercent(nonPoLines, totalLines) : null;
    const poRow = poByCode.get(code);
    const poCount = poRow ? countOf(poRow.po_headers) : null;
    const poLines = poRow ? countOf(poRow.po_lines) : null;
    const quiet = quietSet.has(code);
    const invoicesMissing = !quiet && (invoiceNotPublished || invoiceMissing.has(code)
      || (Boolean(invoicedData) && invoicedData.readiness === 'wrong-period'));
    const basisText = invoiceBasis ? ` on the ${basisLabel(invoiceBasis)} invoice basis` : '';
    let status = 'PO + Invoiced';
    let statusDetail = `PO counts and the Invoiced summary are published${basisText}. This column checks PO counts and Invoiced only; Paid, Committed and Open commitment have separate coverage.`;
    if (invoiceLoading || poLoading) {
      status = 'Checking';
      statusDetail = 'Checking the published PO counts and Invoiced summary.';
    } else if (poError && invoiceUnavailable) {
      status = 'Missing';
      statusDetail = 'Neither PO counts nor Invoiced summary could be read for this company.';
    } else if (poError || !poRow) {
      status = invoicesMissing ? 'Missing' : 'Partial';
      if (invoicesMissing) statusDetail = 'No PO counts or Invoiced summary for this company.';
      else if (quiet) statusDetail = `PO counts are not published for this company. ${quietWords} for this company.`;
      else statusDetail = 'PO counts are not published for this company; the Invoiced summary is available.';
    } else if (invoicesMissing) {
      status = 'Partial';
      statusDetail = 'Invoices are not published for this company; PO counts are available.';
    } else if (quiet) {
      status = 'No invoices';
      statusDetail = `${quietWords} for this company; PO counts are available.`;
    } else if (!invoicedData) {
      status = 'Partial';
      statusDetail = 'Invoiced summary is unavailable; PO counts are available.';
    } else if (invoiceVersionMissing || poVersionMissing) {
      status = 'Refresh required';
      statusDetail = 'A source did not return a publication version; refresh before relying on these figures.';
    } else if (poCount === 0n && totalLines !== null && totalLines === 0n) {
      status = 'Published zero';
      statusDetail = `Both sources are published${basisText} and report zero activity for this company.`;
    } else if (totalLines === null) {
      statusDetail = `PO counts and the Invoiced summary are published${basisText}, but the Invoiced summary returned no posting lines for this company; the rate is unavailable, not zero. Paid, Committed and Open commitment have separate coverage.`;
    }
    return {
      code,
      name: company.name,
      nameWithheld: company.nameWithheld,
      currency: company.currency,
      overdue: null,
      overdueReason: 'Overdue order status is not published by the current services.',
      nonPoLines: nonPoLines === null ? null : nonPoLines.toString(),
      totalLines: totalLines === null ? null : totalLines.toString(),
      invoiceRate: rate,
      invoiceBasis,
      marginPp: null,
      marginReason: 'Project forecast data is not published or certified.',
      poCount: poCount === null ? null : poCount.toString(),
      poLines: poLines === null ? null : poLines.toString(),
      status,
      statusDetail,
      invoiceMissing: invoicesMissing,
      poMissing: !poRow || poError,
    };
  });
  // Overdue count is not published; never rank on an unavailable field. The
  // stable company-code order is used and the UI says so.
  rows.sort((left, right) => compareDescThenCode(left.overdue, right.overdue, left.code, right.code));
  return {
    rows,
    basis: counts.basis,
    mixedBasis: counts.mixed,
    invoicePartial: [...invoiceMissing].some((code) => !quietSet.has(code)) || counts.invalid,
  };
}

// --- order volume ----------------------------------------------------------

export const ORDER_VOLUME_METRICS = Object.freeze([
  { key: 'po', label: 'PO count' },
  { key: 'lines', label: 'PO lines' },
  { key: 'overdue', label: 'Overdue', unavailable: true },
  { key: 'rate', label: 'Overdue %', unavailable: true },
]);

export function orderVolumeModel({ companies, poState }) {
  const list = Array.isArray(companies) ? companies : [];
  if (!poState || poState.loading) return { status: 'loading', rows: [] };
  if (poState.error) {
    if (isUnpublishedError(poState.error)) return { status: 'unpublished', rows: [], reason: 'PO counts are not published for this selection.' };
    if (isVersionError(poState.error)) return { status: 'stale', rows: [], reason: 'PO counts version changed; refresh to continue.' };
    return { status: 'error', rows: [], reason: 'PO counts could not be loaded.' };
  }
  if (!poState.data) return { status: 'unknown', rows: [], reason: 'PO counts status unavailable; refresh to check again.' };
  if (poState.data.version === null || poState.data.version === undefined) {
    return {
      status: 'stale',
      rows: [],
      refreshRequired: true,
      reason: 'PO counts did not return a publication version; refresh before relying on counts or coverage dates.',
    };
  }
  const poRows = Array.isArray(poState.data.rows) ? poState.data.rows : [];
  const byCode = new Map(poRows.filter((row) => row?.company_code).map((row) => [row.company_code, row]));
  const ranges = new Set();
  const rows = list.map((company) => {
    const row = byCode.get(company.code);
    if (row?.date_from && row?.date_to) ranges.add(`${row.date_from} to ${row.date_to}`);
    return {
      code: company.code,
      name: company.name,
      nameWithheld: company.nameWithheld,
      currency: company.currency,
      poCount: row ? countOf(row.po_headers) : null,
      poLines: row ? countOf(row.po_lines) : null,
      dateFrom: row?.date_from ?? null,
      dateTo: row?.date_to ?? null,
      published: Boolean(row),
      overdue: null,
      overdueRate: null,
    };
  });
  return {
    status: 'ready',
    rows,
    version: poState.data.version,
    // Sorted as stored, then written: as written text, April would come before February.
    coverageText: ranges.size ? datedText([...ranges].sort().join(' · ')) : null,
  };
}

export function rankedOrderVolume(rows, metricKey) {
  const field = metricKey === 'po' ? 'poCount' : metricKey === 'lines' ? 'poLines' : null;
  if (!field) {
    return {
      unavailable: true,
      reason: metricKey === 'rate'
        ? 'An overdue percentage needs published overdue orders and PO counts; overdue orders are not published by the current services.'
        : 'Overdue order status is not published by the current services; no overdue ranking is shown.',
      ranked: [],
      excluded: [],
    };
  }
  const present = [];
  const excluded = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const value = row[field];
    if (!row.published || value === null) excluded.push(row);
    else present.push({ ...row, value });
  }
  present.sort((left, right) => compareDescThenCode(left.value, right.value, left.code, right.code));
  let max = 0n;
  for (const row of present) if (row.value > max) max = row.value;
  const ranked = present.map((row) => {
    let width = '0.00';
    if (max > 0n && row.value > 0n) {
      const hundredths = (row.value * 10000n + max / 2n) / max;
      width = `${hundredths / 100n}.${String(hundredths % 100n).padStart(2, '0')}`;
    }
    return {
      ...row,
      countText: formatCountDisplay(row.value.toString()) ?? row.value.toString(),
      countExact: row.value.toString(),
      width,
    };
  });
  return { unavailable: false, ranked, excluded, max: max.toString() };
}

// --- business activity counts by month -------------------------------------

function monthSequence(first, last) {
  const [firstYear, firstMonth] = first.split('-').map(Number);
  const [lastYear, lastMonth] = last.split('-').map(Number);
  const result = [];
  let year = firstYear;
  let month = firstMonth;
  for (let guard = 0; guard < 1200; guard += 1) {
    result.push(`${year}-${String(month).padStart(2, '0')}`);
    if (year === lastYear && month === lastMonth) break;
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
  return result;
}

// Business activity: monthly invoice posting-line counts from the published
// fiscal periods. Only count fields are summed (never money). Months with no
// returned period stay gaps; special periods 13-16 have no calendar month and
// are counted separately, never invented as a month. Monthly placed-order and
// overdue counts are not published by the current services and are reported as
// unavailable rather than derived from annual PO counts.
export function activityModel({
  fiscalState,
  view = null,
  selectedCodesList = null,
  selectedCurrency = null,
  mode = 'volume',
  originChoice = 'all',
}) {
  const ordersUnavailable = mode === 'volume'
    ? 'Monthly placed-order counts are not published by the current services; PO counts are date-free, so no month is invented from them.'
    : 'Overdue order status is not published by the current services.';
  if (!fiscalState || fiscalState.loading) {
    return { status: 'loading', rows: [], ordersUnavailable, overdueUnavailable: mode === 'exceptions' };
  }
  if (fiscalState.error) {
    if (isUnpublishedError(fiscalState.error)) {
      return { status: 'unpublished', rows: [], reason: 'Fiscal periods are not published for this selection.', ordersUnavailable };
    }
    if (isVersionError(fiscalState.error)) {
      return { status: 'stale', rows: [], reason: 'Fiscal periods version changed; refresh to continue.', ordersUnavailable };
    }
    return { status: 'error', rows: [], reason: 'Fiscal periods could not be loaded.', ordersUnavailable };
  }
  const allRows = Array.isArray(fiscalState.data?.rows) ? fiscalState.data.rows : [];
  if (allRows.length === 0) {
    return { status: 'empty', rows: [], reason: 'No fiscal-period rows were returned for this scope. Counts are unknown, not zero.', ordersUnavailable };
  }
  // The server's complete answer for several companies is already added up and names no company per row.
  const summed = Boolean(fiscalState.data?.summed);
  const wanted = !summed && selectedCodesList && selectedCodesList.length ? new Set(selectedCodesList) : null;
  const inScope = allRows.filter((row) => row && (!wanted || wanted.has(row.company_code))
    && (!selectedCurrency || selectedCurrency === 'UNSPECIFIED' || row.currency === selectedCurrency));
  if (inScope.length === 0) {
    return {
      status: 'empty', rows: [],
      reason: selectedCurrency
        ? `No fiscal-period rows were returned for ${selectedCurrency} in this selection.`
        : 'No fiscal-period rows were returned for this selection.',
      ordersUnavailable,
    };
  }
  const wantedOrigin = mode === 'exceptions' ? 'NON_PO' : (originChoice === 'PO' ? 'PO' : null);
  const matchesOrigin = (row) => !wantedOrigin || row.origin === wantedOrigin;
  // Choose the basis per company (LOCAL when that company has LOCAL rows,
  // otherwise its DOCUMENT rows). A single global basis dropped months that a
  // selected company published only in DOCUMENT while the chart was labelled
  // LOCAL.
  const originInScope = inScope.filter(matchesOrigin);
  const companiesInScope = [...new Set(originInScope.map((row) => row.company_code).filter(Boolean))];
  const basisByCompany = new Map();
  for (const code of companiesInScope) {
    const rows = originInScope.filter((row) => row.company_code === code);
    basisByCompany.set(code, rows.some((row) => row.basis === 'LOCAL') ? 'LOCAL' : 'DOCUMENT');
  }
  const usesChosenBasis = (row) => basisByCompany.has(row.company_code)
    && row.basis === basisByCompany.get(row.company_code);
  const originRows = originInScope.filter(usesChosenBasis);
  const basesUsed = new Set(originRows.map((row) => row.basis));
  const chosenBasis = basesUsed.size > 0 ? [...basesUsed][0] : 'DOCUMENT';
  const mixedBasis = basesUsed.size > 1;
  const basis = mixedBasis ? 'MIXED' : chosenBasis;
  const basisRows = inScope.filter(usesChosenBasis);
  const specialExcluded = originRows.filter((row) => fiscalPeriodMonth(row.fiscal_year, row.fiscal_period) === null).length;
  const from = typeof view?.from === 'string' ? view.from : '';
  const to = typeof view?.to === 'string' ? view.to : '';
  const inRange = (row) => {
    const month = fiscalPeriodMonth(row.fiscal_year, row.fiscal_period);
    if (!month) return false;
    return !from && !to ? true : monthWithinRange(month, from, to);
  };
  const dated = originRows.filter(inRange);
  if (dated.length === 0) {
    return {
      status: 'empty', rows: [], basis, mixedBasis, currency: selectedCurrency, specialExcluded,
      reason: 'No published fiscal periods fall in the selected date range.',
      ordersUnavailable,
    };
  }
  const buckets = new Map();
  let invalidLines = false;
  for (const row of dated) {
    const month = fiscalPeriodMonth(row.fiscal_year, row.fiscal_period);
    const lines = countOf(row.lines);
    const entry = buckets.get(month) ?? { month, total: 0n, periods: new Set(), companies: new Set(), hasValue: false };
    if (lines === null) invalidLines = true;
    else { entry.total += lines; entry.hasValue = true; }
    entry.periods.add(String(row.fiscal_period));
    if (!summed && typeof row.company_code === 'string') entry.companies.add(row.company_code);
    buckets.set(month, entry);
  }
  const months = [...buckets.keys()].sort();
  if (months.length === 0) {
    return { status: 'empty', rows: [], basis, mixedBasis, currency: selectedCurrency, specialExcluded, reason: 'No calendar-month periods returned.', ordersUnavailable };
  }
  // Align the bucket span to the published basis rows in the selected range,
  // so switching Volume/Exceptions keeps the same month slots and missing
  // origin months stay visible gaps instead of shrinking the axis.
  const spanMonths = [...new Set(basisRows.filter(inRange)
    .map((row) => fiscalPeriodMonth(row.fiscal_year, row.fiscal_period))
    .filter(Boolean))].sort();
  const span = spanMonths.length > 0 ? spanMonths : months;
  const labels = monthLabelsInRange(span[0], span[span.length - 1]);
  const rows = labels.map((month) => {
    const bucket = buckets.get(month);
    if (!bucket || !bucket.hasValue) {
      return { key: month, month, label: monthLabel(month), value: null, gap: true, companies: [] };
    }
    return {
      key: month,
      month,
      label: monthLabel(month),
      value: bucket.total.toString(),
      gap: false,
      companies: [...bucket.companies].sort(),
      periods: [...bucket.periods].sort(),
      hasRangeGap: !bucket.hasValue,
    };
  });
  const seriesLabel = mode === 'exceptions'
    ? 'Invoice lines without PO'
    : originChoice === 'PO' ? 'PO-only invoice lines' : 'Invoice lines';
  return {
    status: 'ready',
    rows,
    basis,
    mixedBasis,
    currency: selectedCurrency,
    origin: wantedOrigin,
    mode,
    seriesLabel,
    specialExcluded,
    invalidLines,
    version: fiscalState.data?.version ?? null,
    ordersUnavailable,
    overdueUnavailable: mode === 'exceptions',
    more: Boolean(fiscalState.data?.more),
  };
}

function monthLabelsInRange(first, last) {
  // sequence of months between the first and last returned bucket, including
  // internal gaps, capped to the returned span only.
  return monthSequence(first, last);
}

// Drill from one activity month into Invoiced Rows. Carries the exact month
// slice and, for a single company view, the company; basis and currency travel
// only when valid and when the chart is one scale. Nothing is invented for a
// missing month or an out-of-range month.
export function buildActivityDrill({
  month, company = null, basis = null, currency = null, origin = null, view = null, reasonContext = '',
} = {}) {
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    return { ok: false, reason: 'This month is not a valid calendar month.' };
  }
  const from = typeof view?.from === 'string' ? view.from : '';
  const to = typeof view?.to === 'string' ? view.to : '';
  if ((from || to) && !monthWithinRange(month, from, to)) {
    const range = from && to ? `${datedText(from)} to ${datedText(to)}` : from ? `from ${datedText(from)}` : `to ${datedText(to)}`;
    return { ok: false, reason: `${monthLabel(month)} is outside the applied posting-date range ${range}, so Invoiced rows are not opened.` };
  }
  const slice = {};
  slice.month = month;
  if (typeof company === 'string' && COMPANY_CODE.test(company)) slice.company = company;
  if (basis === 'DOCUMENT' || basis === 'LOCAL') slice.basis = basis;
  if (validCurrency(currency)) slice.currency = validCurrency(currency);
  if (origin === 'PO' || origin === 'NON_PO') slice.origin = origin;
  const serialized = serializeSlice(slice);
  const parsed = parseSlice(serialized);
  if (parsed.month !== month) return { ok: false, reason: 'The month slice could not be validated.' };
  return {
    ok: true,
    month,
    slice: parsed,
    serialized,
    hash: `#/report/invoiced/rows?slice=${encodeURIComponent(serialized)}`,
    note: reasonContext,
  };
}

export function sliceHashForInvoiced(slice) {
  const serialized = serializeSlice(slice);
  return serialized ? `#/report/invoiced/rows?slice=${encodeURIComponent(serialized)}` : '#/report/invoiced';
}

// --- company table amounts ------------------------------------------------

export function companyTableRow({ company, currency, states, poState, exact = false, format = {} }) {
  const invoicedData = states?.invoiced?.data ?? null;
  const { basis: invoicedBasis, rows: invoiceRows } = rowsForCompany(invoicedData, company.code, currency);
  const invoicePo = invoiceRows.filter((row) => row.origin === 'PO');
  const invoiceNonPo = invoiceRows.filter((row) => row.origin === 'NON_PO');
  const paid = rowsForCompany(states?.paid?.data, company.code, currency);
  const committed = rowsForCompany(states?.committed?.data, company.code, currency);
  const open = rowsForCompany(states?.open?.data, company.code, currency);
  const poRows = Array.isArray(poState?.data?.rows) ? poState.data.rows : [];
  const poRow = poRows.find((row) => row?.company_code === company.code);
  const counts = invoicedData ? invoiceCounts(invoicedData) : { byCompany: new Map() };
  const countEntry = counts.byCompany.get(company.code) ?? null;
  const nonPo = countEntry ? countEntry.nonPo : null;
  const totalLines = countEntry ? countEntry.total : null;
  const options = { ...format, exact };
  return {
    code: company.code,
    name: company.name,
    nameWithheld: company.nameWithheld,
    currency: company.currency,
    invoicedBasis,
    invoicedPo: figureOfRows(invoicePo, exact, options),
    invoicedNonPo: figureOfRows(invoiceNonPo, exact, options),
    invoicedPoValue: invoicePo[0]?.total ?? null,
    invoicedNonPoValue: invoiceNonPo[0]?.total ?? null,
    paid: figureOfRows(paid.rows, exact, options),
    paidValue: paid.rows[0]?.total ?? null,
    paidBasis: paid.basis,
    committed: figureOfRows(committed.rows, exact, options),
    committedValue: committed.rows[0]?.total ?? null,
    committedBasis: committed.basis,
    open: figureOfRows(open.rows, exact, options),
    openValue: open.rows[0]?.total ?? null,
    openBasis: open.basis,
    poCount: poRow ? countOf(poRow.po_headers) : null,
    poLines: poRow ? countOf(poRow.po_lines) : null,
    nonPoRate: nonPo !== null && totalLines !== null ? ratioPercent(nonPo, totalLines) : null,
    nonPoLines: nonPo === null ? null : nonPo.toString(),
    totalLines: totalLines === null ? null : totalLines.toString(),
  };
}

export function companyTableRows({ companies, currency, states, poState, exact = false, format = {} }) {
  const group = (Array.isArray(companies) ? companies : []).filter((company) => company.currency === currency);
  return group.map((company) => companyTableRow({ company, currency, states, poState, exact, format }));
}

// Presentation-only bar width for one exact decimal amount against the largest
// magnitude in the same currency group. Uses exact decimal magnitudes; never
// changes or adds a displayed amount.
export function exactBarWidth(value, maxValue) {
  const parsed = parseDecimal(typeof value === 'string' ? value : null);
  const maxParsed = parseDecimal(typeof maxValue === 'string' ? maxValue : null);
  if (!parsed || !maxParsed || maxParsed.magnitude === 0n) return '0.00';
  const scale = Math.max(parsed.scale, maxParsed.scale);
  const magnitude = parsed.magnitude * 10n ** BigInt(scale - parsed.scale);
  const max = maxParsed.magnitude * 10n ** BigInt(scale - maxParsed.scale);
  if (max === 0n || magnitude === 0n) return '0.00';
  const hundredths = (magnitude * 10000n + max / 2n) / max;
  return `${hundredths / 100n}.${String(hundredths % 100n).padStart(2, '0')}`;
}

// One-click supported narrowing for the supplier-class breakdown when the
// service reports TooManyRows, using the latest returned calendar-month fiscal
// period that overlaps the applied posting-date range. No month is offered
// unless a returned trend row carries it.
export function supplierNarrowSuggestion(fiscalRows, view) {
  const rows = Array.isArray(fiscalRows) ? fiscalRows : [];
  const from = typeof view?.from === 'string' ? view.from : '';
  const to = typeof view?.to === 'string' ? view.to : '';
  let latest = null;
  for (const row of rows) {
    const month = fiscalPeriodMonth(row?.fiscal_year, row?.fiscal_period);
    if (!month) continue;
    const range = sliceMonthRange(month);
    if (!range) continue;
    const start = from && from > range.from ? from : range.from;
    const end = to && to < range.to ? to : range.to;
    if (start > end) continue;
    if (from && to && start === from && end === to) continue;
    if (!latest || month > latest.month) latest = { month, from: start, to: end };
  }
  if (!latest) return null;
  return { month: latest.month, label: monthLabel(latest.month), from: latest.from, to: latest.to };
}

export function maxExactMagnitude(values) {
  let max = null;
  for (const value of Array.isArray(values) ? values : []) {
    const parsed = parseDecimal(typeof value === 'string' ? value : null);
    if (!parsed) continue;
    if (!max || parsed.magnitude > max.magnitude) max = parsed;
  }
  if (!max) return null;
  return max.scale > 0
    ? `${max.magnitude.toString().padStart(max.scale + 1, '0').slice(0, -max.scale)}.${max.magnitude.toString().padStart(max.scale, '0').slice(-max.scale)}`
    : max.magnitude.toString();
}
