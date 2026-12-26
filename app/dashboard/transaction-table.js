// Shared transaction table standard (owner brief section B, slice S1).
//
// Pure helpers only: no React, DOM, fetch or browser globals, so Node tests
// can import this file directly. The React component lives in
// transaction-table.jsx and the scoped CSS in transaction-table-styles.js.
//
// Parent contract for waves 2-4 (also documented at the top of the component):
//   - Report pages own their typed, allow-listed filters and the server query.
//     They pass the applied filter/scope/version identity as source.key; when
//     that key changes the component starts again at the first page and drops
//     any marker stack. Filters are never applied to the rows on this page.
//   - sortSpec.allowed lists the server-sortable fields. sortSpec.keyFields is
//     REQUIRED and lists the complete stable row key (for example company,
//     document and line). Every key field must be in allowed; the helper always
//     appends the full key as ascending tie-breaks, and throws when it is
//     missing or incomplete. That keeps marker/offset pages stable when the
//     primary sort has equal values.
//   - buildTransactionQuery returns the only request shape passed to
//     source.load: { mode, page, pageSize, offset, marker, sort, orderBy,
//     search }. offset mode uses page * pageSize; marker mode sends the saved
//     server marker for the current page (empty for page 0) and the component
//     follows answer.nextMarker, never the row count, to decide Next.
//   - source.load resolves { rows, total?, nextMarker?, notice?, unpublished? }.
//     total is the server count for the whole filtered population; null/absent
//     is shown honestly as unavailable and never invented. unpublished marks
//     "not published" distinct from empty; notice carries a page-owned message
//     such as held/waiting. Rows are rendered in the server's order exactly as
//     returned - no browser fetch-all, sorting or filtering.
//   - Column specs: default business columns (10-12) omit `optional`; extra
//     authorized fields set `optional: true` and start hidden in the picker.
//     `required: true` keeps an identity column visible. Amount columns set
//     `amount: true` (or kind: 'amount') plus `currency: 'EUR'` / a function or
//     `currencyField`; values are exact decimal strings formatted through
//     number-format.js (ISO code visible, no Number/locale mangling).
import { formatNumber } from './number-format.js';
import { normalizeNumberPreferences } from './preferences.js';
import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  markerPageInfo,
  normalizePage,
  normalizePageSize,
  normalizeSort,
  orderByClause,
  pageInfo,
  parseCount,
} from './report-rows.js';

export { DEFAULT_PAGE_SIZE, PAGE_SIZES };

export const DEFAULT_COLUMN_MIN = 10;
export const DEFAULT_COLUMN_MAX = 12;
export const PAGING_MODES = Object.freeze(['offset', 'marker']);

const ISO_PATTERN = /^[A-Z]{3}$/;

export function normalizePagingMode(value) {
  if (value === undefined || value === null || value === '') return 'offset';
  if (value === 'offset' || value === 'marker') return value;
  throw new Error(`Transaction table paging mode must be "offset" or "marker", got "${String(value)}".`);
}

// The complete stable row key is mandatory: a primary sort alone can tie and
// make marker or offset pages overlap or skip rows. All key fields must also be
// sortable so the server can receive them in $orderby.
export function transactionKeyFields(sortSpec = {}) {
  const allowed = Array.isArray(sortSpec?.allowed) ? sortSpec.allowed : [];
  const keyFields = Array.isArray(sortSpec?.keyFields) ? sortSpec.keyFields : [];
  if (keyFields.length === 0) {
    throw new Error('Transaction table sortSpec.keyFields must list the complete stable key.');
  }
  const seen = new Set();
  const result = [];
  for (const field of keyFields) {
    if (typeof field !== 'string' || !field.trim()) {
      throw new Error('Transaction table keyFields must be non-empty field names.');
    }
    if (seen.has(field)) {
      throw new Error(`Transaction table keyFields repeats "${field}".`);
    }
    if (!allowed.includes(field)) {
      throw new Error(`Stable key field "${field}" must be in sortSpec.allowed.`);
    }
    seen.add(field);
    result.push(field);
  }
  return result;
}

