// Pure helpers and local read-only metadata for the Admin Settings page.
//
// Everything here is plain JavaScript with no server imports and no I/O so it
// can be unit-tested in Node and bundled by the screen build unchanged.
//
// NOTE: the metadata below documents the seven settings registered at this
// revision and their verified consumers (C2V). It is a temporary local,
// read-only map: the server catalogue endpoint tracked in issue #430 will
// later replace it. Until then, keep these statements aligned with the server
// registry and the consumer code in srv/ and load/. Never claim an effect that
// is not proven in those files.

// Exact owner-approved wording for the three quarantined E-1/E-2 settings.
export const QUARANTINE_NOTICE = 'This setting is not currently applied to reports.';
export const QUARANTINE_REASON = 'Kept for compatibility. Changing it would not change any report.';

// E-1/E-2: registered and stored for compatibility, but no runtime report
// consumer reads them. The UI must not offer save/reset controls for these.
export const QUARANTINED_SETTINGS = Object.freeze([
  'committed.categories',
  'committed.included_states',
  'timing.overdue_tolerance_days',
]);

const QUARANTINED = new Set(QUARANTINED_SETTINGS);

// Local C2V metadata for the current seven keys. Status and timing are plain
// English and match the verified consumers on main 4fc386d (see pack 16,
// 04-Experience.md, 11-Catalogue-disposition.csv and plan section 4.3).
export const SETTING_META = Object.freeze({
  'people.show_creator': Object.freeze({
    editable: true,
    statusLabel: 'Editable',
    statusDetail: 'Editable setting with verified consumers.',
    timingShort: 'Off hides creator IDs on the next read; on needs a new People publication and privacy approval.',
    timing: 'Turning this off hides creator IDs on the next People read, even for versions already published. Turning it on only shows creator IDs after a new People publication is built and published; existing publications keep hiding them.',
    consumer: 'People build/publication (srv/core-people.ts, creatorGroupsFor) and every People service read (srv/people-service.ts, before and after READ Groups).',
    defaultText: 'Default is No (false), stored as one global override in jod.settings.Values. There is no per-company override yet.',
    privacyNote: 'Privacy D7/DPIA approval remains mandatory before real creator or requester details are shown. This setting only controls display of existing authorized data; it does not grant access.',
    examples: ['No (service default): creator IDs stay hidden; classification counts remain available.', 'Yes: creator IDs appear for groups only after a new People publication; D7/DPIA approval is still required.'],
    rangeHint: 'Choose Yes or No. The service stores true or false.',
    searchTerms: 'people creator privacy d7 dpia',
  }),
  'diagnostics.record_detail_roles': Object.freeze({
    editable: true,
    statusLabel: 'Editable',
    statusDetail: 'Editable setting with a verified per-request consumer.',
    timingShort: 'Applies on the next diagnostic request; the server checks this on every request.',
    timing: 'Applies on the next diagnostic request. The diagnostics service reads this setting on every request, so a changed role list is checked immediately for summary, detail, CSV, run log and exception reports.',
    consumer: 'srv/admin-diagnostics.ts (AdminDiagnosticsService handlers) calls settingValue(db, "diagnostics.record_detail_roles") on each request to gate diagnostic capabilities.',
    defaultText: 'Default is ["technical", "admin"], stored as one global override in jod.settings.Values. The admin role includes super admins, who must also hold the admin role.',
    privacyNote: null,
    examples: ['["technical", "admin"] (service default): technical and admin roles may see record-level problems and download the run log.', 'Adding viewer allows viewers to see document-level run problems; removing a role denies it on the next request.'],
    rangeHint: 'Choose one or more roles. At least one role is required; saved in the fixed order viewer, analyst, technical, admin.',
    searchTerms: 'diagnostics roles permissions run log record detail csv exception',
  }),
  'diagnostics.retention_days': Object.freeze({
    editable: true,
    statusLabel: 'Editable',
    statusDetail: 'Editable setting with a verified retention-sweep consumer.',
    timingShort: 'Applies on the next retention sweep; the sweeper re-reads this setting each sweep.',
    timing: 'Applies on the next retention sweep. The retention sweeper re-reads this setting on every sweep and removes run problems and run logs older than this many days. Settings history is not deleted by this sweep.',
    consumer: 'srv/diagnostics-retention.ts (cleanupDiagnostics and startRetentionSweeper) reads settingValue(db, "diagnostics.retention_days") on each sweep.',
    defaultText: 'Default is 30 days, stored as one global override in jod.settings.Values. Operations retention policy and legal hold remain a separate operations decision.',
    privacyNote: null,
    examples: ['30 (service default): run problems and run logs older than 30 days are removed by the next sweep if unreferenced.', '365: keeps the longest allowed period; the next sweep removes only older unreferenced records.'],
    rangeHint: 'Enter a whole number of days from 1 to 365 inclusive (whole numbers only).',
    searchTerms: 'diagnostics retention cleanup clean-up sweep logs days',
  }),
  'snapshots.rollback_steps': Object.freeze({
    editable: true,
    statusLabel: 'Editable',
    statusDetail: 'Editable setting with a verified snapshot-overview consumer.',
    timingShort: 'Applies to the next snapshot overview and rollback choices; versions are never deleted.',
    timing: 'Applies to the next snapshot overview and rollback choices. The snapshot overview limits the rollback chain shown to this many earlier versions, offered one at a time. Published versions are never deleted, and this setting never triggers a rollback. It is separate from future business-rule policy rollback.',
    consumer: 'srv/admin-snapshots.ts (snapshotOverview) slices the rollback chain by settingValue(db, "snapshots.rollback_steps"); srv/publish.ts (rollbackChain) supplies the chain. The rollback action uses a validated target.',
    defaultText: 'Default is 2 previous versions, stored as one global override in jod.settings.Values.',
    privacyNote: null,
    examples: ['2 (service default): the overview offers up to two earlier versions, one at a time.', '5: offers up to five earlier versions; no published version is deleted and no rollback runs automatically.'],
    rangeHint: 'Enter a whole number of versions from 1 to 5 inclusive (whole numbers only).',
    searchTerms: 'snapshots rollback versions history restore publish',
  }),
  'committed.categories': Object.freeze({
    editable: false,
    statusLabel: 'Read-only · not applied to reports',
    statusDetail: 'Read-only: no active runtime consumer.',
    timingShort: 'Not applied to any report. Stored for compatibility only.',
    timing: QUARANTINE_NOTICE,
    consumer: 'No active runtime consumer. Committed, Open Commitment, Commitment Ageing, PO counts, Lifecycle and Allocation builds use hardcoded categories ["PO"] (srv/core-committed.ts, srv/core-open-commitment.ts, openLedgerInput).',
    defaultText: 'Stored default is ["PO"], kept for compatibility. The stored row is not read by any report build or measure.',
    privacyNote: null,
    examples: ['Stored value stays preserved. Changing it would not change any report.'],
    rangeHint: null,
    searchTerms: 'committed categories order types po scheduling agreement quarantine read-only',
  }),
  'committed.included_states': Object.freeze({
    editable: false,
    statusLabel: 'Read-only · not applied to reports',
    statusDetail: 'Read-only: no active runtime consumer.',
    timingShort: 'Not applied to any report. Stored for compatibility only.',
    timing: QUARANTINE_NOTICE,
    consumer: 'No active runtime consumer. Committed and Open Commitment builds use hardcoded line states ["ACTIVE"] (srv/core-committed.ts, srv/core-open-commitment.ts, openLedgerInput).',
    defaultText: 'Stored default is ["ACTIVE"], kept for compatibility. The stored row is not read by any report build or measure.',
    privacyNote: null,
    examples: ['Stored value stays preserved. Changing it would not change any report.'],
    rangeHint: null,
    searchTerms: 'committed states active blocked unreleased order lines quarantine read-only',
  }),
  'timing.overdue_tolerance_days': Object.freeze({
    editable: false,
    statusLabel: 'Read-only · not applied to reports',
    statusDetail: 'Read-only: no active runtime consumer.',
    timingShort: 'Not applied to any report. Stored for compatibility only.',
    timing: QUARANTINE_NOTICE,
    consumer: 'No active runtime consumer. The isOverdue helper has no caller in services or load jobs; the timing report measures invoice lag, not overdue, and AP ageing is not overdue. Never connect this setting to those reports.',
    defaultText: 'Stored default is 3, kept for compatibility. The stored row is not read by any report build or measure.',
    privacyNote: null,
    examples: ['Stored value stays preserved. Changing it would not change any report.'],
    rangeHint: null,
    searchTerms: 'delivery timing overdue tolerance days quarantine read-only',
  }),
});

