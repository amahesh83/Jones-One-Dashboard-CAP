// Pure helpers for the shared report Rows table: allow-list validation,
// server-side filter/sort query building and page maths. No React, DOM or
// browser globals, so unit tests can import this file directly in Node.

import { searchable } from './date-format.js';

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

const DESCENDING_FIELD_TYPES = new Set(['date', 'numeric', 'number', 'count', 'amount']);

export function fieldTypeFor(field, spec = {}) {
  if (typeof field !== 'string' || !field) return null;
  const types = spec?.fieldTypes;
  if (types && typeof types === 'object' && Object.hasOwn(types, field)) {
    const value = types[field];
    if (typeof value === 'string' && value) return value.toLowerCase();
  }
  if (Array.isArray(spec?.dateFields) && spec.dateFields.includes(field)) return 'date';
  if (Array.isArray(spec?.numericFields) && spec.numericFields.includes(field)) return 'numeric';
  return null;
}

// Choose the natural first direction for a field: newest/largest first for
// dates and numbers, A–Z for text. A spec can override it per field.
export function preferredSortDirection(field, spec = {}) {
  if (typeof field === 'string' && spec?.fieldDirections && typeof spec.fieldDirections === 'object'
    && Object.hasOwn(spec.fieldDirections, field)) {
    const override = spec.fieldDirections[field];
    if (override === 'asc' || override === 'desc') return override;
  }
  return DESCENDING_FIELD_TYPES.has(fieldTypeFor(field, spec)) ? 'desc' : 'asc';
}

function validDirection(value) {
  return value === 'asc' || value === 'desc' ? value : null;
}

// Sort state always resolves to an allow-listed field, in a known direction.
// An explicit spec.defaultDirection wins for the default sort; otherwise the
// default follows the field's natural direction.
export function normalizeSort(sort, spec = {}) {
  const allowed = Array.isArray(spec.allowed) ? spec.allowed : [];
  const fallback = isAllowedField(spec.defaultField, allowed) ? spec.defaultField : (allowed[0] ?? null);
  const valid = isAllowedField(sort?.field, allowed);
  const field = valid ? sort.field : fallback;
  if (!field) return { field: null, direction: 'asc' };
  const direction = valid
    ? (validDirection(sort?.direction) ?? preferredSortDirection(field, spec))
    : (validDirection(spec?.defaultDirection) ?? preferredSortDirection(field, spec));
  return { field, direction };
}

// Clicking the sorted column flips asc/desc; another allow-listed column starts
// in its natural direction (newest/largest first for dates and numbers, A–Z for text).
export function toggleSort(sort, field, spec = {}) {
  const current = normalizeSort(sort, spec);
  if (!isAllowedField(field, spec.allowed)) return current;
  if (current.field === field) {
    return { field, direction: current.direction === 'asc' ? 'desc' : 'asc' };
  }
  return { field, direction: preferredSortDirection(field, spec) };
}

// Accessible option list for a visible "Sort by" select: both directions for
// every allow-listed, sortable column. The natural direction is listed first.
export function sortOptionsFor(spec = {}, columns = []) {
  const list = Array.isArray(columns) ? columns : (Array.isArray(spec?.columns) ? spec.columns : []);
  const options = [];
  for (const column of list) {
    const key = typeof column === 'string' ? column : column?.key;
    if (typeof key !== 'string' || !isAllowedField(key, spec.allowed)) continue;
    if (typeof column === 'object' && column !== null && column.sortable === false) continue;
    const labelValue = (typeof column === 'object' && column !== null ? column.label : null)
      ?? spec?.labels?.[key]
      ?? key;
    const label = String(labelValue);
    const type = fieldTypeFor(key, spec);
    let descText;
    let ascText;
    if (type === 'date') {
      descText = 'latest first';
      ascText = 'earliest first';
    } else if (type === 'amount' || type === 'count' || type === 'numeric' || type === 'number') {
      descText = 'highest first';
      ascText = 'lowest first';
    } else {
      descText = 'Z–A';
      ascText = 'A–Z';
    }
    const order = preferredSortDirection(key, spec) === 'desc' ? ['desc', 'asc'] : ['asc', 'desc'];
    for (const direction of order) {
      options.push({
        field: key,
        direction,
        label: `${label}: ${direction === 'desc' ? descText : ascText}`,
      });
    }
  }
  return options;
}

// The currency chosen in the filter bar comes first (AUD-76). LOCAL sorts after DOCUMENT, so it leads descending.
export function currencyFirst(currency) {
  return currency === 'document'
    ? { field: 'basis', direction: 'asc', text: 'Document currencies first' }
    : { field: 'basis', direction: 'desc', text: 'Company currency first' };
}

// `spec.lead` stands before the default order only; a sort the reader picks is taken as it is.
export function leadFor(sort, spec = {}) {
  const current = normalizeSort(sort, spec);
  const first = normalizeSort(null, spec);
  const lead = spec.lead;
  return lead && current.field === first.field && current.direction === first.direction
    && current.field !== lead.field && isAllowedField(lead.field, spec.allowed) ? lead : null;
}

// Server-side $orderby: primary direction, then every stable tie-break key (ascending, once).
export function orderByClause(sort, spec = {}) {
  const current = normalizeSort(sort, spec);
  if (!current.field) return '';
  const allowed = Array.isArray(spec.allowed) ? spec.allowed : [];
  const lead = leadFor(sort, spec);
  const ties = [...new Set((Array.isArray(spec.tieBreakers) ? spec.tieBreakers : [])
    .filter((field) => field !== current.field && field !== lead?.field && isAllowedField(field, allowed)))];
  const term = ({ field, direction }) => (direction === 'desc' ? `${field} desc` : field);
  return [...(lead ? [term(lead)] : []), term(current), ...ties].join(',');
}

