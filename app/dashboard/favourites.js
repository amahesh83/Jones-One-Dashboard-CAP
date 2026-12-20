// Shared favourites (pinned report ids) for the shell. Only harmless report
// identifiers are stored; no rows, amounts, names, tokens or secrets.
// The canonical key matches the reports library workstream; earlier keys are
// read as a fallback so existing stars survive the upgrade.
export const PINNED_REPORTS_KEY = 'jod-pinned-reports';
export const LEGACY_FAVOURITE_KEYS = Object.freeze(['jod-favourites', 'jod-favourite-reports']);
export const PINNED_LIMIT = 20;
const PREVIEW_STATE_KEY = 'jo.business.v3';
const PREVIEW_CATALOG_IDS = Object.freeze([
  'invoiced', 'paid', 'invoice-timing', 'payables-ageing', 'committed', 'commitment-ageing',
  'open-commitment', 'received', 'po-counts', 'po-overview', 'people', 'down-payment-summary',
  'dpc-chain-list', 'supplier-classes', 'supplier-po-counts', 'fiscal-trend', 'invoiced-by-company',
]);

function readJson(storage, key) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return undefined;
    const raw = storage.getItem(key);
    return typeof raw === 'string' ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
}

function listFrom(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') {
    if (Array.isArray(value.ids)) return value.ids;
    if (Array.isArray(value.pins)) return value.pins;
  }
  return null;
}

export function normalizePinnedIds(raw, validIds, limit = PINNED_LIMIT) {
  if (!Array.isArray(raw)) return [];
  const valid = validIds instanceof Set ? validIds : new Set(Array.isArray(validIds) ? validIds : []);
  if (!validIds) return [];
  const seen = new Set();
  const ids = [];
  for (const id of raw) {
    if (typeof id !== 'string' || seen.has(id) || !valid.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (Number.isInteger(limit) && limit > 0 && ids.length >= limit) break;
  }
  return ids;
}

export function loadPinnedIds(storage, validIds, limit = PINNED_LIMIT) {
  const primary = listFrom(readJson(storage, PINNED_REPORTS_KEY));
  if (primary) {
    const normalized = normalizePinnedIds(primary, validIds, limit);
    if (normalized.length || primary.length === 0) return normalized;
  }
  for (const key of LEGACY_FAVOURITE_KEYS) {
    const list = listFrom(readJson(storage, key));
    if (list) return normalizePinnedIds(list, validIds, limit);
  }
  const preview = readJson(storage, PREVIEW_STATE_KEY);
  if (preview && typeof preview === 'object' && Array.isArray(preview.pins)) {
    const ids = preview.pins.map((value) => (Number.isInteger(value) ? PREVIEW_CATALOG_IDS[value] : value));
    return normalizePinnedIds(ids, validIds, limit);
  }
  return [];
}

export function savePinnedIds(storage, ids) {
  try {
    if (!storage || typeof storage.setItem !== 'function') return false;
    const clean = [];
    for (const id of Array.isArray(ids) ? ids : []) {
      if (typeof id === 'string' && id !== '' && !clean.includes(id)) clean.push(id);
      if (clean.length >= PINNED_LIMIT) break;
    }
    storage.setItem(PINNED_REPORTS_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

export function togglePinnedId(ids, id, limit = PINNED_LIMIT) {
  const current = Array.isArray(ids) ? ids.filter((value) => typeof value === 'string') : [];
  if (typeof id !== 'string' || id === '') return current;
  if (current.includes(id)) return current.filter((value) => value !== id);
  const next = [...current, id];
  return limit > 0 && next.length > limit ? next.slice(next.length - limit) : next;
}
