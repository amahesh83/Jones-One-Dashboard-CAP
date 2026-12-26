// Pure money, scope, coverage, version and query contracts for the Jones One
// screens and their isolated read adapters.
//
// No React, no DOM and no browser globals, so Node unit tests can import this
// file directly. Money is an exact decimal string from the service and is
// never parsed through Number, added or converted here. A "total" is only ever
// a string the server returned for an explicit scope and grain; the browser
// never sums company rows. Document and local bases stay separate; Group
// EUR is converted by the server where a report has it, and is never
// converted or combined in the browser.

export const GROUP_EUR = Object.freeze({
  code: 'GROUP_EUR_SERVER_CONVERTED',
  reason: 'Group EUR is converted by the server where a report has it; amounts are never converted or combined in the browser.',
});

export const MONEY_BASES = Object.freeze(['DOCUMENT', 'LOCAL']);
export const SCOPE_CURRENCIES = Object.freeze(['company', 'document']);

// Every state a view result can be in. These are deliberately distinct: a
// genuine zero, no activity, no matching rows, incomplete coverage, missing
// currency, unpublished, held last-good, stale, outside the published period,
// denied access and retryable failures must never render as each other.
export const RESULT_STATES = Object.freeze({
  LOADING: 'loading',
  READY: 'ready',
  VALID_ZERO: 'valid-zero',
  NO_ACTIVITY: 'no-activity',
  NO_MATCH: 'no-match',
  INCOMPLETE_COVERAGE: 'incomplete-coverage',
  MISSING_CURRENCY: 'missing-currency',
  NOT_PUBLISHED: 'not-published',
  HELD: 'held',
  STALE: 'stale',
  OUTSIDE_PERIOD: 'outside-published-period',
  ACCESS_DENIED: 'access-denied',
  UNAUTHENTICATED: 'unauthenticated',
  INVALID_FILTER: 'invalid-filter',
  EXCESSIVE_ROWS: 'excessive-row-count',
  RETRYABLE_ERROR: 'retryable-error',
  ERROR: 'error',
});

const EXACT_DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/;
const ISO_CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const COMPANY_CODE = /^[A-Z0-9]{1,4}$/;
const CURRENCY_CODE = /^[A-Z]{3}$/;

// Exact decimal string -> BigInt magnitude + scale. Accepts only plain decimal
// strings (no JS number, exponent, spaces or malformed grouping) so a gap is
// never turned into zero.
export function parseExactDecimal(value) {
  if (typeof value !== 'string') return null;
  const match = EXACT_DECIMAL.exec(value);
  if (!match) return null;
  const fraction = match[3] ?? '';
  const magnitude = BigInt(`${match[2]}${fraction}`);
  return {
    negative: match[1] === '-' && magnitude !== 0n,
    magnitude,
    scale: fraction.length,
  };
}

export function isGenuineZero(value) {
  const parsed = parseExactDecimal(value);
  return parsed !== null && parsed.magnitude === 0n;
}

// Exact text as returned, optionally with comma grouping for display. Trailing
// decimals, signs and arbitrary precision are preserved; never rounds.
export function formatExactMoney(value, { group = false } = {}) {
  const parsed = parseExactDecimal(value);
  if (!parsed) return null;
  const digits = parsed.magnitude.toString().padStart(parsed.scale + 1, '0');
  const wholeRaw = parsed.scale > 0 ? digits.slice(0, digits.length - parsed.scale) : digits;
  const fraction = parsed.scale > 0 ? digits.slice(digits.length - parsed.scale) : '';
  const whole = group ? wholeRaw.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : wholeRaw;
  const sign = parsed.negative ? '-' : '';
  return fraction ? `${sign}${whole}.${fraction}` : `${sign}${whole}`;
}

