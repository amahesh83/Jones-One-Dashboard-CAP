// In-memory, one-use handoffs between Admin home, the Report rules catalogue
// and Admin Settings. No catalogue rows, setting values, reasons or user IDs
// are kept here, and nothing is ever written to the URL or browser storage.
const EDITABLE_SETTING_IDS = Object.freeze([
  'people.show_creator',
  'diagnostics.record_detail_roles',
  'diagnostics.retention_days',
  'snapshots.rollback_steps',
]);
const EDITABLE_IDS = new Set(EDITABLE_SETTING_IDS);

let pendingSearch = null;
let pendingSetting = null;
let pendingView = null;

export function queueRuleSearch(query) {
  const text = typeof query === 'string' ? query : '';
  pendingSearch = text;
  pendingView = null;
}

// Returns the queued query once and clears it.
export function consumeRuleSearch() {
  const value = pendingSearch;
  pendingSearch = null;
  return value;
}

export function queueSettingHandoff(settingId, view = null) {
  if (typeof settingId !== 'string' || !EDITABLE_IDS.has(settingId)) return false;
  pendingSetting = { id: settingId };
  pendingView = view && typeof view === 'object' ? { ...view } : null;
  pendingSearch = null;
  return true;
}

// Returns the validated setting ID once and clears the pending handoff.
// Admin Settings keeps its own local copy for the lifetime of its mount.
export function consumeSettingHandoff() {
  const id = pendingSetting?.id ?? null;
  pendingSetting = null;
  return typeof id === 'string' && EDITABLE_IDS.has(id) ? id : null;
}

export function peekSettingHandoff() {
  const id = pendingSetting?.id ?? null;
  return typeof id === 'string' && EDITABLE_IDS.has(id) ? id : null;
}

export function clearSettingHandoff() {
  pendingSetting = null;
}

// Catalogue view context used only when returning from Admin Settings.
export function consumeRulesView() {
  const view = pendingView;
  pendingView = null;
  return view && typeof view === 'object' ? view : null;
}

export function clearRulesHandoffs() {
  pendingSearch = null;
  pendingSetting = null;
  pendingView = null;
}
