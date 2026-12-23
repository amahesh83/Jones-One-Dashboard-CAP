// Shared display preferences for the Jones One shell. The storage keys match
// the approved Preferences controls (theme/menu/header plus the V3 amount,
// chart and spacing choices); values are validated before use so a corrupt or
// legacy browser entry falls back to the documented default instead of
// breaking the shell. No rows, amounts, names, tokens or secrets are stored.
//
// Pure helpers only: storage and document objects are passed in, so Node tests
// can exercise the rules without browser globals.
import {
  CURRENCY_DISPLAYS, DECIMAL_PLACE_OPTIONS, DISPLAY_MODES, GROUPING_STYLES,
  NEGATIVE_STYLES, NUMBER_FORMAT_DEFAULTS, PERCENT_DIGIT_OPTIONS,
} from './number-format.js';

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

// --- Numbers & Currency preferences (versioned, scoped per user/workspace) ---
//
// Integration contract for main.jsx / later report lanes:
//   * const scope = { user: authenticatedUserId, workspace: workspaceId };
//     Both tokens are required. Without either token readNumberPreferences
//     returns defaults and writeNumberPreferences writes nothing, so two users
//     (or workspaces) on one device never share or leak a stored format.
//   * const applied = readNumberPreferences(storage, scope);
//     subscribeNumberPreferences((next) => setNumberPreferences(next));
//   * Pass { applied, scope } as numberPreferences / numberPreferencesScope
//     plus onNumberPreferencesChange to SettingsPage; its Save calls
//     saveNumberPreferences(), which writes only the six validated fields and
//     notifies every mounted subscriber without refetching data.
//   * Existing theme/menu/header/amountMode/chartMode/density keys above stay
//     untouched. When the versioned payload is missing, a valid legacy
//     jod-amount-mode (compact/exact) seeds the display choice once; the
//     legacy jod-chart-mode value is reported for callers and remains valid.
//   * main.jsx wires this through shell-preferences.js: scopeFromAccessPayload
//     reads the explicit myAccess userKey/workspaceKey, readShellNumberPreferences
//     applies the scoped payload, the same-tab subscription and scoped storage
//     event apply live updates without refetching, and Settings Save calls
//     saveNumberPreferences(), which writes only the six validated fields and
//     notifies every mounted subscriber. Standalone callers still supply the
//     explicit user and workspace tokens; no hostname fallback is used.
// No amounts, rows, names, keys, tokens or other business data are stored here.

export const NUMBER_PREFERENCES_VERSION = 1;
export const NUMBER_PREFERENCES_KEY_PREFIX = 'jod-number-format';

export const NUMBER_PREFERENCES_DEFAULTS = Object.freeze({
  grouping: NUMBER_FORMAT_DEFAULTS.grouping,
  decimalPlaces: NUMBER_FORMAT_DEFAULTS.decimalPlaces,
  display: NUMBER_FORMAT_DEFAULTS.display,
  currencyDisplay: NUMBER_FORMAT_DEFAULTS.currencyDisplay,
  negativeStyle: NUMBER_FORMAT_DEFAULTS.negativeStyle,
  percentDigits: NUMBER_FORMAT_DEFAULTS.percentDigits,
});

function normalizeScopeToken(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 200) return null;
  return trimmed.toLowerCase();
}

// Accept either { user, workspace } or { userKey, workspaceKey }. Both are
// required; returns null when the caller has no user or workspace identity.
export function normalizeNumberScope(scope, fallback = {}) {
  const source = scope && typeof scope === 'object' ? scope : {};
  const other = fallback && typeof fallback === 'object' ? fallback : {};
  const user = normalizeScopeToken(
    source.user ?? source.userKey ?? other.user ?? other.userKey,
  );
  const workspace = normalizeScopeToken(
    source.workspace ?? source.workspaceKey ?? other.workspace ?? other.workspaceKey,
  );
  if (!user || !workspace) return null;
  return Object.freeze({ user, workspace });
}

