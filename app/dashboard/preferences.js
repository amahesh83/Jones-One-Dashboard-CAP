// Shared display preferences for the Jones One shell. The storage keys match
// the approved Preferences controls (theme/menu/header plus the V3 amount,
// chart and spacing choices); values are validated before use so a corrupt or
// legacy browser entry falls back to the documented default instead of
// breaking the shell. No rows, amounts, names, tokens or secrets are stored.
//
// Pure helpers only: storage and document objects are passed in, so Node tests
// can exercise the rules without browser globals.

export const PREFERENCE_KEYS = Object.freeze({
  theme: 'jod-theme',
  menu: 'jod-menu',
  header: 'jod-header',
  amountMode: 'jod-amount-mode',
  chartMode: 'jod-chart-mode',
  density: 'jod-density',
});

export const PREFERENCE_DEFAULTS = Object.freeze({
  theme: 'light',
  menu: 'left',
  header: 'regular',
  amountMode: 'compact',
  chartMode: 'line',
  density: 'relaxed',
});

const ALLOWED = Object.freeze({
  theme: ['light', 'dark'],
  menu: ['left', 'top'],
  header: ['regular', 'compact'],
  amountMode: ['compact', 'exact'],
  chartMode: ['line', 'bars'],
  density: ['relaxed', 'compact'],
});

export const PREFERENCE_BY_STORAGE_KEY = Object.freeze(
  Object.fromEntries(Object.entries(PREFERENCE_KEYS).map(([name, key]) => [key, name])),
);

export function normalizePreference(name, value) {
  const allowed = ALLOWED[name];
  if (!allowed) return undefined;
  return allowed.includes(value) ? value : PREFERENCE_DEFAULTS[name];
}

export function readPreference(storage, name) {
  const fallback = PREFERENCE_DEFAULTS[name];
  if (fallback === undefined) return undefined;
  try {
    if (!storage || typeof storage.getItem !== 'function') return fallback;
    return normalizePreference(name, storage.getItem(PREFERENCE_KEYS[name])) ?? fallback;
  } catch {
    return fallback;
  }
}

export function readPreferences(storage) {
  const result = {};
  for (const name of Object.keys(PREFERENCE_DEFAULTS)) result[name] = readPreference(storage, name);
  return result;
}

export function writePreference(storage, name, value) {
  const normalized = normalizePreference(name, value);
  if (normalized === undefined) return undefined;
  try {
    if (storage && typeof storage.setItem === 'function') {
      storage.setItem(PREFERENCE_KEYS[name], normalized);
    }
  } catch {
    // Preferences are a convenience only; storage may be unavailable.
  }
  return normalized;
}

// A browser storage event carries the raw storage key. Returns { name, value }
// for an approved key and null otherwise; removing a key restores its default.
export function preferenceFromStorageEvent(storageKey, newValue) {
  const name = PREFERENCE_BY_STORAGE_KEY[storageKey];
  if (!name) return null;
  const value = newValue === null || newValue === undefined
    ? PREFERENCE_DEFAULTS[name]
    : normalizePreference(name, newValue);
  return { name, value: value ?? PREFERENCE_DEFAULTS[name] };
}

// Mirrors the approved document attributes read by the shared stylesheet and
// the Preferences controls: theme, amount mode, chart mode and compact density.
export function applyPreferencesToDocument(doc, preferences) {
  const root = doc?.documentElement;
  if (!root) return;
  const theme = normalizePreference('theme', preferences?.theme) ?? PREFERENCE_DEFAULTS.theme;
  const amountMode = normalizePreference('amountMode', preferences?.amountMode) ?? PREFERENCE_DEFAULTS.amountMode;
  const chartMode = normalizePreference('chartMode', preferences?.chartMode) ?? PREFERENCE_DEFAULTS.chartMode;
  const density = normalizePreference('density', preferences?.density) ?? PREFERENCE_DEFAULTS.density;
  if (root.dataset) root.dataset.theme = theme;
  else root.setAttribute?.('data-theme', theme);
  root.setAttribute?.('data-amount-mode', amountMode);
  root.setAttribute?.('data-chart-mode', chartMode);
  if (typeof root.toggleAttribute === 'function') root.toggleAttribute('data-dense', density === 'compact');
  else if (density === 'compact') root.setAttribute?.('data-dense', '');
  else root.removeAttribute?.('data-dense');
}
