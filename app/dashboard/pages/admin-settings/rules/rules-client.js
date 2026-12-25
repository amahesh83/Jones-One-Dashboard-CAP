// Pure helpers and UI-only metadata for the Admin Settings page.
//
// Everything here is plain JavaScript with no server imports and no I/O so it
// can be unit-tested in Node and bundled by the screen build unchanged.
//
// Server truth comes from settings/list() (#438) and the read-only rules
// catalogue (#439). Local metadata holds only input hints, examples, option
// labels and search terms; it never decides editability, consumer status or
// effective timing. Missing, malformed or contradictory server eligibility
// fails closed to read-only.

// Exact owner-approved wording for settings with no active report consumer.
export const QUARANTINE_NOTICE = 'This setting is not currently applied to reports.';

// The screen ships typed editors and validation for these settings.
// Server eligibility alone is not enough: an unknown or mistyped setting must
// stay read-only until the UI knows how to validate it.
export const KNOWN_EDITABLE_SETTINGS = Object.freeze([
  'people.show_creator',
  'diagnostics.record_detail_roles',
  'diagnostics.retention_days',
  'snapshots.rollback_steps',
  'currency.eur_rate_type',
  'intercompany.migration_document_types',
]);
const KNOWN_EDITABLE = new Set(KNOWN_EDITABLE_SETTINGS);

// Human-readable names for enumerated values shown on screen. Exact values
// are kept in the collapsed Technical reference section.
const OPTION_LABELS = Object.freeze({
  'currency.eur_rate_type': Object.freeze({
    EURX: 'EURX (the usual one)',
    M: 'M',
    P: 'P',
  }),
  'committed.categories': Object.freeze({
    PO: 'Purchase orders',
    SCHEDULING_AGREEMENT: 'Scheduling agreements',
  }),
  'committed.included_states': Object.freeze({
    ACTIVE: 'Active',
    BLOCKED: 'Blocked',
    UNRELEASED: 'Not yet released',
  }),
  'diagnostics.record_detail_roles': Object.freeze({
    viewer: 'Viewer',
    analyst: 'Analyst',
    technical: 'Technical',
    admin: 'Admin',
  }),
});

// UI-only metadata. Server fields supply label, help, values, eligibility,
// consumer status and effective timing; these hints and examples only help
// the user enter a valid value.
export const UI_META = Object.freeze({
  'currency.eur_rate_type': Object.freeze({
    privacyNote: null,
    examples: ['A report that has no EUR figures for a rate type says so and shows none.'],
    rangeHint: 'Used by every report in Group EUR from the next read. Document and company currency figures do not change.',
    searchTerms: 'currency eur group exchange rate type eurx',
  }),
  'intercompany.migration_document_types': Object.freeze({
    privacyNote: null,
    examples: ['ZZ (service default): entries of the SAP type for migration uploads are shown apart.'],
    rangeHint: 'Two letters or digits each, separated by commas. Leave it empty to treat no entry as migration.',
    searchTerms: 'intercompany migration document type upload zz',
  }),
  'people.show_creator': Object.freeze({
    privacyNote: 'Privacy D7/DPIA approval remains mandatory before real creator or requester details are shown. This setting only controls display of existing authorized data; it does not grant access.',
    examples: ['No (service default): creator IDs stay hidden; classification counts remain available.'],
    rangeHint: 'Off hides IDs on the next read. On requires privacy approval and a new publication.',
    searchTerms: 'people creator privacy d7 dpia',
  }),
  'diagnostics.record_detail_roles': Object.freeze({
    privacyNote: null,
    examples: ['Adding viewer allows viewers to see document-level run problems; removing a role denies it on the next request.'],
    rangeHint: 'Choose one or more roles. At least one role is required.',
    searchTerms: 'diagnostics roles permissions run log record detail csv exception',
  }),
  'diagnostics.retention_days': Object.freeze({
    privacyNote: null,
    examples: ['30 (service default): the next sweep removes run problems and run logs older than 30 days.'],
    rangeHint: null,
    searchTerms: 'diagnostics retention cleanup clean-up sweep logs days',
  }),
  'snapshots.rollback_steps': Object.freeze({
    privacyNote: null,
    examples: ['2 (service default): the overview offers up to two earlier versions, one at a time.'],
    rangeHint: null,
    searchTerms: 'snapshots rollback versions history restore publish',
  }),
  'committed.categories': Object.freeze({
    privacyNote: null,
    examples: [],
    rangeHint: null,
    searchTerms: 'committed categories order types po scheduling agreement quarantine read-only',
  }),
  'committed.included_states': Object.freeze({
    privacyNote: null,
    examples: [],
    rangeHint: null,
    searchTerms: 'committed states active blocked unreleased order lines quarantine read-only',
  }),
  'timing.overdue_tolerance_days': Object.freeze({
    privacyNote: null,
    examples: [],
    rangeHint: null,
    searchTerms: 'delivery timing overdue tolerance days quarantine read-only',
  }),
});