export function numberPreferencesStorageKey(scope, fallback = {}) {
  const normalized = normalizeNumberScope(scope, fallback);
  if (!normalized) return null;
  return `${NUMBER_PREFERENCES_KEY_PREFIX}:v${NUMBER_PREFERENCES_VERSION}`
    + `:${encodeURIComponent(normalized.workspace)}:${encodeURIComponent(normalized.user)}`;
}

// Resolve the Settings Numbers & Currency scope from explicitly supplied
// tokens only. There is deliberately no hostname/location fallback: an absent
// workspace token stays unscoped, so Save applies in-tab only and writes no
// shared key.
export function resolveNumberPreferenceScope(scope, userKey, workspaceKey) {
  const explicit = scope && typeof scope === 'object' ? scope : {};
  return normalizeNumberScope({
    user: explicit.user ?? explicit.userKey ?? userKey,
    workspace: explicit.workspace ?? explicit.workspaceKey ?? workspaceKey,
  });
}

// Escape cancels the draft except inside an open native select, where Escape
// closes the option list rather than discarding the whole preferences draft.
export function shouldCancelNumberDraftOnEscape(event, dirty) {
  if (!dirty || !event || event.key !== 'Escape') return false;
  const tagName = event.target?.tagName;
  return !(typeof tagName === 'string' && tagName.toUpperCase() === 'SELECT');
}

function normalizeGroupingValue(value) {
  if (value === false || value === 'off' || value === 'none') return 'none';
  return GROUPING_STYLES.includes(value) ? value : NUMBER_PREFERENCES_DEFAULTS.grouping;
}

function normalizeDecimalPlacesValue(value) {
  if (value === 'original' || value === 'currency') return value;
  let candidate = value;
  if (typeof candidate === 'string' && /^\d+$/.test(candidate)) candidate = Number(candidate);
  return Number.isInteger(candidate) && DECIMAL_PLACE_OPTIONS.includes(candidate)
    ? candidate : NUMBER_PREFERENCES_DEFAULTS.decimalPlaces;
}

function normalizePercentDigitsValue(value) {
  let candidate = value;
  if (typeof candidate === 'string' && /^\d+$/.test(candidate)) candidate = Number(candidate);
  return Number.isInteger(candidate) && PERCENT_DIGIT_OPTIONS.includes(candidate)
    ? candidate : NUMBER_PREFERENCES_DEFAULTS.percentDigits;
}

// Validate each field independently and rebuild only the approved fields, so
// one corrupt field falls back to its default and extra stored data is ignored.
export function normalizeNumberPreferences(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return {
    grouping: normalizeGroupingValue(source.grouping),
    decimalPlaces: normalizeDecimalPlacesValue(source.decimalPlaces ?? source.precision),
    display: DISPLAY_MODES.includes(source.display)
      ? source.display : NUMBER_PREFERENCES_DEFAULTS.display,
    currencyDisplay: CURRENCY_DISPLAYS.includes(source.currencyDisplay)
      ? source.currencyDisplay : NUMBER_PREFERENCES_DEFAULTS.currencyDisplay,
    negativeStyle: NEGATIVE_STYLES.includes(source.negativeStyle)
      ? source.negativeStyle : NUMBER_PREFERENCES_DEFAULTS.negativeStyle,
    percentDigits: normalizePercentDigitsValue(source.percentDigits),
  };
}

function readLegacyChoice(storage, key, allowed) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return null;
    const value = storage.getItem(key);
    return allowed.includes(value) ? value : null;
  } catch {
    return null;
  }
}

// Read the legacy V3 choices without modifying them. Theme, menu, header,
// density and overrides keep using their existing keys and helpers above.
export function readLegacyNumberPreferences(storage) {
  return {
    amountMode: readLegacyChoice(storage, PREFERENCE_KEYS.amountMode, ['compact', 'exact']),
    chartMode: readLegacyChoice(storage, PREFERENCE_KEYS.chartMode, ['line', 'bars']),
  };
}

