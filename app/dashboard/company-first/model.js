// Pure helpers for the Company First presentation library.
//
// No React, no DOM and no browser globals, so node:test imports this file
// directly. Money is always an exact decimal string from the service; values
// are compared and turned into chart coordinates with BigInt only and are
// never parsed through Number. Number is used only for bounded layout
// coordinates (0..100 percentages) after BigInt ratio work. Display formatting
// is injected by the caller (formatValue / formatExact); the default keeps the
// source string verbatim.

import { parseExactDecimal } from '../contracts.js';
import { datedText } from '../date-format.js';

export const COMPANY_FIRST_STATES = Object.freeze([
  'loading', 'empty', 'unpublished', 'error', 'denied', 'unsupported',
  'ready', 'partial', 'stale', 'truncated',
]);

const STATE_SET = new Set(COMPANY_FIRST_STATES);

export function normalizeState(state) {
  return typeof state === 'string' && STATE_SET.has(state) ? state : null;
}

export function isKnownState(state) {
  return normalizeState(state) !== null;
}

// Merge a state class with caller classes without duplicates. Unknown states
// fall back to the unsupported presentation so a malformed cell never looks
// like a ready value.
export function stateClass(state, extra = '') {
  const normalized = normalizeState(state) ?? 'unsupported';
  const classes = ['cf-state', `cf-state-${normalized}`, `cf-${normalized}`];
  for (const token of String(extra ?? '').split(/\s+/)) {
    if (token && !classes.includes(token)) classes.push(token);
  }
  return classes.join(' ');
}

export function defaultFormatValue(value) {
  return value === null || value === undefined ? '' : String(value);
}

// Normalise a formatter result. Formatters may return display text directly or
// a structured result { text, isoIncluded } so callers can avoid adding an ISO
// code twice.
export function formatterResult(result) {
  if (result && typeof result === 'object') {
    const raw = result.text ?? result.display ?? result.value ?? '';
    return {
      text: raw === null || raw === undefined ? '' : String(raw),
      isoIncluded: typeof result.isoIncluded === 'boolean' ? result.isoIncluded : undefined,
    };
  }
  return {
    text: result === null || result === undefined ? '' : String(result),
    isoIncluded: undefined,
  };
}