// Compact display label from the exact decimal string using BigInt only.
// Half-up to two decimals at k/m scale. A non-zero value that would round to
// an apparent zero keeps its exact string instead, so a small signed amount
// never looks like zero. Exact values stay in tables, titles and tooltips.
export function formatCompactMoney(value) {
  const parsed = parseExactDecimal(value);
  if (!parsed) return null;
  if (parsed.magnitude === 0n) return '0.00';
  const baseScale = 10n ** BigInt(parsed.scale);
  const roundHundredths = (divisor) => {
    const numerator = parsed.magnitude * 100n;
    const denominator = baseScale * divisor;
    const quotient = numerator / denominator;
    return numerator % denominator * 2n >= denominator ? quotient + 1n : quotient;
  };
  let suffix = '';
  let divisor = 1n;
  if (parsed.magnitude >= 1000000n * baseScale) {
    suffix = 'm';
    divisor = 1000000n;
  } else if (parsed.magnitude >= 1000n * baseScale) {
    suffix = 'k';
    divisor = 1000n;
  }
  let rounded = roundHundredths(divisor);
  while (rounded >= 100000n && suffix !== 'm') {
    suffix = suffix === '' ? 'k' : 'm';
    divisor *= 1000n;
    rounded = roundHundredths(divisor);
  }
  if (rounded === 0n) return value;
  const sign = parsed.negative ? '-' : '';
  return `${sign}${rounded / 100n}.${String(rounded % 100n).padStart(2, '0')}${suffix}`;
}

export function validIsoDate(value) {
  if (typeof value !== 'string') return false;
  const match = ISO_CALENDAR_DATE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// Canonical company-code list: trimmed, upper-case, valid codes only, unique
// and sorted. 'all' is never expanded here; only explicit codes are returned.
export function canonicalCompanyCodes(companies) {
  const raw = Array.isArray(companies)
    ? companies
    : typeof companies === 'string' ? companies.split(',') : [];
  const codes = new Set();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const code = item.trim().toUpperCase();
    if (code === 'ALL') continue;
    if (COMPANY_CODE.test(code)) codes.add(code);
  }
  return [...codes].sort();
}

// Canonical applied scope view. Company scope is 'all' or a comma-joined sorted
// code set. Dates are kept only as a complete, valid, ordered pair; an invalid
// or half range is never sent downstream. Currency is a view choice only.
export function normalizeScopeView(view) {
  if (!view || typeof view !== 'object') return null;
  let companies;
  if (view.companies === 'all') {
    companies = 'all';
  } else {
    const codes = canonicalCompanyCodes(view.companies);
    if (codes.length === 0) return null;
    companies = codes.join(',');
  }
  let from = '';
  let to = '';
  if (typeof view.from === 'string' && typeof view.to === 'string'
    && view.from !== '' && view.to !== ''
    && validIsoDate(view.from) && validIsoDate(view.to) && view.from <= view.to) {
    from = view.from;
    to = view.to;
  }
  return {
    companies,
    from,
    to,
    currency: view.currency === 'document' ? 'document' : 'company',
  };
}

// Stable scope identity; company scope never belongs in the URL.
export function scopeKey(view) {
  const normalized = normalizeScopeView(view);
  if (!normalized) return 'none';
  return `${normalized.companies}|${normalized.from || ''}|${normalized.to || ''}|${normalized.currency}`;
}

// Request identity for race/cache handling: authorisation context, canonical
// company set, period, source, basis, ISO currency, supported filters, stable
// sort, paging and publication version. Returns a deterministic string.
export function requestKey(identity = {}) {
  const filters = identity.filters && typeof identity.filters === 'object'
    ? Object.keys(identity.filters).sort()
      .filter((key) => identity.filters[key] !== undefined && identity.filters[key] !== null
        && identity.filters[key] !== '')
      .map((key) => [key, String(identity.filters[key])])
    : [];
  const sort = identity.sort && typeof identity.sort === 'object'
    ? { field: identity.sort.field ?? null, direction: identity.sort.direction ?? null }
    : null;
  const page = Number.isInteger(identity.page) && identity.page >= 0 ? identity.page : 0;
  const auth = Array.isArray(identity.authorisation)
    ? identity.authorisation.map(String).sort()
    : identity.authorisation ?? null;
  return JSON.stringify({
    auth,
    scope: normalizeScopeView(identity.view),
    source: identity.source ?? null,
    basis: identity.basis ?? null,
    currency: identity.currency ?? null,
    filters,
    sort,
    page,
    version: identity.version ?? null,
  });
}

// Picker search matches code, readable name and ISO currency, case-insensitively.
export function companyMatches(company, query) {
  if (!company || typeof company !== 'object') return false;
  const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!needle) return true;
  return [company.code, company.name, company.currency]
    .some((field) => typeof field === 'string' && field.toLowerCase().includes(needle));
}