// Migrate a legacy amount mode into the new display choice. Chart mode stays
// under jod-chart-mode (reported by readLegacyNumberPreferences) so the
// existing Charts control keeps working unchanged.
export function migrateNumberPreferences(legacy = {}) {
  const base = normalizeNumberPreferences(NUMBER_PREFERENCES_DEFAULTS);
  const amountMode = legacy && typeof legacy === 'object' ? legacy.amountMode : null;
  if (amountMode === 'exact') return { ...base, display: 'exact' };
  if (amountMode === 'compact') return { ...base, display: 'compact' };
  return base;
}

function corruptInspection(reason, scope, key, legacy) {
  return {
    present: true,
    preferences: normalizeNumberPreferences(NUMBER_PREFERENCES_DEFAULTS),
    status: 'corrupt',
    reason,
    scope,
    key,
    legacy,
  };
}

// Inspect effective preferences with a distinct status:
// 'stored' (valid versioned payload), 'migrated' (legacy amountMode seeded the
// display choice), 'defaults' (nothing saved), 'corrupt' (fallback showed),
// 'blocked' (storage threw or is unavailable) or 'unscoped' (no user/workspace).
export function inspectNumberPreferences(storage, scope, fallback = {}) {
  const normalizedScope = normalizeNumberScope(scope, fallback);
  const defaults = normalizeNumberPreferences(NUMBER_PREFERENCES_DEFAULTS);
  if (!normalizedScope) {
    return {
      present: false,
      preferences: defaults,
      status: 'unscoped',
      reason: 'Numbers & Currency preferences need both a signed-in user and a workspace.',
      scope: null,
      key: null,
      legacy: null,
    };
  }
  const key = numberPreferencesStorageKey(normalizedScope);
  const legacy = readLegacyNumberPreferences(storage);
  let raw;
  try {
    if (!storage || typeof storage.getItem !== 'function') {
      return {
        present: false,
        preferences: defaults,
        status: 'blocked',
        reason: 'Preferences storage is unavailable; defaults are shown.',
        scope: normalizedScope,
        key,
        legacy,
      };
    }
    raw = storage.getItem(key);
  } catch {
    return {
      present: false,
      preferences: defaults,
      status: 'blocked',
      reason: 'Preferences storage is blocked; defaults are shown.',
      scope: normalizedScope,
      key,
      legacy,
    };
  }
  if (raw === null || raw === undefined) {
    if (legacy.amountMode) {
      return {
        present: false,
        preferences: migrateNumberPreferences(legacy),
        status: 'migrated',
        reason: null,
        scope: normalizedScope,
        key,
        legacy,
      };
    }
    return {
      present: false,
      preferences: defaults,
      status: 'defaults',
      reason: null,
      scope: normalizedScope,
      key,
      legacy,
    };
  }
  if (typeof raw !== 'string' || raw.trim() === '') {
    return corruptInspection(
      'Saved number preferences were empty or malformed; defaults are shown.',
      normalizedScope, key, legacy,
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return corruptInspection(
      'Saved number preferences were not valid JSON; defaults are shown.',
      normalizedScope, key, legacy,
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
    || parsed.version !== NUMBER_PREFERENCES_VERSION) {
    return corruptInspection(
      'Saved number preferences have an unsupported shape or version; defaults are shown.',
      normalizedScope, key, legacy,
    );
  }
  return {
    present: true,
    preferences: normalizeNumberPreferences(parsed),
    status: 'stored',
    reason: null,
    scope: normalizedScope,
    key,
    legacy,
  };
}

// What the app applies. The old jod-amount-mode key was also written with its
// default on every load (AUD-39), so "compact" there is not evidence of a
// choice. Only "exact", which takes a user action, is carried over. Nothing
// stored is changed, and a saved number format still wins.
export function inspectAppliedNumberPreferences(storage, scope, fallback = {}) {
  const result = inspectNumberPreferences(storage, scope, fallback);
  if (result.status !== 'migrated' || result.legacy.amountMode === 'exact') return result;
  return { ...result, preferences: normalizeNumberPreferences(NUMBER_PREFERENCES_DEFAULTS), status: 'defaults' };
}

export function readNumberPreferences(storage, scope, fallback = {}) {
  return inspectNumberPreferences(storage, scope, fallback).preferences;
}

// Rebuild the stored object with only the six versioned display fields.
export function serializeNumberPreferences(preferences) {
  const normalized = normalizeNumberPreferences(preferences);
  return JSON.stringify({
    version: NUMBER_PREFERENCES_VERSION,
    grouping: normalized.grouping,
    decimalPlaces: normalized.decimalPlaces,
    display: normalized.display,
    currencyDisplay: normalized.currencyDisplay,
    negativeStyle: normalized.negativeStyle,
    percentDigits: normalized.percentDigits,
  });
}

export function writeNumberPreferences(storage, preferences, scope, fallback = {}) {
  const normalized = normalizeNumberPreferences(preferences);
  const normalizedScope = normalizeNumberScope(scope, fallback);
  if (!normalizedScope) return { written: false, preferences: normalized, reason: 'unscoped' };
  const key = numberPreferencesStorageKey(normalizedScope);
  try {
    if (!storage || typeof storage.setItem !== 'function') {
      return { written: false, preferences: normalized, reason: 'blocked' };
    }
    storage.setItem(key, serializeNumberPreferences(normalized));
    return { written: true, preferences: normalized, reason: null };
  } catch {
    return { written: false, preferences: normalized, reason: 'blocked' };
  }
}

export function clearNumberPreferences(storage, scope, fallback = {}) {
  const normalizedScope = normalizeNumberScope(scope, fallback);
  if (!normalizedScope) return false;
  const key = numberPreferencesStorageKey(normalizedScope);
  try {
    if (!storage || typeof storage.removeItem !== 'function') return false;
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function numberPreferencesFromStorageEvent(storageKey, newValue, scope, fallback = {}) {
  const normalizedScope = normalizeNumberScope(scope, fallback);
  if (!normalizedScope || numberPreferencesStorageKey(normalizedScope) !== storageKey) return null;
  const defaults = normalizeNumberPreferences(NUMBER_PREFERENCES_DEFAULTS);
  if (newValue === null || newValue === undefined) return defaults;
  try {
    const parsed = JSON.parse(newValue);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
      || parsed.version !== NUMBER_PREFERENCES_VERSION) return defaults;
    return normalizeNumberPreferences(parsed);
  } catch {
    return defaults;
  }
}

const numberPreferenceListeners = new Set();

// Same-app live updates without a refetch. Returns an unsubscribe function.
export function subscribeNumberPreferences(listener) {
  if (typeof listener !== 'function') return () => {};
  numberPreferenceListeners.add(listener);
  return () => { numberPreferenceListeners.delete(listener); };
}

export function notifyNumberPreferencesChanged(preferences, meta = {}) {
  const normalized = normalizeNumberPreferences(preferences);
  for (const listener of [...numberPreferenceListeners]) {
    try {
      listener(normalized, meta);
    } catch {
      // A subscriber cannot break saving or the settings screen.
    }
  }
  return normalized;
}

// Save + notify in one call for Settings' Save button. Writes only when the
// scope has both user and workspace; always notifies mounted subscribers so
// the current tab updates immediately even if storage is blocked.
export function saveNumberPreferences(storage, preferences, scope, fallback = {}, meta = {}) {
  const result = writeNumberPreferences(storage, preferences, scope, fallback);
  notifyNumberPreferencesChanged(result.preferences, {
    ...meta,
    scope: normalizeNumberScope(scope, fallback),
    written: result.written,
  });
  return result;
}
