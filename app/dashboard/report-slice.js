// Typed report drill state carried in the hash query `?slice=`.
// Pure functions only: no imports, no React, no browser globals, so unit
// tests can import this file in Node and route state survives refresh,
// direct links and Back/Forward.

export const SLICE_KEYS = Object.freeze([
  'month',
  'company',
  'basis',
  'currency',
  'origin',
  'bucket',
  'ageGroup',
]);

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const COMPANY_PATTERN = /^[A-Z0-9]{1,4}$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const BUCKET_PATTERN = /^[A-Z_]{1,24}$/;
const AGE_GROUP_PATTERN = /^[A-Za-z0-9_-]{1,512}$/;

const validators = new Map([
  ['month', (value) => typeof value === 'string' && MONTH_PATTERN.test(value)],
  ['company', (value) => typeof value === 'string' && COMPANY_PATTERN.test(value)],
  ['basis', (value) => value === 'DOCUMENT' || value === 'LOCAL'],
  ['currency', (value) => typeof value === 'string' && CURRENCY_PATTERN.test(value)],
  ['origin', (value) => value === 'PO' || value === 'NON_PO'],
  ['bucket', (value) => typeof value === 'string' && BUCKET_PATTERN.test(value)],
  ['ageGroup', (value) => typeof value === 'string' && AGE_GROUP_PATTERN.test(value)],
]);

// Build a clean plain object from an internal null-prototype map, in the
// fixed SLICE_KEYS order. Only allow-listed keys can be copied, so names
// such as __proto__, constructor and prototype can never become own keys.
function toPlainObject(internal) {
  const result = {};
  for (const key of SLICE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(internal, key)) {
      result[key] = internal[key];
    }
  }
  return result;
}

export function parseSlice(text) {
  const internal = Object.create(null);
  if (typeof text !== 'string' || text === '') return toPlainObject(internal);

  for (const pair of text.split(';')) {
    if (pair === '') continue;
    const equalsAt = pair.indexOf('=');
    if (equalsAt <= 0) continue;
    const key = pair.slice(0, equalsAt);
    const value = pair.slice(equalsAt + 1);
    if (!validators.has(key)) continue;
    if (!validators.get(key)(value)) continue;
    // Last valid value wins.
    internal[key] = value;
  }

  return toPlainObject(internal);
}

export function serializeSlice(value) {
  if (!value || typeof value !== 'object') return '';
  const pieces = [];
  for (const key of SLICE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    const item = value[key];
    if (!validators.get(key)(item)) continue;
    pieces.push(`${key}=${item}`);
  }
  return pieces.join(';');
}

export function clearSliceKey(value, key) {
  const source = value && typeof value === 'object' ? value : {};
  const internal = Object.create(null);
  for (const allowed of SLICE_KEYS) {
    if (allowed === key) continue;
    if (!Object.prototype.hasOwnProperty.call(source, allowed)) continue;
    const item = source[allowed];
    if (!validators.get(allowed)(item)) continue;
    internal[allowed] = item;
  }
  return toPlainObject(internal);
}

function isLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