// Prospective company count per ISO currency code for the picker dialog.
// Unknown or withheld currency is counted separately, never guessed.
export function countByCurrency(companies) {
  const counts = new Map();
  for (const company of Array.isArray(companies) ? companies : []) {
    const raw = typeof company?.currency === 'string' ? company.currency.trim().toUpperCase() : '';
    const currency = CURRENCY_CODE.test(raw) ? raw : 'UNSPECIFIED';
    counts.set(currency, (counts.get(currency) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([left], [right]) => {
      if (left === 'UNSPECIFIED') return right === 'UNSPECIFIED' ? 0 : 1;
      if (right === 'UNSPECIFIED') return -1;
      return left.localeCompare(right);
    })
    .map(([currency, count]) => ({ currency, count }));
}

// Coverage contract: reporting n of N without disclosing restricted entities.
// `requested` is the applied company selection (array of authorised codes or
// 'all'). `notPublished` is the service's list of chosen companies the live
// publication does not hold. For 'all' the total number of accessible
// companies is not known from the response, so it is never invented.
export function coverageOf({ requested = null, published = null, notPublished = [] } = {}) {
  const missing = canonicalCompanyCodes(notPublished);
  if (requested === 'all') {
    const reported = Array.isArray(published) ? canonicalCompanyCodes(published).length : null;
    const total = reported !== null ? reported + missing.length : null;
    return {
      scope: 'all',
      total,
      reported,
      missing,
      missingCount: missing.length,
      partial: missing.length > 0,
      complete: missing.length === 0 && reported !== null,
      known: total !== null,
    };
  }
  const codes = canonicalCompanyCodes(requested);
  if (codes.length === 0) {
    return {
      scope: 'none', total: 0, reported: 0, missing: [], missingCount: 0,
      partial: false, complete: false, known: false,
    };
  }
  const missingSet = new Set(missing.filter((code) => codes.includes(code)));
  const missingForScope = [...missingSet].sort();
  return {
    scope: 'selected',
    total: codes.length,
    reported: codes.length - missingForScope.length,
    missing: missingForScope,
    missingCount: missingForScope.length,
    partial: missingForScope.length > 0,
    complete: missingForScope.length === 0,
    known: true,
  };
}

// Distinct error contract. Avoids echoing restricted server details.
export function classifyError(error) {
  const status = Number.isInteger(error?.status) ? error.status
    : Number.isInteger(error?.statusCode) ? error.statusCode : null;
  const code = typeof error?.code === 'string' ? error.code : null;
  if (status === 401) {
    return {
      state: RESULT_STATES.UNAUTHENTICATED, status, code,
      action: 'sign-in', retryable: false, holdsLastGood: false,
      message: 'Sign in to continue.',
    };
  }
  if (status === 403 || code === 'AccessDenied') {
    return {
      state: RESULT_STATES.ACCESS_DENIED, status, code,
      action: 'none', retryable: false, holdsLastGood: false,
      message: 'You do not have access to this data.',
    };
  }
  if (status === 409 || code === 'VersionChanged') {
    return {
      state: RESULT_STATES.STALE, status, code,
      action: 'refresh', retryable: false, holdsLastGood: true,
      message: 'The data version changed; refresh to continue.',
    };
  }
  if (status === 424 || code === 'SourceNotPublished') {
    return {
      state: RESULT_STATES.NOT_PUBLISHED, status, code,
      action: 'none', retryable: false, holdsLastGood: false,
      message: 'Not published yet for this selection.',
    };
  }
  if (status === 400) {
    return {
      state: RESULT_STATES.INVALID_FILTER, status, code,
      action: 'change-filter', retryable: false, holdsLastGood: false,
      message: 'The requested scope or filter is not valid.',
    };
  }
  if (status === 422 || code === 'TooManyRows') {
    return {
      state: RESULT_STATES.EXCESSIVE_ROWS, status, code,
      action: 'narrow-scope', retryable: false, holdsLastGood: false,
      message: 'Too many rows; narrow the filters or date range.',
    };
  }
  if ((status !== null && status >= 500) || error?.name === 'TypeError') {
    return {
      state: RESULT_STATES.RETRYABLE_ERROR, status, code,
      action: 'retry', retryable: true, holdsLastGood: false,
      message: 'The service is temporarily unavailable; retry.',
    };
  }
  return {
    state: RESULT_STATES.ERROR, status, code,
    action: 'retry', retryable: false, holdsLastGood: false,
    message: 'The request could not be completed.',
  };
}

const READINESS = new Set(['ready', 'partial', 'no-data', 'wrong-period']);

// Summary response status contract from the measure summary shape (readiness,
// version, covered_from, covered_to, not_published, totals). Does not inspect
// amounts for arithmetic; only checks whether published total rows exist.
export function summaryStatus(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !READINESS.has(data.readiness)) {
    return {
      state: RESULT_STATES.ERROR,
      readiness: null,
      version: null,
      coveredFrom: null,
      coveredTo: null,
      notPublished: [],
      hasTotals: false,
      genuineZero: false,
    };
  }
  const totals = Array.isArray(data.totals) ? data.totals : [];
  const notPublished = canonicalCompanyCodes(data.not_published);
  const version = Number.isInteger(data.version) ? data.version
    : typeof data.version === 'string' && /^\d+$/.test(data.version) ? Number(data.version) : null;
  const hasTotals = totals.length > 0;
  let state = RESULT_STATES.READY;
  if (data.readiness === 'wrong-period') state = RESULT_STATES.OUTSIDE_PERIOD;
  else if (data.readiness === 'partial') state = RESULT_STATES.INCOMPLETE_COVERAGE;
  else if (data.readiness === 'no-data' || !hasTotals) state = RESULT_STATES.NO_ACTIVITY;
  const genuineZero = hasTotals && totals.every((row) => isGenuineZero(row?.total));
  return {
    state: state === RESULT_STATES.READY && genuineZero ? RESULT_STATES.VALID_ZERO : state,
    readiness: data.readiness,
    version,
    coveredFrom: typeof data.covered_from === 'string' ? data.covered_from : null,
    coveredTo: typeof data.covered_to === 'string' ? data.covered_to : null,
    notPublished,
    hasTotals,
    genuineZero,
  };
}

export function versionsMatch(expected, actual) {
  if (expected === undefined || expected === null || expected === '') return true;
  return String(expected) === String(actual);
}

// Rows from a later page or dependent read must all carry one publication
// version. Mixed or unexpected versions are withheld (never mixed).
export function rowsVersionState(rows, expectedVersion = null) {
  if (!Array.isArray(rows)) {
    return { state: RESULT_STATES.ERROR, version: null, versions: [], rows: [] };
  }
  if (rows.length === 0) {
    return { state: RESULT_STATES.NO_MATCH, version: expectedVersion ?? null, versions: [], rows: [] };
  }
  const versions = [...new Set(rows.map((row) => row?.version ?? null))];
  if (versions.length !== 1 || versions[0] === null || versions[0] === undefined) {
    return { state: RESULT_STATES.STALE, version: null, versions, rows: [] };
  }
  const version = versions[0];
  if (!versionsMatch(expectedVersion, version)) {
    return { state: RESULT_STATES.STALE, version: null, versions, rows: [] };
  }
  return { state: RESULT_STATES.READY, version, versions, rows };
}

// Additive same-currency total is allowed only when the server returned an
// explicit scope and grain for it. Existing summary endpoints return separate
// company rows only, so the safe answer is unavailable with a reason.
export function authorisedScopeTotal(result, { basis, currency } = {}) {
  const validBasis = MONEY_BASES.includes(basis);
  const validCurrency = typeof currency === 'string' && CURRENCY_CODE.test(currency);
  if (!validBasis || !validCurrency) {
    return {
      available: false,
      reason: 'Choose a Document or Local basis and an ISO currency to view a same-currency total.',
    };
  }
  const totals = Array.isArray(result?.scopeTotals) ? result.scopeTotals : [];
  const match = totals.find((entry) => entry
    && entry.basis === basis
    && entry.currency === currency
    && entry.scope === 'selected-companies'
    && entry.grain === 'company-additive'
    && typeof entry.total === 'string'
    && parseExactDecimal(entry.total) !== null
    && Array.isArray(entry.companies));
  if (!match) {
    return {
      available: false,
      reason: 'No server-authorised same-currency total is published for this scope; separate reported companies are shown instead.',
    };
  }
  return {
    available: true,
    total: match.total,
    basis,
    currency,
    scope: match.scope,
    grain: match.grain,
    companies: canonicalCompanyCodes(match.companies),
    reported: Number.isInteger(match.reported) ? match.reported : null,
    totalCompanies: Number.isInteger(match.totalCompanies) ? match.totalCompanies : null,
    partial: Boolean(match.partial),
  };
}