// True only when `iso` appears as its own code token in display text; a
// substring such as "EURO" or another currency does not count as shown.
export function isoTokenShown(text, iso) {
  const code = typeof iso === 'string' ? iso.trim().toUpperCase() : '';
  if (!code || typeof text !== 'string' || !text) return false;
  const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Z0-9])${escaped}(?![A-Z0-9])`).test(text.toUpperCase());
}

// Resolve one formatted value and whether ISO is already present. `display`
// always contains the ISO at most once; `isoIncluded` tells aria builders
// whether the formatter text itself already showed it. Explicit isoIncluded
// metadata (from the formatter result or caller) is honoured first.
export function formatterIso(result, iso, { isoIncluded } = {}) {
  const parsed = formatterResult(result);
  const code = typeof iso === 'string' ? iso.trim().toUpperCase() : '';
  if (!code) {
    return { text: parsed.text, display: parsed.text, iso: '', isoIncluded: false };
  }
  const flag = parsed.isoIncluded ?? isoIncluded;
  const included = flag === true ? true : isoTokenShown(parsed.text, code);
  return {
    text: parsed.text,
    iso: code,
    isoIncluded: included,
    display: included ? parsed.text : (parsed.text ? `${parsed.text} ${code}` : code),
  };
}

export function formattedWithIso(result, iso, options = {}) {
  return formatterIso(result, iso, options).display;
}

// Roving tabindex helper: one chart point is a tab stop; arrows/Home/End move
// focus and selection among the remaining points.
export function rovingTabIndex(key, activeKey) {
  if (activeKey === null || activeKey === undefined) return -1;
  return String(key) === String(activeKey) ? 0 : -1;
}

// --- Exact decimal helpers (BigInt only) ------------------------------------

export function decimalAtScale(value, scale) {
  const parsed = parseExactDecimal(value);
  if (!parsed || !Number.isInteger(scale) || scale < 0 || scale < parsed.scale) return null;
  const magnitude = parsed.magnitude * 10n ** BigInt(scale - parsed.scale);
  return parsed.negative ? -magnitude : magnitude;
}

export function isZeroDecimal(value) {
  const parsed = parseExactDecimal(value);
  return parsed !== null && parsed.magnitude === 0n;
}

export function isNegativeDecimal(value) {
  const parsed = parseExactDecimal(value);
  return parsed !== null && parsed.negative && parsed.magnitude !== 0n;
}

export function seriesScale(values) {
  let scale = 0;
  for (const value of Array.isArray(values) ? values : []) {
    const parsed = parseExactDecimal(value);
    if (parsed && parsed.scale > scale) scale = parsed.scale;
  }
  return scale;
}

export function formatScaled(value, scale, { trim = false } = {}) {
  if (typeof value !== 'bigint' || !Number.isInteger(scale) || scale < 0) {
    throw new TypeError('formatScaled expects a BigInt and a non-negative integer scale');
  }
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString();
  let whole = digits;
  let fraction = '';
  if (scale > 0) {
    const padded = digits.padStart(scale + 1, '0');
    whole = padded.slice(0, padded.length - scale);
    fraction = padded.slice(padded.length - scale);
    if (trim) fraction = fraction.replace(/0+$/, '');
  }
  const sign = negative ? '-' : '';
  return fraction ? `${sign}${whole}.${fraction}` : `${sign}${whole}`;
}

function roundHalfUp(numerator, denominator) {
  if (denominator <= 0n) throw new RangeError('denominator must be positive');
  return (numerator * 2n + denominator) / (denominator * 2n);
}

// Compact axis label with one decimal at k/m/b/t, BigInt half-up only.
// Values below 1,000 round to a whole number. Never used for displayed data
// values, exact amounts or accessible labels.
export function compactTickLabel(label) {
  const parsed = parseExactDecimal(typeof label === 'string' ? label.trim() : '');
  if (!parsed) return '';
  if (parsed.magnitude === 0n) return '0';
  const baseScale = 10n ** BigInt(parsed.scale);
  const sign = parsed.negative ? '-' : '';
  if (parsed.magnitude < 1000n * baseScale) {
    return `${sign}${roundHalfUp(parsed.magnitude, baseScale)}`;
  }
  const suffixes = ['', 'k', 'm', 'b', 't'];
  let index = 1;
  let divisor = 1000n;
  while (index < suffixes.length - 1 && parsed.magnitude >= divisor * 1000n * baseScale) {
    divisor *= 1000n;
    index += 1;
  }
  let tenths = (parsed.magnitude * 10n * 2n + divisor * baseScale) / (2n * divisor * baseScale);
  while (tenths >= 10000n && index < suffixes.length - 1) {
    index += 1;
    divisor *= 1000n;
    tenths = (parsed.magnitude * 10n * 2n + divisor * baseScale) / (2n * divisor * baseScale);
  }
  return `${sign}${tenths / 10n}.${tenths % 10n}${suffixes[index]}`;
}

// --- Trend geometry ----------------------------------------------------------

function toPercent(hundredths) {
  return Number(hundredths) / 100;
}

function trendDomain(rows, valueKey = 'value') {
  const scale = seriesScale(rows.map((row) => row?.[valueKey]));
  let top = 0n;
  let bottom = 0n;
  for (const row of rows) {
    const magnitude = decimalAtScale(row?.[valueKey], scale);
    if (magnitude === null) continue;
    if (magnitude > top) top = magnitude;
    if (magnitude < bottom) bottom = magnitude;
  }
  if (top === 0n && bottom === 0n) top = 10n ** BigInt(scale);
  else if (top === 0n && bottom < 0n) top = -bottom;
  return { scale, top, bottom };
}

function placeY(magnitude, domain, topPadH, bottomPadH) {
  const span = domain.top - domain.bottom;
  if (span === 0n) return 10000n - bottomPadH;
  const inner = 10000n - topPadH - bottomPadH;
  const fromTop = ((domain.top - magnitude) * 10000n) / span;
  return topPadH + (fromTop * inner) / 10000n;
}

function trendTicks(domain, topPadH = 600n, bottomPadH = 600n) {
  const { scale, top, bottom } = domain;
  const mid = (top + bottom) * 5n;
  const midScale = scale + 1;
  const entries = [
    { key: 'top', value: top, scale },
    { key: 'mid', value: mid, scale: midScale },
    { key: 'bottom', value: bottom, scale },
  ];
  let lastY = null;
  const unique = [];
  for (const entry of entries) {
    // The middle value carries one more decimal place, so the domain must too.
    const factor = 10n ** BigInt(entry.scale - scale);
    const y = toPercent(placeY(entry.value, { top: top * factor, bottom: bottom * factor }, topPadH, bottomPadH));
    if (lastY !== null && Math.abs(y - lastY) < 0.01) continue;
    lastY = y;
    unique.push({ key: entry.key, y, label: formatScaled(entry.value, entry.scale, { trim: true }) });
  }
  return unique;
}

export function trendGeometry(rows, { valueKey = 'value', topPad = 6, bottomPad = 6, leftPad = 4, rightPad = 4 } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const domain = trendDomain(list, valueKey);
  const topPadH = BigInt(Math.round(topPad * 100));
  const bottomPadH = BigInt(Math.round(bottomPad * 100));
  const leftPadH = BigInt(Math.round(leftPad * 100));
  const rightPadH = BigInt(Math.round(rightPad * 100));
  const innerX = 10000n - leftPadH - rightPadH;
  const count = list.length;
  const baselineH = placeY(0n, domain, topPadH, bottomPadH);
  const points = list.map((row, index) => {
    const xH = count <= 1
      ? 5000n
      : leftPadH + (BigInt(index) * innerX) / BigInt(count - 1);
    const magnitude = decimalAtScale(row?.[valueKey], domain.scale);
    const base = {
      key: row?.key ?? String(index),
      label: row?.label ?? '',
      index,
      value: typeof row?.[valueKey] === 'string' ? row[valueKey] : null,
      x: toPercent(xH),
    };
    if (magnitude === null) {
      return { ...base, hasValue: false, y: null, negative: false, zero: false };
    }
    return {
      ...base,
      hasValue: true,
      y: toPercent(placeY(magnitude, domain, topPadH, bottomPadH)),
      negative: magnitude < 0n,
      zero: magnitude === 0n,
    };
  });
  return { points, baselineY: toPercent(baselineH), ticks: trendTicks(domain, topPadH, bottomPadH), domain };
}

export function lineSegments(points) {
  const segments = [];
  let run = [];
  for (const point of Array.isArray(points) ? points : []) {
    if (point && point.hasValue && Number.isFinite(point.y)) {
      run.push({ x: point.x, y: point.y });
    } else if (run.length > 0) {
      segments.push(run);
      run = [];
    }
  }
  if (run.length > 0) segments.push(run);
  return segments.filter((segment) => segment.length > 1);
}

// X-axis label density: every label on wide plots or short series, every other
// label on narrow plots with many months (matches the reference), and fewer
// still when a month label would not fit its share of the width (AUD-38).
export function showXLabel(index, count, width) {
  if (count < 5) return true;
  // A "Jan 2026" label is about 52px; narrow plots keep a wider share for it.
  const narrow = width < 460;
  const fit = width > 0 ? Math.ceil((count * (narrow ? 60 : 50)) / width) : 1;
  return index % Math.max(narrow ? 2 : 1, fit) === 0;
}

export function barGeometry(rows, { valueKey = 'value', topPad = 6, bottomPad = 6, leftPad = 4, rightPad = 4 } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const domain = trendDomain(list, valueKey);
  const topPadH = BigInt(Math.round(topPad * 100));
  const bottomPadH = BigInt(Math.round(bottomPad * 100));
  const leftPadH = BigInt(Math.round(leftPad * 100));
  const rightPadH = BigInt(Math.round(rightPad * 100));
  const innerX = 10000n - leftPadH - rightPadH;
  const count = list.length;
  const baselineH = placeY(0n, domain, topPadH, bottomPadH);
  const bars = list.map((row, index) => {
    const magnitude = decimalAtScale(row?.[valueKey], domain.scale);
    const centerH = count <= 0
      ? 5000n
      : leftPadH + (BigInt(2 * index + 1) * innerX) / BigInt(2 * count);
    const widthH = count <= 0 ? 0n : (innerX * 6n) / BigInt(10 * count);
    const base = {
      key: row?.key ?? String(index),
      label: row?.label ?? '',
      index,
      value: typeof row?.[valueKey] === 'string' ? row[valueKey] : null,
      x: toPercent(centerH),
      barLeft: toPercent(centerH - widthH / 2n),
      width: toPercent(widthH),
    };
    if (magnitude === null) {
      return { ...base, hasValue: false, top: null, height: null, negative: false, zero: false };
    }
    const yH = placeY(magnitude, domain, topPadH, bottomPadH);
    const topH = yH < baselineH ? yH : baselineH;
    const heightH = yH < baselineH ? baselineH - yH : yH - baselineH;
    return {
      ...base,
      hasValue: true,
      top: toPercent(topH),
      height: toPercent(heightH),
      negative: magnitude < 0n,
      zero: magnitude === 0n,
    };
  });
  return { bars, baselineY: toPercent(baselineH) };
}

export function seriesBars(rows, { valueKey = 'value' } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const scale = seriesScale(list.map((row) => row?.[valueKey]));
  let maxAbs = 0n;
  const magnitudes = list.map((row) => {
    const magnitude = decimalAtScale(row?.[valueKey], scale);
    if (magnitude === null) return null;
    const abs = magnitude < 0n ? -magnitude : magnitude;
    if (abs > maxAbs) maxAbs = abs;
    return magnitude;
  });
  return list.map((row, index) => {
    const magnitude = magnitudes[index];
    const base = {
      key: row?.key ?? String(index),
      label: row?.label ?? '',
      index,
      value: typeof row?.[valueKey] === 'string' ? row[valueKey] : null,
    };
    if (magnitude === null) {
      return { ...base, hasValue: false, fraction: null, negative: false, zero: false };
    }
    return {
      ...base,
      hasValue: true,
      fraction: maxAbs === 0n ? 0 : Number((absBig(magnitude) * 1000n) / maxAbs) / 10,
      negative: magnitude < 0n,
      zero: magnitude === 0n,
    };
  });
}

function absBig(value) {
  return value < 0n ? -value : value;
}

// --- Company order, search, sort and cells ----------------------------------

export function companyKey(row) {
  const code = row?.code ?? row?.id ?? row?.key;
  return typeof code === 'string' || typeof code === 'number' ? String(code) : '';
}

// Only an explicitly supplied permittedName is displayable. An unvetted
// `name` field is never used as a fallback; withheld names stay empty.
export function permittedCompanyName(row) {
  if (!row || typeof row !== 'object') return '';
  if (row.permittedName === null || row.nameWithheld === true) return '';
  return typeof row.permittedName === 'string' ? row.permittedName : '';
}

const AUTHORISED_FLAG_CLASS = /^cf-flag-[a-z0-9-]+$/;

// Flags are shown only when the caller supplies explicit authorised metadata
// in `flagClass` (for example from reliable country metadata). ISO, country
// and company code never infer a flag.
export function authorisedFlagClass(row) {
  if (!row || typeof row !== 'object') return '';
  const candidate = row.flagClass;
  return typeof candidate === 'string' && AUTHORISED_FLAG_CLASS.test(candidate) ? candidate : '';
}

export function companyIso(row) {
  for (const field of [row?.iso, row?.localISO, row?.currency]) {
    if (typeof field === 'string' && field.trim()) return field.trim().toUpperCase();
  }
  return '';
}

export function defaultCompanyCompare(left, right) {
  const nameA = (permittedCompanyName(left) || companyKey(left)).toLowerCase();
  const nameB = (permittedCompanyName(right) || companyKey(right)).toLowerCase();
  if (nameA !== nameB) return nameA < nameB ? -1 : 1;
  const codeA = companyKey(left).toLowerCase();
  const codeB = companyKey(right).toLowerCase();
  if (codeA !== codeB) return codeA < codeB ? -1 : 1;
  return 0;
}

export function orderCompanies(rows) {
  return (Array.isArray(rows) ? rows : []).slice().sort(defaultCompanyCompare);
}

export function matchesCompany(row, query) {
  const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!needle) return true;
  const fields = [companyKey(row), permittedCompanyName(row), companyIso(row)];
  return fields.some((field) => field && field.toLowerCase().includes(needle));
}

export function filterCompanies(rows, query) {
  return orderCompanies(rows).filter((row) => matchesCompany(row, query));
}

// AUD-66: until the reader chooses a column, companies with figures are listed first. The order is left alone
// while a figure is still being read, so rows move once, when the reading ends.
const FIGURE_STATES = new Set(['ready', 'partial', 'stale']);

export function figuresFirst(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const states = list.map((row) => Object.values(row?.cells ?? {}).map((cell) => cell?.state));
  if (states.some((of) => of.includes('loading'))) return list;
  const has = states.map((of) => of.some((state) => FIGURE_STATES.has(state)));
  return [...list.filter((_, index) => has[index]), ...list.filter((_, index) => !has[index])];
}

function parseCellValue(cell) {
  if (!cell || typeof cell !== 'object') return null;
  const raw = cell.value;
  if (typeof raw === 'string') {
    return { decimal: raw, iso: cell.iso ?? null, kind: cell.kind ?? null };
  }
  if (raw && typeof raw === 'object' && typeof raw.decimal === 'string') {
    return { decimal: raw.decimal, iso: raw.iso ?? cell.iso ?? null, kind: raw.kind ?? cell.kind ?? null };
  }
  if (typeof cell.decimal === 'string') {
    return { decimal: cell.decimal, iso: cell.iso ?? null, kind: cell.kind ?? null };
  }
  return null;
}

export function cellValue(cell) {
  const parsed = parseCellValue(cell);
  return parsed ? parsed.decimal : null;
}

export function cellIso(cell) {
  const parsed = parseCellValue(cell);
  return parsed?.iso ?? null;
}

export function normalizeCell(cell) {
  if (!cell || typeof cell !== 'object') {
    return { state: 'empty', value: null, iso: null, kind: null, reason: 'No value returned for this company.', source: null, hint: '' };
  }
  const state = normalizeState(cell.state) ?? 'unsupported';
  const parsed = parseCellValue(cell);
  const reason = typeof cell.reason === 'string' ? cell.reason : '';
  const source = cell.source && typeof cell.source === 'object' ? cell.source : null;
  const hint = typeof cell.hint === 'string' ? cell.hint : '';
  // A state may carry its own words in place of the state's usual label.
  const stateText = typeof cell.stateText === 'string' ? cell.stateText : '';
  if ((state === 'ready' || state === 'partial' || state === 'stale') && !parsed) {
    return { state: 'empty', value: null, iso: cell.iso ?? null, kind: cell.kind ?? null, reason: reason || 'No value returned for this company.', source, hint };
  }
  return {
    state,
    value: parsed?.decimal ?? null,
    iso: parsed?.iso ?? cell.iso ?? null,
    kind: parsed?.kind ?? cell.kind ?? null,
    reason,
    source,
    hint,
    stateText,
  };
}

export function cellStateClass(state, extra = '') {
  const normalized = normalizeState(state) ?? 'unsupported';
  const classes = ['cf-cell-state', `cf-cell-${normalized}`];
  if (normalized === 'unpublished' || normalized === 'error' || normalized === 'unsupported' || normalized === 'partial' || normalized === 'stale' || normalized === 'truncated') {
    classes.push('cf-warn');
  }
  for (const token of String(extra ?? '').split(/\s+/)) {
    if (token && !classes.includes(token)) classes.push(token);
  }
  return classes.join(' ');
}

const CELL_LABELS = Object.freeze({
  empty: 'No activity',
  unpublished: 'Not published',
  error: 'Unavailable',
  denied: 'Not available',
  unsupported: 'Not supported',
  truncated: 'Incomplete',
  loading: 'Loading',
});

// Presentation for one financial cell. A published zero keeps the exact zero
// string and is passed to the injected formatter (which renders a formatted
// zero); a missing or unpublished cell never becomes zero.
export function cellPresentation(cell, formatValue = defaultFormatValue, { measure = '' } = {}) {
  const info = normalizeCell(cell);
  const format = typeof formatValue === 'function' ? formatValue : defaultFormatValue;
  const base = {
    state: info.state,
    exact: info.value,
    iso: info.iso,
    kind: info.kind,
    reason: info.reason,
    source: info.source,
    hint: info.hint,
    measure,
    isZero: false,
    badge: '',
    display: '',
    spoken: '',
  };
  if (info.state === 'ready' || info.state === 'partial' || info.state === 'stale') {
    const display = formatterResult(format(info.value, { kind: info.kind, iso: info.iso, state: info.state, measure })).text;
    const zero = isZeroDecimal(info.value);
    const badge = info.state === 'partial' ? 'Partial' : info.state === 'stale' ? 'Stale' : '';
    return {
      ...base,
      isZero: zero,
      badge,
      display,
      spoken: amountAriaLabel({
        measure,
        exactValue: info.value,
        iso: info.iso,
        display,
        status: info.state,
        dates: info.source?.coverage,
        hint: info.hint,
      }),
    };
  }
  const words = info.stateText || (CELL_LABELS[info.state] ?? CELL_LABELS.unsupported);
  return {
    ...base,
    badge: info.state === 'truncated' ? 'Incomplete' : '',
    display: words,
    spoken: `${words}${info.reason ? `: ${info.reason}` : ''}`,
  };
}

export function canSortMeasure(rows, { monetary = true } = {}) {
  if (!monetary) return true;
  const isos = new Set();
  for (const row of Array.isArray(rows) ? rows : []) {
    const iso = companyIso(row);
    if (iso) isos.add(iso);
    if (isos.size > 1) return false;
  }
  return isos.size <= 1;
}

// Sort by a measure's exact decimal value. Monetary measures refuse to rank
// companies across more than one ISO. Missing/invalid values always sort last;
// ties fall back to the stable default name/code order.
export function sortCompanyRows(rows, sort, { measureIsMonetary = true } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const ordered = orderCompanies(list);
  const key = typeof sort?.key === 'string' ? sort.key : '';
  if (!key) return ordered;
  if (measureIsMonetary && !canSortMeasure(list, { monetary: true })) return ordered;
  const direction = sort.direction === 'desc' ? -1 : 1;
  const withIndex = ordered.map((row, index) => ({ row, index, cell: row?.cells?.[key] }));
  const scale = seriesScale(withIndex.map((entry) => cellValue(entry.cell)));
  withIndex.sort((a, b) => {
    const left = decimalAtScale(cellValue(a.cell), scale);
    const right = decimalAtScale(cellValue(b.cell), scale);
    const leftValid = left !== null;
    const rightValid = right !== null;
    if (leftValid !== rightValid) return leftValid ? -1 : 1;
    if (leftValid && rightValid && left !== right) return left < right ? -direction : direction;
    return a.index - b.index;
  });
  return withIndex.map((entry) => entry.row);
}

// --- Expansion IDs, aria and bulk actions -----------------------------------

export function safeDomKey(value) {
  const key = String(value ?? '').trim().replace(/[^A-Za-z0-9_-]/g, '_');
  return key || 'unknown';
}

export function expansionIds(code, prefix = 'cf') {
  const safePrefix = safeDomKey(prefix);
  const key = safeDomKey(code);
  return {
    toggleId: `${safePrefix}-row-${key}`,
    detailId: `${safePrefix}-detail-${key}`,
  };
}

export function toExpandedSet(value) {
  if (value instanceof Set) return new Set([...value].map(String));
  if (Array.isArray(value)) return new Set(value.map(String));
  return new Set();
}

export function toggleExpanded(current, code) {
  const next = toExpandedSet(current);
  const key = String(code);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

export function visibleExpansionState(rows, expanded) {
  const set = toExpandedSet(expanded);
  const codes = (Array.isArray(rows) ? rows : []).map(companyKey).filter(Boolean);
  const allExpanded = codes.length > 0 && codes.every((code) => set.has(code));
  const count = codes.length;
  return {
    codes,
    count,
    allExpanded,
    disabled: count === 0,
    nextExpanded: !allExpanded,
    label: allExpanded ? `Collapse all (${count})` : `Expand all (${count})`,
    ariaLabel: `${allExpanded ? 'Collapse' : 'Expand'} all ${count} visible ${count === 1 ? 'company' : 'companies'}`,
  };
}

export function applyVisibleExpansion(current, codes, expand) {
  const next = toExpandedSet(current);
  for (const code of Array.isArray(codes) ? codes : []) {
    const key = String(code);
    if (expand) next.add(key);
    else next.delete(key);
  }
  return next;
}

export function companyToggleLabel(row, expanded) {
  const code = companyKey(row);
  const name = permittedCompanyName(row);
  return `${expanded ? 'Collapse' : 'Expand'} details for ${code}${name ? ` ${name}` : ''}`;
}

export function amountAriaLabel({
  companyCode = '', companyName = '', measure = '', exactValue = '', display = '',
  iso = '', effectiveDates = '', status = '', country = '', hint = '',
} = {}) {
  const who = [companyCode, companyName].filter(Boolean).join(' ');
  const parts = [];
  if (who) parts.push(who);
  if (measure) parts.push(measure);
  const amount = [iso, exactValue || display].filter(Boolean).join(' ');
  if (amount) parts.push(amount);
  if (status) parts.push(status);
  if (effectiveDates) parts.push(`effective ${datedText(effectiveDates)}`);
  if (country) parts.push(country);
  if (hint) parts.push(hint);
  return parts.join(', ') || 'No value';
}

export function trendPointAriaLabel({
  periodLabel = '', value = null, display = '', iso = '', unit = '', status = '',
  country = '', company = '', gapLabel = 'No data (gap)',
} = {}) {
  const period = periodLabel || 'Period';
  if (value === null || value === undefined) return `${period}: ${gapLabel}`;
  const bits = [`${period}: ${[iso, display || value].filter(Boolean).join(' ')}`];
  if (unit) bits.push(unit);
  if (company) bits.push(company);
  if (country) bits.push(country);
  if (status) bits.push(status);
  return bits.join(', ');
}

export function chartCaption(meta) {
  const info = meta && typeof meta === 'object' ? meta : {};
  const parts = [];
  if (info.metric) parts.push(info.metric);
  if (info.unit) parts.push(`Unit: ${info.unit}`);
  if (info.population) parts.push(`Population: ${info.population}`);
  if (info.period) parts.push(`Period: ${info.period}`);
  if (info.coverage) parts.push(`Coverage: ${info.coverage}`);
  return parts.join(' · ');
}

// --- Composition ring -------------------------------------------------------

export function ringSegments(parts, denominator) {
  const list = Array.isArray(parts) ? parts : [];
  const denom = parseExactDecimal(denominator);
  if (!denom || denom.negative || denom.magnitude === 0n) return [];
  const scale = seriesScale([denominator, ...list.map((part) => part?.value)]);
  const denomMag = decimalAtScale(denominator, scale);
  let cumulative = 0n;
  let previousBoundary = 0n;
  return list.map((part, index) => {
    const magnitude = decimalAtScale(part?.value, scale) ?? 0n;
    cumulative += magnitude;
    const boundary = index === list.length - 1
      ? 10000n
      : roundHalfUp(cumulative * 10000n, denomMag);
    const sharePercent = Number(boundary - previousBoundary) / 100;
    const startPercent = Number(previousBoundary) / 100;
    const endPercent = Number(boundary) / 100;
    previousBoundary = boundary;
    const tenths = roundHalfUp(magnitude * 1000n, denomMag);
    return {
      key: part?.key ?? String(index),
      label: part?.label ?? '',
      value: part?.value ?? null,
      shareLabel: `${tenths / 10n}.${tenths % 10n}`,
      startPercent,
      endPercent,
      sharePercent,
    };
  });
}

export function compositionGuard(model) {
  if (!model || typeof model !== 'object') {
    return { ok: false, reason: 'No composition data returned.' };
  }
  if (model.supported === false) {
    return { ok: false, reason: typeof model.reason === 'string' && model.reason ? model.reason : 'This part-to-whole breakdown is not supported for the selected scope.' };
  }
  if (model.variant === 'order-status' && model.orderStatusSupported !== true) {
    return { ok: false, reason: typeof model.reason === 'string' && model.reason ? model.reason : 'Order status composition is not supported by the returned data.' };
  }
  if (model.variant === 'origin' && model.originSupported !== true) {
    return { ok: false, reason: typeof model.reason === 'string' && model.reason ? model.reason : 'Invoice origin composition is not supported by the returned data.' };
  }
  const rawParts = Array.isArray(model.parts) ? model.parts : [];
  const parts = rawParts.filter((part) => part && (part.kind === undefined || part.kind === null || part.kind === 'supported' || part.kind === 'part'));
  const excluded = rawParts.filter((part) => part && !(part.kind === undefined || part.kind === null || part.kind === 'supported' || part.kind === 'part'));
  if (parts.length === 0) {
    return { ok: false, reason: 'No supported parts were returned for this breakdown.' };
  }
  if (typeof model.denominator !== 'string') {
    return { ok: false, reason: 'No denominator was provided for this breakdown.' };
  }
  const denom = parseExactDecimal(model.denominator);
  if (!denom) {
    return { ok: false, reason: 'The denominator is not a valid exact value.' };
  }
  if (denom.negative) {
    return { ok: false, reason: 'The denominator is negative; a share cannot be shown.' };
  }
  if (denom.magnitude === 0n) {
    return { ok: false, reason: 'The denominator is zero; a share cannot be shown.' };
  }
  const scale = seriesScale([model.denominator, ...parts.map((part) => part.value)]);
  const denomMag = decimalAtScale(model.denominator, scale);
  let sum = 0n;
  for (const part of parts) {
    if (typeof part.value !== 'string') {
      return { ok: false, reason: `Part ${part.label || part.key || 'unknown'} has no value.` };
    }
    const parsed = parseExactDecimal(part.value);
    if (!parsed) {
      return { ok: false, reason: `Part ${part.label || part.key || 'unknown'} has an invalid value.` };
    }
    if (parsed.negative && parsed.magnitude !== 0n) {
      return { ok: false, reason: 'A part-to-whole ring cannot show negative values.' };
    }
    sum += decimalAtScale(part.value, scale);
  }
  if (sum !== denomMag) {
    return { ok: false, reason: 'Parts do not add up to the stated denominator.' };
  }
  const segments = ringSegments(parts, model.denominator);
  return {
    ok: true,
    denominator: model.denominator,
    denominatorLabel: typeof model.denominatorLabel === 'string' && model.denominatorLabel ? model.denominatorLabel : 'Denominator',
    segments,
    excluded,
    center: compositionCenter(model, segments),
  };
}

export function compositionCenter(model, segments) {
  const list = Array.isArray(segments) ? segments : [];
  if (list.length === 0) return null;
  const key = model?.centerKey;
  const chosen = key ? list.find((segment) => segment.key === key) ?? list[0] : list[0];
  return {
    key: chosen.key,
    shareLabel: chosen.shareLabel,
    label: typeof model?.centerLabel === 'string' && model.centerLabel ? model.centerLabel : chosen.label,
  };
}

export function comparisonGuard(rows, { kind = 'money', iso = '' } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  if (kind !== 'money') return { ok: true, iso: iso || null };
  const fallbackIso = typeof iso === 'string' ? iso.trim().toUpperCase() : '';
  const isos = new Set();
  for (const row of list) {
    if (!row || row.value === null || row.value === undefined) continue;
    const rowIso = typeof row.iso === 'string' && row.iso.trim() ? row.iso.trim().toUpperCase() : fallbackIso;
    if (!rowIso) return { ok: false, reason: 'A monetary comparison row is missing its ISO currency.' };
    isos.add(rowIso);
  }
  if (isos.size > 1) {
    return { ok: false, reason: 'No monetary comparison across currencies; compare companies within one ISO currency.' };
  }
  if (fallbackIso && isos.size === 1 && !isos.has(fallbackIso)) {
    return { ok: false, reason: 'Comparison rows do not match the selected ISO currency.' };
  }
  return { ok: true, iso: [...isos][0] ?? (fallbackIso || null) };
}

// --- Filter bar presentation helpers ---------------------------------------

export function draftValid(draft) {
  if (!draft || typeof draft !== 'object') return false;
  const companies = draft.companies;
  if (companies === 'all') return true;
  if (typeof companies === 'string') {
    const trimmed = companies.trim();
    if (!trimmed) return false;
    return trimmed.split(',').every((code) => code.trim() !== '');
  }
  if (!Array.isArray(companies) || companies.length === 0) return false;
  return companies.every((code) => typeof code === 'string' && code.trim() !== '');
}

export function draftCodes(companies) {
  if (companies === 'all') return 'all';
  if (Array.isArray(companies)) {
    const codes = [...new Set(companies.filter((code) => typeof code === 'string' && code.trim() !== '').map((code) => code.trim()))];
    return codes;
  }
  if (typeof companies === 'string') {
    const trimmed = companies.trim();
    if (!trimmed) return [];
    if (trimmed === 'all') return 'all';
    return [...new Set(trimmed.split(',').map((code) => code.trim()).filter(Boolean))];
  }
  return [];
}

export function scopeSummaryLabel(companies) {
  const codes = draftCodes(companies);
  if (codes === 'all') return 'All authorised companies';
  if (codes.length === 0) return 'No companies selected';
  if (codes.length === 1) return codes[0];
  return `${codes.length} companies`;
}

export function currencySummaryLabel({ currency = 'company', iso = '', currencyCount = null } = {}) {
  if (currency === 'document') return 'Document currency';
  if (currency === 'eur') return 'Group EUR (unavailable)';
  if (Number.isInteger(currencyCount) && currencyCount > 1) {
    return `Company currencies · ${currencyCount} currencies kept separate`;
  }
  if (iso) return `Company currency · ${iso}`;
  return 'Company currency';
}

export function reportingSummaryLabel({ count, total = null, measure = '', currencyCount = null } = {}) {
  if (!Number.isInteger(count) || count < 0) return '';
  const head = Number.isInteger(total)
    ? `${count} of ${total} ${total === 1 ? 'company' : 'companies'} reporting`
    : `${count} ${count === 1 ? 'company' : 'companies'} reporting`;
  const parts = [head];
  if (measure) parts.push(measure);
  if (Number.isInteger(currencyCount)) {
    parts.push(`${currencyCount} ${currencyCount === 1 ? 'currency' : 'currencies'}`);
  }
  return parts.join(' · ');
}