const UNKNOWN_META = Object.freeze({
  editable: true,
  statusLabel: 'Editable',
  statusDetail: 'Setting not described in the local metadata map; it is shown with the generic JSON editor.',
  timingShort: 'Effect and timing are not described yet; follow the service definition and consumer.',
  timing: 'No local explanation is available for this setting. Its current, default and last-change values come from the settings service; validation and saving stay on the service.',
  consumer: 'Consumer not listed in the local read-only metadata map. The service remains the source of truth.',
  defaultText: 'Default value is shown exactly as returned by the settings service.',
  privacyNote: null,
  examples: [],
  rangeHint: null,
  searchTerms: '',
});

// The control shape for the definitions in srv/admin-settings-registry.ts at
// this revision. Labels, help, current values, defaults and groups always come
// from the settings service; an unknown future setting falls back to a JSON
// text editor. Numeric ranges are read from the runtime help text when it
// states them, else from this fallback. The option sets below mirror
// srv/admin-settings-registry.ts; the server still validates every value.
export const EDITOR_CONFIG = Object.freeze({
  'timing.overdue_tolerance_days': Object.freeze({
    kind: 'number', min: 0, max: 30, unit: 'days',
    message: 'The tolerance must be a whole number of days from 0 to 30',
  }),
  'committed.categories': Object.freeze({
    kind: 'list', options: Object.freeze(['PO', 'SCHEDULING_AGREEMENT']),
    emptyMessage: 'Committed categories must be a non-empty list of words',
  }),
  'committed.included_states': Object.freeze({
    kind: 'list', options: Object.freeze(['ACTIVE', 'BLOCKED', 'UNRELEASED']),
    required: Object.freeze(['ACTIVE']),
    emptyMessage: 'Committed states must be a non-empty list of words',
    requiredMessage: 'Committed states must include ACTIVE',
  }),
  'diagnostics.record_detail_roles': Object.freeze({
    kind: 'list', options: Object.freeze(['viewer', 'analyst', 'technical', 'admin']),
    emptyMessage: 'Record-detail roles must be a non-empty list of words',
  }),
  'diagnostics.retention_days': Object.freeze({
    kind: 'number', min: 1, max: 365, unit: 'days',
    message: 'The retention must be a whole number of days from 1 to 365',
  }),
  'snapshots.rollback_steps': Object.freeze({
    kind: 'number', min: 1, max: 5, unit: 'versions',
    message: 'The number of versions must be a whole number from 1 to 5',
  }),
  'people.show_creator': Object.freeze({
    kind: 'boolean',
    message: 'The creator display setting must be true or false',
  }),
});

