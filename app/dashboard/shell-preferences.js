// Pure shell wiring helpers for Numbers & Currency preferences (main.jsx).
//
// No React, DOM or browser globals: storage, scope tokens and events are
// passed in, so Node tests cover token extraction and scope filtering without
// a browser. preferences.js owns the versioned payload, validation and
// scoped storage keys; main.jsx owns only the applied React state.
import {
  NUMBER_PREFERENCES_DEFAULTS, normalizeNumberPreferences, normalizeNumberScope,
  numberPreferencesFromStorageEvent, readNumberPreferences,
} from './preferences.js';

// Approved explicit identity tokens from companies/myAccess() (platform issue
// #417 requests userKey + workspaceKey from the server):
//   { userKey, workspaceKey }                  preferred (#417 fields)
//   { user: { key }, workspace: { key } }      nested host-profile variant
// Display names, roles, e-mail labels, hostname, origin and location are never
// used as tokens. Without both non-blank tokens the scope is null (unscoped:
// defaults are shown, Save applies in-tab only and stores nothing).
export function scopeFromAccessPayload(mine) {
  if (!mine || typeof mine !== 'object' || Array.isArray(mine)) return null;
  const user = mine.userKey ?? mine.user?.key;
  const workspace = mine.workspaceKey ?? mine.workspace?.key;
  return normalizeNumberScope({ user, workspace });
}

// Stable comparison key for a normalized scope; unscoped is empty string.
export function shellScopeKey(scope) {
  const normalized = normalizeNumberScope(scope);
  return normalized ? `${normalized.workspace}|${normalized.user}` : '';
}

// Applied preferences for shell state. Unscoped reads return the documented
// defaults (no legacy migration into an anonymous key); scoped reads use the
// validated versioned payload and fall back on corrupt or blocked storage.
export function readShellNumberPreferences(storage, scope) {
  const normalized = normalizeNumberScope(scope);
  if (!normalized) return normalizeNumberPreferences(NUMBER_PREFERENCES_DEFAULTS);
  return normalizeNumberPreferences(readNumberPreferences(storage, normalized));
}

// Same-tab save notifications are applied only when the save's explicit scope
// matches the shell's current explicit scope. An unscoped save never changes
// a scoped user's display; a scoped save never leaks to another user,
// workspace or to an unscoped shell (for example a stale card after an identity
// change).
export function acceptNumberPreferencesNotification(next, meta, currentScope) {
  const current = normalizeNumberScope(currentScope);
  const origin = normalizeNumberScope(meta?.scope);
  if (current) {
    if (!origin || origin.user !== current.user || origin.workspace !== current.workspace) {
      return null;
    }
  } else if (origin) {
    return null;
  }
  return normalizeNumberPreferences(next);
}

// Cross-tab storage events apply only for the current scope's exact key.
// Unscoped shells ignore every storage event; another user's or workspace's
// key is ignored; a removal or corrupt payload for the current key falls back
// to defaults (as preferences.js documents).
export function numberPreferencesFromStorageEventForScope(event, currentScope) {
  const current = normalizeNumberScope(currentScope);
  if (!current || !event) return null;
  return numberPreferencesFromStorageEvent(event.key, event.newValue, current);
}
