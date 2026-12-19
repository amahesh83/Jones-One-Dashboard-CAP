// Pure helpers for the shared report Rows table: allow-list validation,
// server-side filter/sort query building and page maths. No React, DOM or
// browser globals, so unit tests can import this file directly in Node.

export const PAGE_SIZES = Object.freeze([25, 50, 100]);
export const DEFAULT_PAGE_SIZE = 50;

// An OData string literal made from a value that has already passed the field's allow-list.
export function odataLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

export function normalizePageSize(value, sizes = PAGE_SIZES) {
  const size = Number(value);
  return Number.isInteger(size) && sizes.includes(size) ? size : DEFAULT_PAGE_SIZE;
}

export function normalizePage(value) {
  const page = Number(value);
  return Number.isInteger(page) && page >= 0 ? page : 0;
}

export function parseCount(value) {
  if (typeof value === 'number') return Number.isInteger(value) && value >= 0 ? value : null;
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const count = Number(value);
    return Number.isSafeInteger(count) ? count : null;
  }
  return null;
}

export function isAllowedField(field, allowed = []) {
  return typeof field === 'string' && Array.isArray(allowed) && allowed.includes(field);
}

// Sort state always resolves to an allow-listed field, in a known direction.
export function normalizeSort(sort, spec = {}) {
  const allowed = Array.isArray(spec.allowed) ? spec.allowed : [];
  const fallback = isAllowedField(spec.defaultField, allowed) ? spec.defaultField : (allowed[0] ?? null);
  const valid = isAllowedField(sort?.field, allowed);
  const field = valid ? sort.field : fallback;
  const direction = valid && sort?.direction === 'desc' ? 'desc' : 'asc';
  return { field, direction };
}

// Clicking the sorted column flips asc/desc; another allow-listed column starts ascending.
export function toggleSort(sort, field, spec = {}) {
  const current = normalizeSort(sort, spec);
  if (!isAllowedField(field, spec.allowed)) return current;
  if (current.field === field) {
    return { field, direction: current.direction === 'asc' ? 'desc' : 'asc' };
  }
  return { field, direction: 'asc' };
}

// Server-side $orderby: primary direction, then every stable tie-break key (ascending, once).
export function orderByClause(sort, spec = {}) {
  const current = normalizeSort(sort, spec);
  if (!current.field) return '';
  const allowed = Array.isArray(spec.allowed) ? spec.allowed : [];
  const ties = [...new Set((Array.isArray(spec.tieBreakers) ? spec.tieBreakers : [])
    .filter((field) => field !== current.field && isAllowedField(field, allowed)))];
  const primary = current.direction === 'desc' ? `${current.field} desc` : current.field;
  return [primary, ...ties].join(',');
}

function allowedValues(field) {
  if (Array.isArray(field.values)) return field.values;
  if (Array.isArray(field.options)) {
    return field.options.map((option) => (typeof option === 'string' ? option : option?.value));
  }
  return null;
}

export function validateFilterValue(value, field) {
  if (!field || typeof field !== 'object') return false;
  if (typeof value !== 'string' || value === '') return false;
  const allowed = allowedValues(field);
  if (allowed && !allowed.includes(value)) return false;
  if (typeof field.test === 'function') return Boolean(field.test(value));
  return allowed !== null;
}

// Keep only configured filter keys whose value is on that field's allow-list.
export function sanitizeFilters(filters, fields = []) {
  const source = filters && typeof filters === 'object' ? filters : {};
  const list = Array.isArray(fields) ? fields : [];
  const clean = {};
  for (const field of list) {
    if (!field || typeof field.key !== 'string') continue;
    const value = source[field.key];
    if (validateFilterValue(value, field)) clean[field.key] = value;
  }
  return clean;
}