const UNKNOWN_UI_META = Object.freeze({
  privacyNote: null,
  examples: [],
  rangeHint: null,
  searchTerms: '',
});

// The control shape for the definitions in srv/admin-settings-registry.ts at
// this revision. Labels, help, current values, defaults and groups come from
// the settings service; an unknown future setting falls back to a JSON text
// editor. Numeric ranges are read from the runtime help text when it states
// them, else from this fallback. The option sets below mirror
// srv/admin-settings-registry.ts; the server still validates every value.
export const EDITOR_CONFIG = Object.freeze({
  'intercompany.migration_document_types': Object.freeze({
    kind: 'codes', message: 'Give document types of two letters or digits each, none twice.',
  }),
  'currency.eur_rate_type': Object.freeze({
    kind: 'choice', options: Object.freeze(['EURX', 'M', 'P']), message: 'Choose EURX, M or P.',
  }),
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

export function isKnownEditable(name) {
  return typeof name === 'string' && KNOWN_EDITABLE.has(name);
}

export function metaFor(settingOrName) {
  const name = typeof settingOrName === 'string' ? settingOrName : settingOrName?.name;
  return (typeof name === 'string' && UI_META[name]) || UNKNOWN_UI_META;
}

export function optionLabel(name, option) {
  return OPTION_LABELS[name]?.[option] ?? String(option ?? '');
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
  if (kind === 'choice') return { kind: 'choice', options: config.options, message: config.message };
  if (kind === 'codes') return { kind: 'codes', message: config.message };
  if (kind === 'boolean') {
    return {
      kind: 'boolean',
      message: config?.message ?? 'Choose Yes or No.',
    };
  }
  return { kind: 'json' };
}

// Short codes typed by hand, such as document types: in capitals and sorted, as the service stores them.
export function parseCodes(text) {
  return String(text ?? '').split(/[\s,;]+/).filter(Boolean).map((code) => code.toUpperCase()).sort();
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
  if (editor.kind === 'choice') return canonicalCurrent(editor, setting);
  if (editor.kind === 'codes') return parseList(setting?.value).join(', ');
  return normalizeRaw(setting?.value);
}

export function canonicalCurrent(editor, setting) {
  // Stored as JSON text; the choice itself is the bare word.
  if (editor.kind === 'choice') return String(parseJson(setting?.value) ?? setting?.value ?? '');
  if (editor.kind === 'boolean') {
    const parsed = parseBoolean(setting?.value);
    return parsed === undefined ? '' : parsed ? 'true' : 'false';
  }
  if (editor.kind === 'list') {
    return canonicalList(editor, parseList(setting?.value));
  }
  if (editor.kind === 'codes') return JSON.stringify(parseList(setting?.value));
  if (editor.kind === 'number') {
    const parsed = typeof setting?.value === 'number' ? setting.value : parseJson(setting?.value);
    if (Number.isInteger(parsed)) return JSON.stringify(parsed);
    return normalizeRaw(setting?.value);
  }
  return normalizeRaw(setting?.value);
}

export function isChanged(editor, setting, draft) {
  if (editor.kind === 'codes') return JSON.stringify(parseCodes(draft)) !== canonicalCurrent(editor, setting);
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
  if (editor.kind === 'codes') {
    const codes = parseCodes(draft);
    const valid = codes.every((code) => /^[A-Z0-9]{2}$/.test(code)) && new Set(codes).size === codes.length;
    return valid ? { value: JSON.stringify(codes) } : { error: editor.message };
  }
  if (editor.kind === 'choice') {
    return editor.options.includes(draft) ? { value: JSON.stringify(draft) } : { error: editor.message };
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

function textField(value) {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

// Readable display for one stored value. Exact JSON text stays in Technical
// reference; the main card shows No/Yes, readable names and units.
export function readableSettingValue(setting, rawValue = setting?.value) {
  if (rawValue === null || rawValue === undefined || rawValue === '') return 'Not available';
  const name = typeof setting === 'string' ? setting : setting?.name;
  const config = EDITOR_CONFIG[name];
  if (config?.kind === 'boolean') {
    const parsed = parseBoolean(rawValue);
    return parsed === undefined ? display(rawValue) : parsed ? 'Yes' : 'No';
  }
  if (config?.kind === 'number') {
    const parsed = typeof rawValue === 'number' ? rawValue : parseJson(rawValue);
    if (typeof parsed === 'number' && Number.isFinite(parsed)) return `${parsed} ${config.unit}`;
    return display(rawValue);
  }
  if (config?.kind === 'choice') return optionLabel(name, parseJson(rawValue) ?? rawValue);
  if (config?.kind === 'codes' && Array.isArray(parseJson(rawValue))) return parseList(rawValue).join(', ') || 'None';
  if (config?.kind === 'list') {
    const list = parseList(rawValue);
    if (list.length) return list.map((item) => optionLabel(name, item)).join(', ');
    if (rawValue !== '') return display(rawValue);
  }
  return display(rawValue);
}

export function formatDateTime(value) {
  if (value === null || value === undefined || value === '') return 'Not available';
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) return 'Not available';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'UTC',
      timeZoneName: 'short',
    }).format(date);
  } catch {
    return 'Not available';
  }
}

export function lastChange(setting) {
  if (!setting) return 'Not available';
  if (setting.is_default === true) return 'Not available';
  const parts = [];
  if (setting.changed_by !== null && setting.changed_by !== undefined && setting.changed_by !== '') {
    parts.push(String(setting.changed_by));
  }
  if (setting.changed_at !== null && setting.changed_at !== undefined && setting.changed_at !== '') {
    parts.push(formatDateTime(setting.changed_at));
  }
  return parts.length ? parts.join(' · ') : 'Not available';
}

export function settingState(isDefault) {
  if (isDefault === true) return 'Using default';
  if (isDefault === false) return 'Changed';
  return 'Not available';
}

export function isUnused(setting) {
  return Boolean(setting && typeof setting === 'object' && setting.consumer_status === 'no_active_consumer');
}

// Backwards-compatible alias for callers that still use the quarantine name.
export function isQuarantined(setting) {
  return isUnused(setting);
}

export function statusLabel(setting) {
  if (setting?.editable === true) return 'Editable';
  if (isUnused(setting)) return 'Not used';
  return 'Read-only';
}

export function consumerStatusText(status) {
  if (status === 'verified') return 'Verified consumer (server-reported)';
  if (status === 'no_active_consumer') return 'No active consumer (server-reported)';
  if (status === 'not_implemented') return 'Not implemented (server-reported)';
  if (status === 'gated') return 'Gated (server-reported)';
  return 'Consumer status is not available';
}

export function isSettingNotEditable(error) {
  if (!error) return false;
  const status = error.status ?? error.statusCode;
  const code = error.code ?? error.error?.code;
  const message = typeof error.message === 'string' ? error.message.trim() : '';
  return status === 409 && (code === 'SettingNotEditable' || message === QUARANTINE_NOTICE);
}

function indexCatalogue(rows) {
  const byName = new Map();
  const duplicates = new Set();
  let malformed = false;
  if (!Array.isArray(rows)) return { byName, duplicates, malformed: true };
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || typeof row.id !== 'string' || row.id.trim() === '') {
      malformed = true;
      continue;
    }
    if (byName.has(row.id)) duplicates.add(row.id);
    else byName.set(row.id, row);
  }
  return { byName, duplicates, malformed };
}

