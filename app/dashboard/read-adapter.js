// Isolated read adapters for the existing Jones One OData services.
//
// They only touch endpoints that already exist (summary, supplierSpend, and
// the read-only row entities), always name the caller's authorised companies,
// pin dependent reads with expected_version, and map responses into the shared
// result model. No endpoint is invented, no browser arithmetic is done on
// money, and a mixed or unexpected version withholds the rows instead of
// showing them. Pure mapping functions can be unit-tested in Node; the thin
// read helpers use the same api.js request/json helpers as the pages.
import { dated, json, text, versioned } from './api.js';
import {
  RESULT_STATES,
  canonicalCompanyCodes,
  classifyError,
  coverageOf,
  normalizeScopeView,
  parseExactDecimal,
  rowsVersionState,
  scopeKey,
  summaryStatus,
  versionsMatch,
} from './contracts.js';

const SERVICE = /^[a-z0-9-]+$/;
const ENTITY = /^[A-Za-z][A-Za-z0-9]*$/;

function serviceName(service) {
  if (typeof service !== 'string' || !SERVICE.test(service)) {
    throw new TypeError('Expected a relative service name such as invoiced');
  }
  return service;
}

function entityName(entity) {
  if (typeof entity !== 'string' || !ENTITY.test(entity)) {
    throw new TypeError('Expected an entity name such as Lines');
  }
  return entity;
}

// A summary is a function read: summary(companies='...',date_from=...,date_to=...).
// Only a complete date pair is added; this helper adds no currency parameter
// (a report with a Group EUR view passes currency_view on its own read).
export function summaryUrl(service, view) {
  if (!view || typeof view.companies !== 'string' || view.companies === '') {
    throw new TypeError('A company scope is required for a summary read');
  }
  return `odata/v4/${serviceName(service)}/summary(companies=${text(view.companies)}${dated(view)})`;
}

// A read-only entity URL with the named company scope, optional paired dates,
// optional expected_version pin and extra pre-validated query parameters.
export function entityReadUrl(service, entity, view, {
  expectedVersion = null, params = [], includeDates = true,
} = {}) {
  if (!view || typeof view.companies !== 'string' || view.companies === '') {
    throw new TypeError('A company scope is required for an entity read');
  }
  const pieces = [`companies=${encodeURIComponent(view.companies)}`];
  if (includeDates && view.from && view.to) {
    pieces.push(`date_from=${encodeURIComponent(view.from)}`, `date_to=${encodeURIComponent(view.to)}`);
  }
  const pin = versioned(expectedVersion);
  if (pin) pieces.push(pin);
  for (const pair of Array.isArray(params) ? params : []) {
    const [key, value] = Array.isArray(pair) ? pair : [];
    if (typeof key !== 'string' || !key || value === undefined || value === null || value === '') continue;
    pieces.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return `odata/v4/${serviceName(service)}/${entityName(entity)}?${pieces.join('&')}`;
}

function exactAmount(value) {
  return typeof value === 'string' && parseExactDecimal(value) !== null ? value : null;
}

function stableKey(row, fields, index) {
  if (Array.isArray(fields) && fields.length > 0) {
    const parts = fields.map((field) => {
      const value = row?.[field];
      return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
    });
    if (parts.some((part) => part !== '')) return parts.join('|');
  }
  return `row-${index}`;
}

// Adapt a measure summary response into the shared result model. Exact amount
// strings are kept verbatim; invalid or numeric amounts become null (a gap),
// never zero. No rows are summed or converted.
export function adaptSummary(data, {
  service = null, source = service ?? 'summary', view = null, requested = view?.companies ?? null,
  dateBasis = null, published = null, filters = null,
} = {}) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('The service returned an invalid summary response.');
  }
  const status = summaryStatus(data);
  const coverage = coverageOf({ requested, published, notPublished: status.notPublished });
  const totals = Array.isArray(data.totals) ? data.totals : [];
  const amounts = totals.map((row, index) => ({
    key: stableKey(row, ['company_code', 'basis', 'currency', 'origin'], index),
    company: typeof row?.company_code === 'string' ? row.company_code : null,
    basis: typeof row?.basis === 'string' ? row.basis : null,
    currency: typeof row?.currency === 'string' ? row.currency : null,
    origin: typeof row?.origin === 'string' ? row.origin : null,
    amount: exactAmount(row?.total),
    lines: Number.isInteger(row?.lines) && row.lines >= 0 ? row.lines
      : typeof row?.lines === 'string' && /^\d+$/.test(row.lines) ? Number(row.lines) : null,
  }));
  const normalizedView = view ? normalizeScopeView(view) : null;
  const appliedFilters = {
    dateBasis,
    companies: coverage.scope === 'selected' ? coverage.total - coverage.missingCount : null,
  };
  if (filters && typeof filters === 'object') {
    for (const key of Object.keys(filters).sort()) appliedFilters[key] = filters[key];
  }
  return {
    kind: 'summary',
    service,
    source,
    view: normalizedView,
    version: status.version,
    state: status.state,
    readiness: status.readiness,
    timestamps: {
      coveredFrom: status.coveredFrom,
      coveredTo: status.coveredTo,
      asOf: null,
      loadedAt: null,
    },
    requestedFilters: {
      companies: requested ?? null,
      from: typeof view?.from === 'string' ? view.from : null,
      to: typeof view?.to === 'string' ? view.to : null,
    },
    appliedFilters,
    coverage,
    bases: [...new Set(amounts.map((row) => row.basis).filter(Boolean))].sort(),
    currencies: [...new Set(amounts.map((row) => row.currency).filter(Boolean))].sort(),
    amounts,
    notPublished: status.notPublished,
    scopeTotals: [],
    key: `${source}|v${status.version ?? 'unknown'}|${scopeKey(view)}`,
  };
}