// Server $orderby with the allow-listed primary sort and every complete-key
// field appended as an ascending tie-break (once). Throws on an incomplete key
// or a missing sort field, so a misconfigured report fails in tests and at
// render instead of paging on an unstable order.
export function transactionOrderBy(sort, sortSpec = {}) {
  const keyFields = transactionKeyFields(sortSpec);
  const allowed = Array.isArray(sortSpec?.allowed) ? sortSpec.allowed : [];
  const active = normalizeSort(sort, sortSpec);
  if (!active.field || !allowed.includes(active.field)) {
    throw new Error('Transaction table needs an allow-listed sort field.');
  }
  const extraTies = Array.isArray(sortSpec?.tieBreakers) ? sortSpec.tieBreakers : [];
  const tieBreakers = [...new Set([...keyFields, ...extraTies])]
    .filter((field) => field !== active.field && allowed.includes(field));
  const clause = orderByClause(active, { ...sortSpec, tieBreakers });
  const terms = clause.split(',').map((term) => term.trim().split(/\s+/)[0]).filter(Boolean);
  for (const field of keyFields) {
    if (!terms.includes(field)) {
      throw new Error(`Transaction table orderBy must include stable key field "${field}".`);
    }
  }
  return clause;
}

export function transactionSortSummary(sort, sortSpec = {}, columns = []) {
  const keyFields = transactionKeyFields(sortSpec);
  const active = normalizeSort(sort, sortSpec);
  // Validate the primary sort and order clause too.
  transactionOrderBy(active, sortSpec);
  const list = Array.isArray(columns) ? columns : [];
  const labelFor = (key) => {
    const fromSpec = sortSpec?.labels?.[key];
    if (typeof fromSpec === 'string' && fromSpec) return fromSpec;
    const found = list.find((column) => (typeof column === 'string' ? column : column?.key) === key);
    if (found && typeof found === 'object' && typeof found.label === 'string' && found.label) return found.label;
    return key;
  };
  const tieFields = keyFields.filter((field) => field !== active.field);
  const ties = tieFields.length ? tieFields.map(labelFor).join(', ') : 'the complete key';
  return `Sorted by ${labelFor(active.field)}, ${active.direction === 'desc' ? 'descending' : 'ascending'}; ties broken by ${ties}.`;
}

// Build the normalized server request for one page. The component calls
// source.load with exactly this shape (plus the AbortSignal). Search is only
// trimmed and passed on; it is never matched against the loaded rows here.
export function buildTransactionQuery({
  sort = null,
  sortSpec = {},
  search = '',
  page = 0,
  pageSize = DEFAULT_PAGE_SIZE,
  marker = '',
  mode = 'offset',
} = {}) {
  const pagingMode = normalizePagingMode(mode);
  const size = normalizePageSize(pageSize);
  const currentPage = normalizePage(page);
  const activeSort = normalizeSort(sort, sortSpec);
  const orderBy = transactionOrderBy(activeSort, sortSpec);
  const cleanSearch = typeof search === 'string' ? search.trim() : '';
  return {
    mode: pagingMode,
    page: currentPage,
    pageSize: size,
    offset: currentPage * size,
    marker: pagingMode === 'marker' && typeof marker === 'string' ? marker : '',
    sort: activeSort,
    orderBy,
    search: cleanSearch,
  };
}

// Page maths for both parent contracts. Offset mode uses total (when the
// server returned a truthful count) or the full-page hint; marker mode takes
// hasNext from the server's nextMarker, never from the count.
export function transactionPageInfo({
  mode = 'offset',
  page = 0,
  pageSize = DEFAULT_PAGE_SIZE,
  rowCount = 0,
  total = null,
  nextMarker = '',
  more,
} = {}) {
  const pagingMode = normalizePagingMode(mode);
  const size = normalizePageSize(pageSize);
  const current = normalizePage(page);
  const rows = Number.isInteger(rowCount) && rowCount > 0 ? rowCount : 0;
  const count = parseCount(total);
  const fullPageHint = more === undefined ? rows === size : Boolean(more);
  const measured = { page: current, pageSize: size, rowCount: rows, total: count, more: fullPageHint };
  return pagingMode === 'marker'
    ? markerPageInfo({ ...measured, nextMarker: typeof nextMarker === 'string' ? nextMarker : '' })
    : pageInfo(measured);
}