// Merge settings/list() rows with rules/catalogue() rows by exact setting name.
// Eligibility fails closed: editable requires server editable === true, a
// verified consumer, a known typed editor, and agreement with the catalogue
// when it is available. Contradictory, malformed or missing eligibility is
// read-only.
export function mergeSettings(rows, catalogueRows, options = {}) {
  const { catalogueLoaded = false, catalogueError = null } = options;
  const list = Array.isArray(rows) ? rows : [];
  const counts = new Map();
  for (const row of list) {
    if (row && typeof row === 'object' && typeof row.name === 'string') {
      counts.set(row.name, (counts.get(row.name) ?? 0) + 1);
    }
  }
  const index = catalogueLoaded ? indexCatalogue(catalogueRows) : null;
  const merged = [];
  for (const row of list) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    const name = typeof row.name === 'string' ? row.name : '';
    const duplicateName = name !== '' && (counts.get(name) ?? 0) > 1;
    const cat = index?.byName.get(name) ?? null;
    const catDuplicate = Boolean(index?.duplicates.has(name));
    const listEditableField = typeof row.editable === 'boolean' ? row.editable : null;
    const listStatus = textField(row.consumer_status);
    const listEligible = !duplicateName
      && listEditableField === true
      && listStatus === 'verified'
      && isKnownEditable(name);

    let editable = listEligible;
    let contradiction = false;
    let catalogueState = catalogueLoaded ? 'missing' : (catalogueError ? 'error' : 'unavailable');
    let catMissing = false;

    if (catalogueLoaded) {
      if (!cat) {
        catMissing = true;
        contradiction = listEligible || duplicateName || catDuplicate;
        editable = false;
      } else {
        const catEditable = typeof cat.editable === 'boolean' ? cat.editable : null;
        const catStatus = textField(cat.consumer_status);
        const catClassOk = cat.class === undefined || cat.class === 'E';
        const mismatch = duplicateName
          || catDuplicate
          || listEditableField === null
          || listStatus === null
          || catEditable === null
          || catStatus === null
          || !catClassOk
          || catEditable !== listEditableField
          || catStatus !== listStatus;
        contradiction = mismatch && (listEligible || catEditable === true || listEditableField === true || catStatus === 'verified');
        const catEligible = catEditable === true && catStatus === 'verified';
        editable = listEligible && catEligible && !mismatch;
        catalogueState = mismatch ? 'contradiction' : 'ok';
      }
    } else {
      editable = listEligible && !duplicateName;
    }

    const effectiveTiming = cat ? textField(cat.effective_timing) : null;
    const help = (cat ? textField(cat.help) : null) ?? textField(row.help);
    const consumerSummary = cat ? textField(cat.consumer_summary) : null;
    const consumerFiles = cat ? textField(cat.consumer_files) : null;
    const consumerSymbols = cat ? textField(cat.consumer_symbols) : null;
    const value = row.value !== undefined && row.value !== null
      ? row.value
      : (cat && cat.current_value !== undefined ? cat.current_value : null);
    const defaultValue = row.default_value !== undefined && row.default_value !== null
      ? row.default_value
      : (cat && cat.default_value !== undefined ? cat.default_value : null);
    const isDefault = typeof row.is_default === 'boolean'
      ? row.is_default
      : (cat && typeof cat.is_default === 'boolean' ? cat.is_default : undefined);
    const consumerStatus = listStatus ?? (cat ? textField(cat.consumer_status) : null);

    const mergedRow = {
      ...row,
      name,
      group: row.group,
      label: row.label,
      help,
      value,
      default_value: defaultValue,
      is_default: isDefault,
      changed_by: row.changed_by ?? null,
      changed_at: row.changed_at ?? null,
      editable,
      consumer_status: consumerStatus,
      effective_timing: effectiveTiming,
      consumer_summary: consumerSummary,
      consumer_files: consumerFiles,
      consumer_symbols: consumerSymbols,
      catalogue_state: catalogueState,
      catalogue_missing: catMissing,
      eligibility_contradiction: contradiction,
      server_editable: listEditableField,
      read_only_note: null,
    };
    if (!editable) {
      if (isUnused(mergedRow)) mergedRow.read_only_note = null;
      else if (contradiction) mergedRow.read_only_note = 'Server eligibility details are missing or inconsistent, so this setting is read-only.';
      else if (catMissing || catDuplicate) mergedRow.read_only_note = 'The rules catalogue has no usable entry for this setting, so it is read-only.';
      else mergedRow.read_only_note = 'This setting is read-only.';
    }
    merged.push(mergedRow);
  }
  return merged;
}

// Searchable text for one setting: label, name, help, group, server catalogue
// search text and optional UI search terms. Missing fields never throw.
export function settingSearchText(setting) {
  const meta = metaFor(setting);
  return [
    setting?.label,
    setting?.name,
    setting?.help,
    setting?.group,
    setting?.search_text,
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