export function groupHeadingId(group) {
  const text = typeof group === 'string' ? group : '';
  return `admin-settings-group-${Array.from(text, (character) => character.codePointAt(0).toString(16)).join('-') || 'unknown'}`;
}

export function editorIdFor(settingOrName) {
  const name = typeof settingOrName === 'string' ? settingOrName : settingOrName?.name;
  const hex = Array.from(String(name ?? ''), (character) => character.codePointAt(0).toString(16)).join('-') || 'unknown';
  return `admin-setting-value-${hex}`;
}

export function isQuarantined(name) {
  return typeof name === 'string' && QUARANTINED.has(name);
}

export function metaFor(settingOrName) {
  const name = typeof settingOrName === 'string' ? settingOrName : settingOrName?.name;
  return (typeof name === 'string' && SETTING_META[name]) || UNKNOWN_META;
}

export function display(value) {
  return value === null || value === undefined || value === '' ? 'Not available' : String(value);
}

export function normalizeRaw(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value); } catch { return String(value); }
}

export function parseJson(value) {
  if (typeof value !== 'string') {
    // Already parsed values (for example a mock returning a boolean or number).
    return value;
  }
  try { return JSON.parse(value); } catch { return undefined; }
}

export function parseList(value) {
  if (Array.isArray(value)) return value.filter((item) => typeof item === 'string');
  const parsed = parseJson(value);
  return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
}

// A service boolean is JSON text ("true"/"false"). Some fixtures also return a
// real boolean. Never treat the string "false" as truthy.
export function parseBoolean(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === 'true') return true;
    if (trimmed === 'false') return false;
    const parsed = parseJson(trimmed);
    if (typeof parsed === 'boolean') return parsed;
  }
  return undefined;
}

export function editorFor(setting) {
  if (!setting || typeof setting !== 'object') return { kind: 'json' };
  const config = EDITOR_CONFIG[setting.name];
  const value = parseJson(setting.value);
  const defaultValue = parseJson(setting.default_value);
  let kind = config?.kind;
  if (!kind) {
    if (typeof value === 'number') kind = 'number';
    else if (Array.isArray(value)) kind = 'list';
    else kind = 'json';
  }
  if (kind === 'number') {
    const range = /\b(\d+)\s+to\s+(\d+)\b/.exec(String(setting.help ?? ''));
    const runtimeMin = range ? Number(range[1]) : undefined;
    const runtimeMax = range ? Number(range[2]) : undefined;
    const min = Number.isInteger(runtimeMin) ? runtimeMin : config?.min;
    const max = Number.isInteger(runtimeMax) ? runtimeMax : config?.max;
    return {
      kind: 'number',
      min,
      max,
      unit: config?.unit ?? 'units',
      message: config?.message ?? `Enter a whole number${Number.isInteger(min) && Number.isInteger(max) ? ` from ${min} to ${max}` : ''}.`,
    };
  }
  if (kind === 'list') {
    const options = [];
    const add = (item) => { if (typeof item === 'string' && !options.includes(item)) options.push(item); };
    (config?.options ?? []).forEach(add);
    (Array.isArray(defaultValue) ? defaultValue : []).forEach(add);
    (Array.isArray(value) ? value : []).forEach(add);
    return {
      kind: 'list',
      options,
      required: config?.required ?? [],
      emptyMessage: config?.emptyMessage ?? 'Choose at least one option.',
      requiredMessage: config?.requiredMessage ?? 'A required option must stay selected.',
    };
  }
  if (kind === 'boolean') {
    return {
      kind: 'boolean',
      message: config?.message ?? 'Choose Yes or No.',
    };
  }
  return { kind: 'json' };
}