// Human labels for the pager. Never invents a total when the service sent none.
export function transactionPagingLabels(info, { formatCount } = {}) {
  const formatter = typeof formatCount === 'function' ? formatCount : (value) => String(value);
  const num = (value) => {
    const formatted = formatter(value);
    if (typeof formatted === 'string' && formatted) return formatted;
    if (formatted && typeof formatted === 'object' && typeof formatted.text === 'string') return formatted.text;
    return String(value);
  };
  if (info.totalKnown) {
    const countText = info.total === 0
      ? '0 rows in this selection.'
      : `Showing ${num(info.rangeStart)}–${num(info.rangeEnd)} of ${num(info.total)} rows`;
    return {
      countText,
      pageText: `Page ${info.page + 1} of ${Math.max(1, info.totalPages)}`,
    };
  }
  const countText = info.rowCount === 0
    ? `No rows on page ${info.page + 1}`
    : `Showing ${num(info.rowCount)} row${info.rowCount === 1 ? '' : 's'} on page ${info.page + 1}; total row count unavailable`;
  return { countText, pageText: `Page ${info.page + 1}` };
}

// --- Column picker model ---------------------------------------------------

function normalizeColumn(column) {
  const source = typeof column === 'string' ? { key: column, label: column } : column;
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw new Error('Transaction table column must be a field name or a column object.');
  }
  if (typeof source.key !== 'string' || !source.key.trim()) {
    throw new Error('Transaction table column needs a non-empty key.');
  }
  const key = source.key;
  const label = typeof source.label === 'string' && source.label.trim() ? source.label : key;
  const optional = source.optional === true || source.defaultHidden === true;
  const required = source.required === true;
  if (optional && required) {
    throw new Error(`Transaction table column "${key}" cannot be both optional and required.`);
  }
  return { ...source, key, label, optional, required };
}

export function columnPlan(columns) {
  if (!Array.isArray(columns) || columns.length === 0) {
    throw new Error('Transaction table needs at least one column.');
  }
  const seen = new Set();
  const list = columns.map((column) => {
    const normalized = normalizeColumn(column);
    if (seen.has(normalized.key)) {
      throw new Error(`Transaction table columns repeat "${normalized.key}".`);
    }
    seen.add(normalized.key);
    return normalized;
  });
  const defaults = list.filter((column) => !column.optional).map((column) => column.key);
  const optional = list.filter((column) => column.optional).map((column) => column.key);
  if (defaults.length === 0) {
    throw new Error('Transaction table needs at least one default (non-optional) column.');
  }
  return {
    columns: list,
    defaults,
    optional,
    defaultCount: defaults.length,
    optionalCount: optional.length,
  };
}

export function validateDefaultColumns(columns, {
  minDefaults = DEFAULT_COLUMN_MIN,
  maxDefaults = DEFAULT_COLUMN_MAX,
} = {}) {
  const plan = columnPlan(columns);
  const errors = [];
  if (plan.defaultCount < minDefaults || plan.defaultCount > maxDefaults) {
    errors.push(`Default columns must be between ${minDefaults} and ${maxDefaults}; got ${plan.defaultCount}.`);
  }
  return {
    ok: errors.length === 0,
    defaultCount: plan.defaultCount,
    optionalCount: plan.optionalCount,
    errors,
  };
}

export function resetColumnSelection(columns) {
  return columnPlan(columns).defaults.slice();
}

