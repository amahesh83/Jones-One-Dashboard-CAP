// Pure display sorting helpers for the supplier reports and area charts.
//
// Sorting only changes the order of rows already returned by a service; it never edits a
// returned amount, count, label or coverage. Counts are compared as exact integers (BigInt),
// decimal amounts as exact signed decimals (BigInt across differing scales), text with
// numeric-aware localeCompare and ISO dates as strings. Blank, null and unrecognised values
// stay last in both directions. No React or DOM dependency so Node tests can import this.
const INTEGER_PATTERN = /^[+-]?\d+$/;
const DECIMAL_PATTERN = /^([+-]?)(\d+)(?:\.(\d+))?$/;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/;

// Normalise a sort request to { field, direction } (asc unless direction is exactly 'desc').
// A plain field string is treated as ascending; anything without a field returns null.
export function normalizeSort(sort) {
  if (typeof sort === 'string' && sort) return { field: sort, direction: 'asc' };
  if (!sort || typeof sort.field !== 'string' || !sort.field) return null;
  return { field: sort.field, direction: sort.direction === 'desc' ? 'desc' : 'asc' };
}

function parseInteger(value) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) ? BigInt(value) : null;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!INTEGER_PATTERN.test(trimmed)) return null;
  return BigInt(trimmed);
}

function parseDecimal(value) {
  let text;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    text = String(value);
  } else if (typeof value === 'string') {
    text = value.trim();
  } else {
    return null;
  }
  const match = DECIMAL_PATTERN.exec(text);
  if (!match) return null;
  const fraction = match[3] ?? '';
  return {
    negative: match[1] === '-' && /[1-9]/.test(match[2] + fraction),
    magnitude: BigInt(`${match[2]}${fraction}`),
    scale: fraction.length,
  };
}

function compareDecimals(left, right) {
  const scale = Math.max(left.scale, right.scale);
  const leftMagnitude = left.magnitude * 10n ** BigInt(scale - left.scale);
  const rightMagnitude = right.magnitude * 10n ** BigInt(scale - right.scale);
  const leftValue = left.negative ? -leftMagnitude : leftMagnitude;
  const rightValue = right.negative ? -rightMagnitude : rightMagnitude;
  if (leftValue < rightValue) return -1;
  if (leftValue > rightValue) return 1;
  return 0;
}

function parseIsoDate(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const match = ISO_DATE_PATTERN.exec(trimmed);
  if (!match) return null;
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return trimmed;
}

function compareText(left, right) {
  const result = String(left).localeCompare(String(right), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
  return result < 0 ? -1 : result > 0 ? 1 : 0;
}

// Parse a raw value for its declared field type. Null, undefined, blank strings and values
// that do not match the declared type are "unknown" and sort last.
function parseValue(value, type) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  if (type === 'integer') return parseInteger(value);
  if (type === 'decimal') return parseDecimal(value);
  if (type === 'date') return parseIsoDate(value);
  if (type === 'text') return String(value);
  return null;
}

function compareParsed(left, right, type) {
  if (type === 'integer') {
    if (left < right) return -1;
    if (left > right) return 1;
    return 0;
  }
  if (type === 'decimal') return compareDecimals(left, right);
  if (type === 'date') {
    if (left < right) return -1;
    if (left > right) return 1;
    return 0;
  }
  if (type === 'text') return compareText(left, right);
  return 0;
}

// Return a new array ordered by `sort` ({ field, direction }). fieldTypes maps each sortable
// field to 'integer' | 'decimal' | 'text' | 'date'. Tie breakers run ascending in order
// (strings or { field, direction }); unrelated fields are ignored. Unknown values sort last
// whichever direction is chosen. An unknown primary field returns the original order.
export function sortRecords(rows, sort, fieldTypes = {}, tieBreakers = []) {
  const list = Array.isArray(rows) ? rows.slice() : [];
  const primary = normalizeSort(sort);
  if (!primary) return list;
  const types = fieldTypes && typeof fieldTypes === 'object' ? fieldTypes : {};
  if (!types[primary.field]) return list;
  const rules = [primary];
  if (Array.isArray(tieBreakers)) {
    for (const breaker of tieBreakers) {
      const normalized = normalizeSort(breaker);
      if (normalized && types[normalized.field]) rules.push(normalized);
    }
  }
  const decorated = list.map((row, index) => ({ row, index }));
  decorated.sort((leftEntry, rightEntry) => {
    for (const rule of rules) {
      const type = types[rule.field];
      const leftValue = parseValue(leftEntry.row?.[rule.field], type);
      const rightValue = parseValue(rightEntry.row?.[rule.field], type);
      if (leftValue === null && rightValue === null) continue;
      if (leftValue === null) return 1;
      if (rightValue === null) return -1;
      const compared = compareParsed(leftValue, rightValue, type);
      if (compared !== 0) return rule.direction === 'desc' ? -compared : compared;
    }
    return leftEntry.index - rightEntry.index;
  });
  return decorated.map((entry) => entry.row);
}