// Items already in the service's order, with the chosen currency's first. Nothing is added or converted.
export function chosenBasisFirst(items, currency) {
  const first = currency === 'document' ? 'DOCUMENT' : 'LOCAL';
  return [...items.filter((item) => item.basis === first), ...items.filter((item) => item.basis !== first)];
}

// A chart preview of up to `limit` series that never drops a company-currency series.
export function previewSeries(series, currency, limit) {
  const ordered = chosenBasisFirst(series, currency);
  const company = ordered.filter((item) => item.basis === 'LOCAL').length;
  const room = currency === 'document' ? limit : Math.max(0, limit - company);
  const others = new Set(ordered.filter((item) => item.basis !== 'LOCAL').slice(0, room));
  return ordered.filter((item) => item.basis === 'LOCAL' || others.has(item));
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

// A page that brings its own request pages by marker: each answer says where the next page starts. `markers[n]` is
// what page n was asked with (empty for the first), so going back sends the same one again.
export function markersAfter(markers, page, nextMarker) {
  return [...markers.slice(0, page + 1), nextMarker];
}

// As pageInfo, but whether there is a next page is what the answer's marker says, never what the count suggests.
export function markerPageInfo({ nextMarker, ...page } = {}) {
  return { ...pageInfo(page), hasNext: Boolean(nextMarker) };
}

// ---------------------------------------------------------------------------
// Jones One shared report table helpers (section 7).
// ---------------------------------------------------------------------------

// Target presentation size for already-loaded rows. Transport page sizes stay
// page-specific (PAGE_SIZES / DEFAULT_PAGE_SIZE above, or a page's own 50/200
// read limits); this constant only slices rows a page already holds.
export const VISIBLE_ROWS = 20;

function cellText(row, column) {
  if (row === null || row === undefined) return '';
  if (typeof column === 'function') {
    const value = column(row);
    return value === null || value === undefined ? '' : String(value);
  }
  if (typeof column === 'string') {
    const value = row[column];
    return value === null || value === undefined ? '' : String(value);
  }
  if (column && typeof column === 'object') {
    if (typeof column.getText === 'function') {
      const value = column.getText(row);
      return value === null || value === undefined ? '' : String(value);
    }
    const key = column.key;
    if (typeof key === 'string') {
      const value = row[key];
      return value === null || value === undefined ? '' : String(value);
    }
  }
  return '';
}

function rowSearchText(row, columns) {
  if (Array.isArray(columns) && columns.length > 0) {
    return columns.map((column) => searchable(cellText(row, column))).join(' ');
  }
  if (row && typeof row === 'object') {
    return Object.values(row)
      .filter((value) => typeof value === 'string' || typeof value === 'number')
      .map(searchable)
      .join(' ');
  }
  return searchable(row);
}

/**
 * Search only the rows already loaded on the page. A blank query returns the
 * rows unchanged; matching is case-insensitive across the supplied columns (or
 * every flat value when no columns are given). This is never a server search
 * and the UI must label it "Search loaded rows".
 */
export function filterLoadedRows(rows, query, { columns, getText } = {}) {
  if (!Array.isArray(rows)) return [];
  const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!needle) return [...rows];
  const useGetter = typeof getText === 'function';
  return rows.filter((row) => {
    const haystack = useGetter
      ? searchable(getText(row))
      : rowSearchText(row, columns);
    return haystack.includes(needle);
  });
}

/**
 * Presentation window over loaded rows (default 20 visible). It never drops
 * records: `total` is the full loaded count and the page is clamped to the
 * available range. Range bounds are 1-based inclusive like pageInfo.
 */
export function visibleWindow(rows, page = 0, size = VISIBLE_ROWS) {
  const list = Array.isArray(rows) ? rows : [];
  const requested = Number(size);
  const pageSize = Number.isInteger(requested) && requested > 0 && requested <= 500 ? requested : VISIBLE_ROWS;
  const total = list.length;
  const pages = total === 0 ? 0 : Math.ceil(total / pageSize);
  let current = normalizePage(page);
  if (pages > 0 && current >= pages) current = pages - 1;
  if (pages === 0) current = 0;
  const start = current * pageSize;
  const end = Math.min(total, start + pageSize);
  return {
    rows: list.slice(start, end),
    page: current,
    pageSize,
    total,
    pages,
    rangeStart: total ? start + 1 : 0,
    rangeEnd: total ? end : 0,
    hasPrev: current > 0,
    hasNext: current + 1 < pages,
  };
}

/**
 * Accessible name helper for a row drill control. Pages supply an identifier
 * getter; it falls back to the configured label without inventing an id.
 */
export function drillName(label, row, identifier) {
  const base = typeof label === 'string' && label.trim() ? label.trim() : 'Open details';
  if (typeof identifier === 'function') {
    const id = identifier(row);
    if (id !== null && id !== undefined && String(id).trim() !== '') return `${base}: ${String(id).trim()}`;
  }
  return base;
}

// AUD-20: the search looks through the rows on the screen, so it says how many of the selection those are.
export function searchScopeText(active, info, count = String) {
  if (active.status !== 'ready') return 'Searches the rows on this page.';
  const shown = active.rows.length;
  const all = info.totalKnown ? info.total : (info.hasNext || info.hasPrev ? null : shown);
  if (all === null) return `Searches only the ${count(shown)} rows on this page, not the other pages.`;
  if (all > shown) return `Searches only the ${count(shown)} rows on this page, not all ${count(all)}.`;
  return shown === 1 ? 'Searches the one row.' : `Searches all ${count(shown)} rows.`;
}
