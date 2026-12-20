// The Home section order model and safe persistence for the V3 "Customize Home" dialog.
// Pure and dependency-free (no React, no browser globals) so Node tests can import it; the
// storage object is passed in like localStorage. It only orders the four Home sections and
// never touches scope, theme, credentials or financial data.

// The four Home section ids in their default order:
// Key figures, Trends and breakdowns, Needs You, Business areas.
export const DEFAULT_ORDER = Object.freeze(['figures', 'insights', 'attention', 'areas']);
export const SECTION_IDS = Object.freeze(['figures', 'insights', 'attention', 'areas']);
export const STORAGE_VERSION = 1;

// Return a fresh array: known string ids first (de-duplicated, first occurrence wins),
// then every missing known id appended in default order. Anything else -> default copy.
export function normalizeOrder(value) {
  const order = [];
  if (Array.isArray(value)) {
    for (const id of value) {
      if (typeof id === 'string' && SECTION_IDS.includes(id) && !order.includes(id)) order.push(id);
    }
  }
  for (const id of DEFAULT_ORDER) {
    if (!order.includes(id)) order.push(id);
  }
  return order;
}

// Swap `id` one place up (-1) or down (1) in a normalized copy. At an edge, for an unknown
// id or an invalid direction the normalized copy is returned unchanged. Never mutates input.
export function moveSection(order, id, direction) {
  const next = normalizeOrder(order);
  if (direction !== -1 && direction !== 1) return next;
  const from = typeof id === 'string' ? next.indexOf(id) : -1;
  if (from === -1) return next;
  const to = from + direction;
  if (to < 0 || to >= next.length) return next;
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

// Read `{ version: 1, order: [...] }` from storage. Only a valid versioned envelope sets
// persisted: true; every other outcome (missing/null, corrupt JSON, wrong shape or version,
// throwing storage) gives a fresh DEFAULT_ORDER copy and persisted: false. Never throws.
export function loadOrder(storage, key) {
  try {
    const raw = storage.getItem(key);
    if (typeof raw !== 'string') return { order: [...DEFAULT_ORDER], persisted: false };
    const envelope = JSON.parse(raw);
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
      return { order: [...DEFAULT_ORDER], persisted: false };
    }
    if (envelope.version !== STORAGE_VERSION || !Array.isArray(envelope.order)) {
      return { order: [...DEFAULT_ORDER], persisted: false };
    }
    return { order: normalizeOrder(envelope.order), persisted: true };
  } catch {
    return { order: [...DEFAULT_ORDER], persisted: false };
  }
}

// Write the normalized order in the current envelope. True on success, false when storage
// is missing or setItem throws (blocked storage, quota). Never throws.
export function saveOrder(storage, key, order) {
  try {
    if (!storage || typeof storage.setItem !== 'function') return false;
    storage.setItem(key, JSON.stringify({ version: STORAGE_VERSION, order: normalizeOrder(order) }));
    return true;
  } catch {
    return false;
  }
}

// Remove the saved order. True on success, false on failure. Never throws.
export function clearOrder(storage, key) {
  try {
    if (!storage || typeof storage.removeItem !== 'function') return false;
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

// --- Jones One target Overview sections ------------------------------------
// The approved Overview has five reorderable sections in this mixed/All order:
// Business indicators, Activity and priorities (Business activity + Needs
// attention), Company performance (Financials by currency + Company
// performance), Publication coverage, and Pinned reports. The older four-id
// model above stays exported unchanged for existing stored layouts and tests.
export const OVERVIEW_SECTION_IDS = Object.freeze([
  'indicators', 'activity', 'financials', 'coverage', 'pinned',
]);
export const OVERVIEW_DEFAULT_ORDER = Object.freeze([
  'indicators', 'activity', 'financials', 'coverage', 'pinned',
]);
export const OVERVIEW_STORAGE_VERSION = 1;

export function normalizeOverviewOrder(value) {
  const order = [];
  if (Array.isArray(value)) {
    for (const id of value) {
      if (typeof id === 'string' && OVERVIEW_SECTION_IDS.includes(id) && !order.includes(id)) order.push(id);
    }
  }
  for (const id of OVERVIEW_DEFAULT_ORDER) {
    if (!order.includes(id)) order.push(id);
  }
  return order;
}

export function moveOverviewSection(order, id, direction) {
  const next = normalizeOverviewOrder(order);
  if (direction !== -1 && direction !== 1) return next;
  const from = typeof id === 'string' ? next.indexOf(id) : -1;
  if (from === -1) return next;
  const to = from + direction;
  if (to < 0 || to >= next.length) return next;
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

// Single local currency moves the financial cards and same-currency comparison
// ahead of Business activity by default, as in the reference executive(). A
// saved personal order always wins, exactly as the user rearranged it.
export function singleCurrencyOrder(order, persisted = false) {
  const normalized = normalizeOverviewOrder(order);
  if (persisted) return normalized;
  return ['financials', 'activity', 'indicators', 'coverage', 'pinned'];
}

export function loadOverviewOrder(storage, key) {
  try {
    const raw = storage.getItem(key);
    if (typeof raw !== 'string') return { order: [...OVERVIEW_DEFAULT_ORDER], persisted: false };
    const envelope = JSON.parse(raw);
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
      return { order: [...OVERVIEW_DEFAULT_ORDER], persisted: false };
    }
    if (envelope.version !== OVERVIEW_STORAGE_VERSION || !Array.isArray(envelope.order)) {
      return { order: [...OVERVIEW_DEFAULT_ORDER], persisted: false };
    }
    return { order: normalizeOverviewOrder(envelope.order), persisted: true };
  } catch {
    return { order: [...OVERVIEW_DEFAULT_ORDER], persisted: false };
  }
}

export function saveOverviewOrder(storage, key, order) {
  try {
    if (!storage || typeof storage.setItem !== 'function') return false;
    storage.setItem(key, JSON.stringify({ version: OVERVIEW_STORAGE_VERSION, order: normalizeOverviewOrder(order) }));
    return true;
  } catch {
    return false;
  }
}

export function clearOverviewOrder(storage, key) {
  try {
    if (!storage || typeof storage.removeItem !== 'function') return false;
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