export function sliceMonthRange(month) {
  if (typeof month !== 'string' || !MONTH_PATTERN.test(month)) return null;
  const [yearText, monthText] = month.split('-');
  const year = Number(yearText);
  const monthNumber = Number(monthText);
  const daysInMonth = [
    31,
    isLeapYear(year) ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  const lastDay = daysInMonth[monthNumber - 1];
  return {
    from: `${month}-01`,
    to: `${month}-${String(lastDay).padStart(2, '0')}`,
  };
}

// ---------------------------------------------------------------------------
// Shared report drill/slice helpers (Jones One target, section 7).
// Pure functions only: no imports, React or browser globals.
// ---------------------------------------------------------------------------

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Human label for a YYYY-MM month slice; invalid input returns ''. */
export function sliceMonthLabel(month) {
  if (typeof month !== 'string' || !MONTH_PATTERN.test(month)) return '';
  const [year, monthText] = month.split('-');
  return `${MONTH_NAMES[Number(monthText) - 1]} ${year}`;
}

export const SLICE_LABELS = Object.freeze({
  month: 'Month',
  company: 'Company',
  basis: 'Basis',
  currency: 'Currency',
  origin: 'Origin',
  bucket: 'Category',
  ageGroup: 'Age group',
});

const SLICE_VALUE_LABELS = Object.freeze({
  basis: { DOCUMENT: 'Document', LOCAL: 'Local' },
  origin: { PO: 'PO', NON_PO: 'No PO' },
});

/** Display text for one valid slice value. */
export function sliceValueLabel(key, value) {
  if (key === 'month') {
    const label = sliceMonthLabel(value);
    return label || value;
  }
  return SLICE_VALUE_LABELS[key]?.[value] ?? value;
}

/**
 * Removable chip descriptors for the valid slice dimensions present, in
 * SLICE_KEYS order: [{ key, label, value, display, text }]. Invalid or unknown
 * keys are left out, matching parseSlice/serializeSlice.
 */
export function describeSlice(value) {
  if (!value || typeof value !== 'object') return [];
  const chips = [];
  for (const key of SLICE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    const item = value[key];
    if (!validators.get(key)(item)) continue;
    const label = SLICE_LABELS[key] ?? key;
    const display = sliceValueLabel(key, item);
    chips.push({ key, label, value: item, display, text: `${label}: ${display}` });
  }
  return chips;
}

/** One-line summary of the applied slice, e.g. "Company: S001 · Currency: EUR". */
export function sliceSummary(value) {
  return describeSlice(value).map((chip) => chip.text).join(' · ');
}

/**
 * Combine two slices: patch values win, invalid values are dropped and valid
 * base values are kept, in SLICE_KEYS order. Used when a chart click narrows
 * an existing slice.
 */
export function mergeSlice(base, patch) {
  const left = base && typeof base === 'object' ? base : {};
  const right = patch && typeof patch === 'object' ? patch : {};
  const internal = Object.create(null);
  for (const key of SLICE_KEYS) {
    const hasPatch = Object.prototype.hasOwnProperty.call(right, key) && validators.get(key)(right[key]);
    const value = hasPatch
      ? right[key]
      : (Object.prototype.hasOwnProperty.call(left, key) && validators.get(key)(left[key]) ? left[key] : undefined);
    if (value !== undefined) internal[key] = value;
  }
  return toPlainObject(internal);
}

/**
 * Carry a source slice into a related report that supports only some keys.
 * Returns { slice, dropped } where dropped lists the valid keys that were not
 * compatible, so the UI can disclose the scope difference instead of silently
 * discarding it.
 */
export function carrySlice(source, supportedKeys) {
  const keep = new Set((Array.isArray(supportedKeys) ? supportedKeys : []).filter((key) => SLICE_KEYS.includes(key)));
  const internal = Object.create(null);
  const dropped = [];
  if (source && typeof source === 'object') {
    for (const key of SLICE_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
      if (!validators.get(key)(source[key])) continue;
      if (keep.has(key)) internal[key] = source[key];
      else dropped.push(key);
    }
  }
  return { slice: toPlainObject(internal), dropped };
}

/**
 * Report tab helpers for page <-> router binding (interface request to the
 * pages/main.jsx ownership). router.js treats no suffix as overview and only
 * `/rows` and `/exports` as tab suffixes:
 *   routeTabFromValue(routeTab) -> 'overview' | 'rows' | 'exports'
 *   routeTabToHashPart(tab)     -> null | 'rows' | 'exports'
 * A page passes the first to ReportFrame's controlled `tab` prop and the second
 * inside onRouteState({ tab, slice }) when the user changes tabs.
 */
export function routeTabFromValue(value) {
  return value === 'rows' || value === 'exports' ? value : 'overview';
}

export function routeTabToHashPart(value) {
  return value === 'rows' || value === 'exports' ? value : null;
}

function hasUnsafeHrefChar(href) {
  for (let index = 0; index < href.length; index += 1) {
    const code = href.charCodeAt(index);
    if (code <= 0x20 || code === 0x7f || code === 0x5c) return true;
  }
  return false;
}

/**
 * Allow only safe in-app destinations for shell-generated links: hash routes
 * (`#/...`) and single-slash relative paths (`/report/...`). Rejects
 * protocol-relative (`//host`), backslash variants (`/\host`), absolute or
 * off-origin URLs (`https://...`), `javascript:`, `data:` and any value with
 * whitespace, control characters or backslashes. The caller trims text first;
 * invalid destinations render as non-interactive text, never an anchor.
 */
export function safeReportHref(value) {
  if (typeof value !== 'string') return null;
  const href = value.trim();
  if (!href || hasUnsafeHrefChar(href)) return null;
  if (href.startsWith('#/')) return href;
  if (href.startsWith('/') && !href.startsWith('//')) return href;
  return null;
}

/**
 * Disclose what a destination report cannot carry from a source slice before
 * navigation instead of offering an inert or silently broader slice link.
 * Returns { slice, dropped, notice }; notice is empty when everything carries.
 */
export function sliceDifferenceNotice(source, supportedKeys) {
  const { slice, dropped } = carrySlice(source, supportedKeys);
  const labels = dropped.map((key) => SLICE_LABELS[key] ?? key);
  const notice = labels.length === 0
    ? ''
    : `Not carried to this report: ${labels.join(', ')}. The destination shows a wider selection.`;
  return { slice, dropped, notice };
}

// Opaque server-validated identity for a supported full-page detail target.
// Same URL-safe alphabet as ageGroup: 1 to 512 characters, never a free-text
// query fragment or an internal identifier invented in the browser.
export const DETAIL_KEY_PATTERN = /^[A-Za-z0-9_-]{1,512}$/;

export function isValidDetailKey(value) {
  return typeof value === 'string' && DETAIL_KEY_PATTERN.test(value);
}

// ---------------------------------------------------------------------------
// Full-page detail return state (J-06). Kept pure so the restoration rules
// are unit tested without a browser: the report frame stays mounted (hidden)
// while a supported full-page detail is shown, remembers the trigger control
// and scroll offset, and on Back restores both only if the trigger is still
// connected and focusable.
// ---------------------------------------------------------------------------

function safeScroll(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function focusableNode(node) {
  if (!node || node.isConnected === false) return null;
  return typeof node.focus === 'function' ? node : null;
}

/**
 * Snapshot taken when a full-page detail opens. Prefer the last interaction
 * trigger (still connected); otherwise use the currently focused element.
 * Returns { focus, scrollY } where focus may be null and scrollY is >= 0.
 */
export function captureDetailReturn(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  return {
    focus: focusableNode(opts.trigger ?? null) ?? focusableNode(opts.active ?? null),
    scrollY: safeScroll(opts.scrollY),
  };
}

/**
 * Plan for returning from a full-page detail. Returns null for a missing or
 * malformed snapshot; otherwise { focus, scrollY } with a null focus when the
 * saved node was removed so work can continue safely after a re-render.
 */
export function planDetailRestore(saved) {
  if (!saved || typeof saved !== 'object') return null;
  return {
    focus: focusableNode(saved.focus),
    scrollY: safeScroll(saved.scrollY),
  };
}