// Resolve a saved/picked key selection against the current column spec: valid
// keys only, original column order, required columns always present, and an
// empty selection falls back to the defaults.
export function resolveColumnSelection(columns, selected) {
  const plan = columnPlan(columns);
  const keys = selected === undefined || selected === null
    ? plan.defaults
    : (selected instanceof Set ? [...selected] : (Array.isArray(selected) ? selected : []));
  const validKeys = new Set(plan.columns.map((column) => column.key));
  const chosen = new Set(keys.filter((key) => typeof key === 'string' && validKeys.has(key)));
  if (chosen.size === 0) {
    for (const key of plan.defaults) chosen.add(key);
  }
  for (const column of plan.columns) {
    if (column.required) chosen.add(column.key);
  }
  return plan.columns.filter((column) => chosen.has(column.key));
}

export function toggleColumnSelection(columns, selected, key) {
  const plan = columnPlan(columns);
  const visible = new Set(resolveColumnSelection(columns, selected).map((column) => column.key));
  const column = plan.columns.find((item) => item.key === key);
  if (!column || column.required) {
    return plan.columns.filter((item) => visible.has(item.key)).map((item) => item.key);
  }
  if (visible.has(key)) {
    if (visible.size <= 1) return plan.columns.filter((item) => visible.has(item.key)).map((item) => item.key);
    visible.delete(key);
  } else {
    visible.add(key);
  }
  return plan.columns.filter((item) => visible.has(item.key)).map((item) => item.key);
}

// --- Exact amount cells ----------------------------------------------------

function normalizeIso(value) {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return ISO_PATTERN.test(code) ? code : null;
}

export function currencyForColumn(column, row) {
  if (!column || typeof column !== 'object') return null;
  if (typeof column.currencyField === 'string' && column.currencyField) {
    return row ? row[column.currencyField] : null;
  }
  if (typeof column.currency === 'function') return column.currency(row);
  if (typeof column.currency === 'string') return column.currency;
  return null;
}

export function columnCellValue(column, row) {
  if (!column || typeof column !== 'object') return undefined;
  if (typeof column.getValue === 'function') return column.getValue(row);
  const field = typeof column.valueField === 'string' && column.valueField ? column.valueField : column.key;
  return field && row ? row[field] : undefined;
}

// Exact monetary cell through number-format.js: ISO currency is required and
// displayed, grouping/decimal places respect user preferences (default two
// decimals and thousands separator), and the exact source stays on the result
// for title/accessible text. Missing values/currencies are never shown as zero.
export function formatTransactionAmount(value, { iso, preferences } = {}) {
  const code = normalizeIso(iso);
  if (!code) {
    return {
      ok: false,
      status: value === null || value === undefined || value === '' ? 'null' : 'invalid-currency',
      text: null,
      display: 'Not available',
      exactText: null,
      sourceValue: typeof value === 'string' ? value : null,
      iso: null,
      title: 'ISO currency code missing; amount not shown.',
      accessibleText: 'Amount not available: ISO currency code missing.',
      reason: 'ISO currency code missing.',
      residualNonZero: false,
      compactApplied: false,
    };
  }
  const prefs = normalizeNumberPreferences(preferences);
  const result = formatNumber(value, {
    role: 'amount',
    iso: code,
    grouping: prefs.grouping,
    decimalPlaces: prefs.decimalPlaces,
    display: prefs.display,
    currencyDisplay: 'iso-before',
    negativeStyle: prefs.negativeStyle,
  });
  if (!result.ok) {
    return {
      ok: false,
      status: result.status,
      text: null,
      display: 'Not available',
      exactText: null,
      sourceValue: result.sourceValue ?? null,
      iso: code,
      title: result.reason ?? 'Amount not available.',
      accessibleText: 'Amount not available.',
      reason: result.reason ?? null,
      residualNonZero: false,
      compactApplied: false,
    };
  }
  return {
    ok: true,
    status: result.status,
    text: result.text,
    display: result.text,
    exactText: result.exactText ?? result.fullText ?? result.text,
    sourceValue: result.sourceValue,
    iso: code,
    title: `Exact value: ${result.fullText ?? result.sourceValue}`,
    accessibleText: result.accessibleText ?? result.text,
    reason: null,
    residualNonZero: Boolean(result.residualNonZero),
    compactApplied: Boolean(result.compactApplied),
  };
}
