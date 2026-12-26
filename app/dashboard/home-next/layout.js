// Saved settings for the new Home: the order of its three rows, which parts are hidden, and the user's home company.
// Pure helpers only (storage is passed in) so Node tests can exercise the rules. No amounts, names or secrets are kept.
import { normalizeOverviewOrder } from '../home-layout.js';

export const HOME_LAYOUT_KEY_PREFIX = 'jones-one:v4:home-layout:';
export const OLD_HOME_ORDER_KEY_PREFIX = 'jones-one:v3:home-overview-order:';
export const HOME_LAYOUT_VERSION = 1;

// The three rows that move; the four figures always stay on top.
export const ROW_IDS = Object.freeze(['trend', 'companies', 'cards']);
export const DEFAULT_ORDER = ROW_IDS;
export const ROW_LABELS = Object.freeze({
  trend: 'Trend and attention',
  companies: 'Companies or months',
  cards: 'Cards',
});

// The parts that can be shown or hidden: the trend, Needs attention and the cards.
export const PART_IDS = Object.freeze(['trend', 'attention', 'mix', 'age', 'pins']);
export const PART_LABELS = Object.freeze({
  trend: 'Monthly trend',
  attention: 'Needs attention',
  mix: 'Invoices without a PO',
  age: 'Open Commitment by age',
  pins: 'My pinned reports',
});

export function defaultHomeLayout() {
  return { order: [...ROW_IDS], hidden: [], homeCompany: '' };
}

export function homeLayoutKey(host) {
  const name = typeof host === 'string' && host ? host : 'local';
  return `${HOME_LAYOUT_KEY_PREFIX}${name}`;
}

export function oldHomeOrderKey(host) {
  const name = typeof host === 'string' && host ? host : 'local';
  return `${OLD_HOME_ORDER_KEY_PREFIX}${name}`;
}

export function normalizeRowOrder(value) {
  const order = [];
  if (Array.isArray(value)) {
    for (const id of value) {
      if (typeof id === 'string' && ROW_IDS.includes(id) && !order.includes(id)) order.push(id);
    }
  }
  for (const id of ROW_IDS) {
    if (!order.includes(id)) order.push(id);
  }
  return order;
}

export function normalizeHidden(value) {
  const hidden = [];
  if (Array.isArray(value)) {
    for (const id of value) {
      if (typeof id === 'string' && PART_IDS.includes(id) && !hidden.includes(id)) hidden.push(id);
    }
  }
  return hidden;
}

export function normalizeHomeCompany(value) {
  return typeof value === 'string' ? value.trim().slice(0, 40) : '';
}

export function normalizeHomeLayout(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return {
    order: normalizeRowOrder(source.order),
    hidden: normalizeHidden(source.hidden),
    homeCompany: normalizeHomeCompany(source.homeCompany),
  };
}

export function moveRow(order, id, direction) {
  const next = normalizeRowOrder(order);
  if (direction !== -1 && direction !== 1) return next;
  const from = typeof id === 'string' ? next.indexOf(id) : -1;
  if (from === -1) return next;
  const to = from + direction;
  if (to < 0 || to >= next.length) return next;
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

// Return a copy of the hidden list with one part shown or hidden. Unknown ids are ignored.
export function setPartHidden(hidden, id, nowHidden) {
  const next = normalizeHidden(hidden).filter((item) => item !== id);
  if (PART_IDS.includes(id) && nowHidden) next.push(id);
  return normalizeHidden(next);
}

export function partShown(layout, id) {
  return !normalizeHidden(layout?.hidden).includes(id);
}

// Take over the old five-section order once, without changing the old key:
// activity is the Trend and attention row, financials the Companies or months row,
// and Cards takes the earlier of pinned and indicators. The three rows keep those old positions.
export function orderFromOldOrder(value) {
  const old = normalizeOverviewOrder(value);
  const at = (id) => old.indexOf(id);
  const rows = [
    { id: 'trend', at: at('activity') },
    { id: 'companies', at: at('financials') },
    { id: 'cards', at: Math.min(at('pinned'), at('indicators')) },
  ];
  rows.sort((left, right) => left.at - right.at || ROW_IDS.indexOf(left.id) - ROW_IDS.indexOf(right.id));
  return rows.map((row) => row.id);
}

function parseLayout(raw) {
  try {
    const envelope = JSON.parse(raw);
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)
      || envelope.version !== HOME_LAYOUT_VERSION || !Array.isArray(envelope.order)) return null;
    if (envelope.hidden !== undefined && !Array.isArray(envelope.hidden)) return null;
    if (envelope.homeCompany !== undefined && typeof envelope.homeCompany !== 'string') return null;
    return normalizeHomeLayout(envelope);
  } catch {
    return null;
  }
}

function parseOldOrder(raw) {
  try {
    const envelope = JSON.parse(raw);
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)
      || envelope.version !== 1 || !Array.isArray(envelope.order)) return null;
    return envelope.order;
  } catch {
    return null;
  }
}

// Read the new key. A corrupt value gives the defaults. When the new key is missing, a valid old saved order is
// taken over once (the caller may write the result to the new key); the old key is only read, never changed.
export function loadHomeLayout(storage, key, oldKey) {
  let raw;
  try {
    if (!storage || typeof storage.getItem !== 'function') {
      return { layout: defaultHomeLayout(), persisted: false, migrated: false };
    }
    raw = storage.getItem(key);
  } catch {
    return { layout: defaultHomeLayout(), persisted: false, migrated: false };
  }
  if (typeof raw === 'string') {
    const layout = parseLayout(raw);
    return layout
      ? { layout, persisted: true, migrated: false }
      : { layout: defaultHomeLayout(), persisted: false, migrated: false };
  }
  let oldRaw = null;
  try {
    if (typeof oldKey === 'string' && oldKey) oldRaw = storage.getItem(oldKey);
  } catch {
    oldRaw = null;
  }
  if (typeof oldRaw === 'string') {
    const oldOrder = parseOldOrder(oldRaw);
    if (oldOrder) {
      return {
        layout: { order: orderFromOldOrder(oldOrder), hidden: [], homeCompany: '' },
        persisted: false,
        migrated: true,
      };
    }
  }
  return { layout: defaultHomeLayout(), persisted: false, migrated: false };
}

export function saveHomeLayout(storage, key, layout) {
  try {
    if (!storage || typeof storage.setItem !== 'function') return false;
    const normalized = normalizeHomeLayout(layout);
    storage.setItem(key, JSON.stringify({ version: HOME_LAYOUT_VERSION, ...normalized }));
    return true;
  } catch {
    return false;
  }
}

// A saved home company that the user may no longer see is treated as none.
export function effectiveHomeCompany(code, companies) {
  const wanted = normalizeHomeCompany(code);
  if (!wanted || !Array.isArray(companies)) return '';
  return companies.some((company) => company?.code === wanted) ? wanted : '';
}

// The saved home company for the shared company filter's quick choice: only while the user can still see it.
// No saved home company, a corrupt layout, blocked storage or lost access gives ''.
export function savedHomeCompany(storage, host, companies) {
  const loaded = loadHomeLayout(storage, homeLayoutKey(host), oldHomeOrderKey(host));
  return effectiveHomeCompany(loaded.layout.homeCompany, companies);
}