// Build the $filter predicates from validated values only; each field supplies its own
// allow-listed OData expression, so user text never becomes query syntax.
export function filterPredicates(filters, fields = []) {
  const list = Array.isArray(fields) ? fields : [];
  const clean = sanitizeFilters(filters, list);
  const predicates = [];
  for (const field of list) {
    if (!field || typeof field.key !== 'string' || typeof field.predicate !== 'function') continue;
    if (!Object.hasOwn(clean, field.key)) continue;
    const result = field.predicate(clean[field.key], clean);
    const items = Array.isArray(result) ? result : [result];
    for (const item of items) {
      if (typeof item === 'string' && item) predicates.push(item);
    }
  }
  return predicates;
}

// Human-readable summary of the applied filters (not the unsaved draft).
export function filterSummary(filters, fields = []) {
  const list = Array.isArray(fields) ? fields : [];
  const clean = sanitizeFilters(filters, list);
  const parts = [];
  for (const field of list) {
    if (!field || typeof field.key !== 'string' || !Object.hasOwn(clean, field.key)) continue;
    const value = clean[field.key];
    const options = Array.isArray(field.options) ? field.options : [];
    const option = options.find((item) => (typeof item === 'string' ? item : item?.value) === value);
    const label = option && typeof option === 'object' ? (option.label ?? option.value) : value;
    parts.push(field.label ? `${field.label}: ${label}` : String(label));
  }
  return parts.join(' · ');
}

// Build one scoped, server-paged rows URL. Params are key/value pairs already known to be
// safe (companies, expected_version); $orderby uses allow-listed fields only.
export function buildRowsQuery({
  service = '',
  entity = '',
  params = [],
  basePredicates = [],
  filters = {},
  filterFields = [],
  sort = null,
  sortSpec = {},
  page = 0,
  pageSize = DEFAULT_PAGE_SIZE,
  count = true,
} = {}) {
  const size = normalizePageSize(pageSize);
  const currentPage = normalizePage(page);
  const skip = currentPage * size;
  const predicates = [
    ...(Array.isArray(basePredicates) ? basePredicates : []),
    ...filterPredicates(filters, filterFields),
  ].filter((item) => typeof item === 'string' && item);

  const pieces = [];
  const pairs = Array.isArray(params)
    ? params
    : (params && typeof params === 'object' ? Object.entries(params) : []);
  for (const [key, value] of pairs) {
    if (typeof key !== 'string' || !key) continue;
    if (value === undefined || value === null || value === '') continue;
    pieces.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  const order = orderByClause(sort, sortSpec);
  if (order) pieces.push(`$orderby=${order}`);
  pieces.push(`$top=${size}`);
  pieces.push(`$skip=${skip}`);
  if (count) pieces.push('$count=true');
  if (predicates.length) pieces.push(`$filter=${encodeURIComponent(predicates.join(' and '))}`);

  const path = `${service}${entity}`;
  return pieces.length ? `${path}?${pieces.join('&')}` : path;
}

// Page maths. `total` is the truthful result count from the service ($count), or null
// when the response carried none; in that case only `more` (a full page came back) is known.
export function pageInfo({ page = 0, pageSize = DEFAULT_PAGE_SIZE, rowCount = 0, total = null, more = false } = {}) {
  const size = normalizePageSize(pageSize);
  const current = normalizePage(page);
  const rows = Number.isInteger(rowCount) && rowCount > 0 ? rowCount : 0;
  const offset = current * size;
  const count = parseCount(total);
  const base = {
    page: current,
    pageSize: size,
    offset,
    rowCount: rows,
    rangeStart: rows ? offset + 1 : 0,
    rangeEnd: rows ? offset + rows : 0,
    hasPrev: current > 0,
  };
  if (count === null) {
    return { ...base, total: null, totalPages: null, totalKnown: false, hasNext: Boolean(more) };
  }
  const totalPages = count === 0 ? 0 : Math.ceil(count / size);
  return {
    ...base,
    total: count,
    totalPages,
    totalKnown: true,
    hasNext: current + 1 < totalPages,
  };
}