export function canonicalList(editor, selected) {
  return JSON.stringify(editor.options.filter((option) => selected.includes(option)));
}

export function initialDraft(editor, setting) {
  if (editor.kind === 'boolean') {
    const current = parseBoolean(setting?.value);
    if (current !== undefined) return current ? 'true' : 'false';
    const fallback = parseBoolean(setting?.default_value);
    return fallback === true ? 'true' : 'false';
  }
  return normalizeRaw(setting?.value);
}

export function canonicalCurrent(editor, setting) {
  if (editor.kind === 'boolean') {
    const parsed = parseBoolean(setting?.value);
    return parsed === undefined ? '' : parsed ? 'true' : 'false';
  }
  if (editor.kind === 'list') {
    return canonicalList(editor, parseList(setting?.value));
  }
  if (editor.kind === 'number') {
    const parsed = typeof setting?.value === 'number' ? setting.value : parseJson(setting?.value);
    if (Number.isInteger(parsed)) return JSON.stringify(parsed);
    return normalizeRaw(setting?.value);
  }
  return normalizeRaw(setting?.value);
}

export function isChanged(editor, setting, draft) {
  if (editor.kind === 'list') {
    return canonicalList(editor, parseList(draft)) !== canonicalCurrent(editor, setting);
  }
  return normalizeRaw(draft) !== canonicalCurrent(editor, setting);
}

export function validateDraft(editor, draft) {
  if (editor.kind === 'number') {
    const raw = String(draft ?? '').trim();
    const number = Number(raw);
    if (raw === '' || !Number.isInteger(number)) return { error: editor.message };
    if (Number.isInteger(editor.min) && number < editor.min) return { error: editor.message };
    if (Number.isInteger(editor.max) && number > editor.max) return { error: editor.message };
    return { value: JSON.stringify(number) };
  }
  if (editor.kind === 'list') {
    const selected = parseList(draft);
    const canonical = JSON.parse(canonicalList(editor, selected));
    if (!canonical.length) return { error: editor.emptyMessage };
    if (editor.required.some((item) => !canonical.includes(item))) return { error: editor.requiredMessage };
    return { value: canonicalList(editor, selected) };
  }
  if (editor.kind === 'boolean') {
    const selected = typeof draft === 'boolean' ? draft : parseBoolean(draft);
    if (selected === undefined) return { error: editor.message };
    return { value: selected ? 'true' : 'false' };
  }
  return { value: draft };
}

export function editorRows(value) {
  try { return Array.isArray(JSON.parse(value)) ? 3 : 1; } catch { return 2; }
}

export function lastChange(setting) {
  if (!setting) return 'Not available';
  if (setting.is_default === true) return 'Not available';
  const parts = [setting.changed_by, setting.changed_at]
    .filter((value) => value !== null && value !== undefined && value !== '')
    .map(String);
  return parts.length ? parts.join(' · ') : 'Not available';
}

export function settingState(isDefault) {
  if (isDefault === true) return 'Using default';
  if (isDefault === false) return 'Changed';
  return 'Not available';
}

// Searchable text for one setting: label, name, help, group and optional
// search terms from the local metadata. Missing fields never throw.
export function settingSearchText(setting) {
  const meta = metaFor(setting);
  return [
    setting?.label,
    setting?.name,
    setting?.help,
    setting?.group,
    meta.searchTerms,
  ].filter((part) => part !== null && part !== undefined && part !== '')
    .map((part) => String(part).toLowerCase())
    .join(' ');
}

export function filterSettings(rows, query) {
  const list = Array.isArray(rows) ? rows : [];
  const tokens = String(query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return list.slice();
  return list.filter((setting) => {
    const text = settingSearchText(setting);
    return tokens.every((token) => text.includes(token));
  });
}

export function searchSummary(total, shown, query) {
  const trimmed = String(query ?? '').trim();
  if (!total) return 'No settings were returned.';
  if (!trimmed) return `Showing all ${total} settings.`;
  if (!shown) return `No settings match “${trimmed}”.`;
  return `Showing ${shown} of ${total} settings for “${trimmed}”.`;
}

export function rangeText(editor) {
  if (Number.isInteger(editor.min) && Number.isInteger(editor.max)) return `${editor.min} to ${editor.max}`;
  return '';
}
