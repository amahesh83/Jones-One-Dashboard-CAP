// Pure sorting helpers for report tables whose rows are already loaded in the
// browser. Amounts stay exact signed decimal text and counts stay exact
// integers: nothing is converted to a JavaScript number here. Nulls and blank
// values always sort last, whichever direction is chosen. No DOM or React, so
// Node unit tests can import this file directly.

export const DIRECTIONS = Object.freeze(['asc', 'desc']);

function isBlank(value) {
  return value === null || value === undefined
    || (typeof value === 'string' && value.trim() === '');
}

export function sortValue(field, direction = 'asc') {
  return `${field}:${direction === 'desc' ? 'desc' : 'asc'}`;
}

// Parse a SortByControl select value back to an allow-listed { field, direction }.
export function parseSortValue(value, options = [], fallback = null) {
  const list = Array.isArray(options) ? options : [];
  const match = list.find((option) => sortValue(option?.field, option?.direction) === value);
  if (match) return { field: match.field, direction: match.direction === 'desc' ? 'desc' : 'asc' };
  if (fallback && typeof fallback.field === 'string') {
    return { field: fallback.field, direction: fallback.direction === 'desc' ? 'desc' : 'asc' };
  }
  return { field: null, direction: 'asc' };
}

function normalizeDecimalString(value) {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null;
  if (typeof value === 'string') return value.trim();
  return null;
}

function parseDecimal(value) {
  const text = normalizeDecimalString(value);
  if (text === null) return null;
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return null;
  const fraction = match[3] ?? '';
  const whole = BigInt(match[2].replace(/^0+(?=\d)/, ''));
  const zero = whole === 0n && /^0*$/.test(fraction);
  return {
    negative: match[1] === '-' && !zero,
    whole,
    fraction: fraction.replace(/0+$/, ''),
  };
}

function compareMagnitude(left, right) {
  if (left.whole !== right.whole) return left.whole < right.whole ? -1 : 1;
  const length = Math.max(left.fraction.length, right.fraction.length);
  if (length === 0) return 0;
  const leftDigits = left.fraction.padEnd(length, '0');
  const rightDigits = right.fraction.padEnd(length, '0');
  return leftDigits === rightDigits ? 0 : (leftDigits < rightDigits ? -1 : 1);
}

export function compareDecimalText(left, right) {
  const a = parseDecimal(left);
  const b = parseDecimal(right);
  if (!a || !b) return compareText(left, right);
  if (a.negative !== b.negative) return a.negative ? -1 : 1;
  const magnitude = compareMagnitude(a, b);
  if (magnitude === 0) return 0;
  return a.negative ? -magnitude : magnitude;
}

function parseInteger(value) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') return Number.isInteger(value) ? BigInt(value) : null;
  if (typeof value === 'string' && /^[+-]?\d+$/.test(value.trim())) return BigInt(value.trim());
  return null;
}

export function compareInteger(left, right) {
  const a = parseInteger(left);
  const b = parseInteger(right);
  if (a === null || b === null) return compareText(left, right);
  return a === b ? 0 : (a < b ? -1 : 1);
}

export function compareText(left, right) {
  return String(left).localeCompare(String(right), 'en', { numeric: true });
}

function isoDateString(value) {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString();
  return typeof value === 'string' ? value : null;
}

export function compareIsoDate(left, right) {
  const a = isoDateString(left);
  const b = isoDateString(right);
  if (a === null || b === null) return compareText(left, right);
  return a === b ? 0 : (a < b ? -1 : 1);
}

function compareTyped(type, left, right) {
  if (type === 'amount') return compareDecimalText(left, right);
  if (type === 'numeric' || type === 'integer' || type === 'count') return compareInteger(left, right);
  if (type === 'date') return compareIsoDate(left, right);
  return compareText(left, right);
}

function typeOf(fieldTypes, field) {
  if (!fieldTypes || typeof fieldTypes !== 'object') return 'text';
  return fieldTypes[field] ?? 'text';
}

function normalizeTieBreakers(tieBreakers) {
  const list = Array.isArray(tieBreakers) ? tieBreakers : [];
  return list.map((tie) => {
    if (typeof tie === 'string') return { field: tie, direction: 'asc' };
    if (tie && typeof tie.field === 'string') {
      return { field: tie.field, direction: tie.direction === 'desc' ? 'desc' : 'asc' };
    }
    return null;
  }).filter(Boolean);
}

// Stable sort. The primary sort is { field, direction }; tieBreakers can be
// field names or { field, direction } objects. Missing fields and blank values
// sort after every real value, in both ascending and descending directions.
export function sortRows(rows, sort, fieldTypes = {}, tieBreakers = []) {
  const source = Array.isArray(rows) ? rows : [];
  const primary = sort && typeof sort.field === 'string' && sort.field !== ''
    ? { field: sort.field, direction: sort.direction === 'desc' ? 'desc' : 'asc' }
    : null;
  if (!primary) return source.slice();
  const keys = [primary, ...normalizeTieBreakers(tieBreakers)];
  return source
    .map((row, index) => ({ row, index }))
    .sort((left, right) => {
      for (const key of keys) {
        const a = left.row?.[key.field];
        const b = right.row?.[key.field];
        const aBlank = isBlank(a);
        const bBlank = isBlank(b);
        if (aBlank || bBlank) {
          if (aBlank && bBlank) continue;
          return aBlank ? 1 : -1;
        }
        const compared = compareTyped(typeOf(fieldTypes, key.field), a, b);
        if (compared !== 0) return key.direction === 'desc' ? -compared : compared;
      }
      return left.index - right.index;
    })
    .map(({ row }) => row);
}

// Build an allow-listed OData $orderby clause. Unknown fields return ''. Ties
// are always ascending and listed once.
export function serverOrderBy(sort, allowed = [], tieBreakers = []) {
  const fields = Array.isArray(allowed) ? allowed : Object.keys(allowed ?? {});
  if (!sort || typeof sort.field !== 'string' || !fields.includes(sort.field)) return '';
  const direction = sort.direction === 'desc' ? 'desc' : 'asc';
  const parts = [`${sort.field}${direction === 'desc' ? ' desc' : ''}`];
  const seen = new Set([sort.field]);
  for (const tie of Array.isArray(tieBreakers) ? tieBreakers : []) {
    const field = typeof tie === 'string' ? tie : tie?.field;
    const tieDirection = typeof tie === 'object' && tie?.direction === 'desc' ? 'desc' : 'asc';
    if (typeof field !== 'string' || !fields.includes(field) || seen.has(field)) continue;
    seen.add(field);
    parts.push(`${field}${tieDirection === 'desc' ? ' desc' : ''}`);
  }
  return parts.join(',');
}