// Adapt invoiced/supplierSpend, pinned to the summary publication it follows.
// A version mismatch or mixed response withholds all groups.
export function adaptSupplierSpend(data, {
  service = 'invoiced', source = 'invoiced/supplierSpend', view = null,
  requested = view?.companies ?? null, summary = null, published = null,
} = {}) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('The service returned an invalid supplierSpend response.');
  }
  const version = Number.isInteger(data.version) ? data.version
    : typeof data.version === 'string' && /^\d+$/.test(data.version) ? Number(data.version) : null;
  const expected = summary?.version ?? null;
  const stale = version === null || (expected !== null && !versionsMatch(expected, version));
  const notPublished = canonicalCompanyCodes(data.not_published);
  const coverage = coverageOf({ requested, published, notPublished });
  const groups = !stale && Array.isArray(data.groups) ? data.groups.map((group) => ({
    company: typeof group?.company_code === 'string' ? group.company_code : null,
    basis: typeof group?.basis === 'string' ? group.basis : null,
    currency: typeof group?.currency === 'string' ? group.currency : null,
    invoiced: exactAmount(group?.invoiced),
    buckets: Array.isArray(group?.buckets) ? group.buckets.map((bucket) => ({
      bucket: typeof bucket?.bucket === 'string' ? bucket.bucket : null,
      amount: exactAmount(bucket?.amount),
    })) : [],
  })) : [];
  return {
    kind: 'supplier-spend',
    service,
    source,
    view: view ? normalizeScopeView(view) : null,
    version,
    state: stale ? RESULT_STATES.STALE : groups.length ? RESULT_STATES.READY : RESULT_STATES.NO_MATCH,
    timestamps: { coveredFrom: null, coveredTo: null, asOf: null, loadedAt: null },
    requestedFilters: { companies: requested ?? null },
    appliedFilters: { companies: coverage.scope === 'selected' ? coverage.total - coverage.missingCount : null },
    coverage,
    groups,
    notPublished,
    scopeTotals: [],
    key: `${source}|v${version ?? 'unknown'}|${scopeKey(view)}`,
  };
}

// Adapt a read-only row collection. Rows from mixed or unexpected versions are
// withheld with state 'stale' and an empty row list; an empty result is
// 'no-match', not zero.
export function adaptEntityRows(rows, {
  service = null, source = service ?? 'rows', view = null, requested = view?.companies ?? null,
  expectedVersion = null, idFields = [], published = null, notPublished = [],
  timestamps = {}, dateBasis = null,
} = {}) {
  if (!Array.isArray(rows)) {
    throw new TypeError('The service returned an invalid rows response.');
  }
  const versionState = rowsVersionState(rows, expectedVersion);
  const missing = canonicalCompanyCodes(notPublished);
  const coverage = coverageOf({ requested, published, notPublished: missing });
  const records = versionState.state === RESULT_STATES.READY
    ? rows.map((row, index) => ({ key: stableKey(row, idFields, index), row }))
    : [];
  return {
    kind: 'rows',
    service,
    source,
    view: view ? normalizeScopeView(view) : null,
    version: versionState.version,
    state: versionState.state,
    versions: versionState.versions,
    timestamps: {
      coveredFrom: timestamps.coveredFrom ?? null,
      coveredTo: timestamps.coveredTo ?? null,
      asOf: timestamps.asOf ?? null,
      loadedAt: timestamps.loadedAt ?? null,
    },
    requestedFilters: { companies: requested ?? null },
    appliedFilters: { dateBasis, companies: coverage.scope === 'selected' ? coverage.total - coverage.missingCount : null },
    coverage,
    rows: versionState.rows,
    records,
    notPublished: missing,
    scopeTotals: [],
    key: `${source}|v${versionState.version ?? 'unknown'}|${scopeKey(view)}`,
  };
}

// Fetch and adapt an existing summary function. Throws the service error so
// callers can classify it with classifyError; the signal cancels superseded
// requests.
export async function readSummary(service, view, options = {}) {
  const { signal, ...context } = options;
  const data = await json(summaryUrl(service, view), { signal });
  return adaptSummary(data, { service, ...context, view });
}

// Fetch and adapt an existing read-only entity with the company scope and
// optional version pin. The response must be an OData value array.
export async function readEntity(service, entity, view, options = {}) {
  const { signal, expectedVersion = null, context = {}, ...query } = options;
  const data = await json(entityReadUrl(service, entity, view, { expectedVersion, ...query }), { signal });
  if (!data || !Array.isArray(data.value)) {
    throw new TypeError('The service returned an invalid rows response.');
  }
  return adaptEntityRows(data.value, {
    service, source: `${service}/${entity}`, view, expectedVersion, ...context,
  });
}

// Expose the shared classifier beside the adapters so callers handle every
// response through one contract.
export { classifyError };
