// Pure unit tests for the Admin Settings UI helpers and server-data merge. No
// server is started and no server module is imported: server truth is supplied
// through the settings/list() and rules/catalogue() response shapes.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EDITOR_CONFIG, KNOWN_EDITABLE_SETTINGS, QUARANTINE_NOTICE, UI_META,
  canonicalCurrent, canonicalList, consumerStatusText, editorFor, editorIdFor, editorRows,
  filterSettings, formatDateTime, groupHeadingId, initialDraft, isChanged, isKnownEditable,
  isQuarantined, isSettingNotEditable, isUnused, lastChange, mergeSettings, metaFor, optionLabel,
  parseBoolean, parseList, rangeText, readableSettingValue, searchSummary, settingSearchText,
  settingState, statusLabel, validateDraft,
} from '../app/dashboard/pages/admin-settings/rules/rules-client.js';

const SETTINGS = [
  {
    name: 'people.show_creator', group: 'People', label: 'Show creator IDs in the People report',
    help: 'When off, creator IDs are hidden from the People service and published report. Personal-data privacy approval remains an owner step.',
    value: 'false', default_value: 'false', is_default: true, changed_by: null, changed_at: null,
    editable: true, consumer_status: 'verified',
  },
  {
    name: 'diagnostics.record_detail_roles', group: 'Diagnostics',
    label: 'Roles that may see record-level run problems and download the run log',
    help: 'App roles (viewer, analyst, technical, admin) allowed to see document-level run problems and download the run log.',
    value: '["technical","admin"]', default_value: '["technical","admin"]', is_default: true, changed_by: null, changed_at: null,
    editable: true, consumer_status: 'verified',
  },
  {
    name: 'diagnostics.retention_days', group: 'Diagnostics', label: 'Days to keep run problems and run logs',
    help: 'Run problems and run logs older than this many days are removed by the retention clean-up. 1 to 365.',
    value: '30', default_value: '30', is_default: true, changed_by: null, changed_at: null,
    editable: true, consumer_status: 'verified',
  },
  {
    name: 'snapshots.rollback_steps', group: 'Snapshots',
    label: 'How many earlier versions an admin can go back to',
    help: 'After each new version goes live, an admin can go back this many versions, one at a time. 1 to 5. Versions are never deleted.',
    value: '2', default_value: '2', is_default: true, changed_by: null, changed_at: null,
    editable: true, consumer_status: 'verified',
  },
  {
    name: 'committed.categories', group: 'Committed', label: 'Order types that count as committed',
    help: 'Purchase orders always make sense here; scheduling agreements can be added.',
    value: '["PO"]', default_value: '["PO"]', is_default: true, changed_by: null, changed_at: null,
    editable: false, consumer_status: 'no_active_consumer',
  },
  {
    name: 'committed.included_states', group: 'Committed', label: 'Order line states that count as committed',
    help: 'Active lines always count. Blocked and not yet released lines can be added.',
    value: '["ACTIVE"]', default_value: '["ACTIVE"]', is_default: true, changed_by: null, changed_at: null,
    editable: false, consumer_status: 'no_active_consumer',
  },
  {
    name: 'timing.overdue_tolerance_days', group: 'Delivery timing',
    label: 'Days a delivery may be late before it counts as overdue',
    help: 'A delivery is overdue only when it is later than this many whole days. Equal is not overdue. 0 to 30.',
    value: '5', default_value: '3', is_default: false, changed_by: 'admin', changed_at: '2026-12-01T09:00:00Z',
    editable: false, consumer_status: 'no_active_consumer',
  },
  {
    name: 'currency.eur_rate_type', group: 'Currency', label: 'Rate type for group currency EUR',
    help: 'Applies to all reports at once. No new import is needed. Figures in document and company currency do not change.',
    value: '"EURX"', default_value: '"EURX"', is_default: true, changed_by: null, changed_at: null,
    editable: true, consumer_status: 'verified',
  },
  {
    name: 'intercompany.migration_document_types', group: 'Intercompany', label: 'Document types of migration entries',
    help: 'Entries of these SAP document types are shown apart. Applies from the next load.',
    value: '["ZZ"]', default_value: '["ZZ"]', is_default: true, changed_by: null, changed_at: null,
    editable: true, consumer_status: 'verified',
  },
];

const TIMING = {
  'people.show_creator': 'Off hides creator IDs at the next People read. On shows them only after a new People build and publication.',
  'diagnostics.record_detail_roles': 'From the next diagnostics request.',
  'diagnostics.retention_days': 'At the next clean-up sweep.',
  'snapshots.rollback_steps': 'At the next snapshot overview.',
  'committed.categories': 'No effect: this setting is not currently applied to reports.',
  'committed.included_states': 'No effect: this setting is not currently applied to reports.',
  'timing.overdue_tolerance_days': 'No effect: this setting is not currently applied to reports.',
  'currency.eur_rate_type': 'From the next EUR request.',
  'intercompany.migration_document_types': 'At the next build of the Intercompany report.',
};

function catalogueFor(rows = SETTINGS) {
  return rows.map((row) => ({
    id: row.name,
    class: 'E',
    area: 'operations',
    group: 'descriptions',
    steward: 'Operations',
    label: row.label,
    disposition: row.editable === true
      ? 'existing setting - consumer verified; keep editable under C2V contract'
      : 'existing setting - NO ACTIVE RUNTIME CONSUMER; quarantine read-only',
    status: 'register text',
    summary: 'register summary',
    editable: row.editable,
    consumer_status: row.consumer_status,
    consumer_summary: row.name === 'timing.overdue_tolerance_days'
      ? 'No active runtime consumer: the isOverdue helper has no caller in services or load jobs; the timing report measures invoice lag, not overdue.'
      : `Server consumer summary for ${row.name}.`,
    consumer_files: `srv/${row.name}.ts`,
    consumer_symbols: 'symbolA; symbolB',
    effective_timing: TIMING[row.name],
    help: row.help,
    default_value: row.default_value,
    current_value: row.value,
    is_default: row.is_default,
    search_text: `${row.name} ${row.label}`.toLowerCase(),
  }));
}

test('quarantine notice wording is exact and UI metadata carries no consumer or eligibility truth', () => {
  assert.equal(QUARANTINE_NOTICE, 'This setting is not currently applied to reports.');
  assert.deepEqual(KNOWN_EDITABLE_SETTINGS, [
    'people.show_creator', 'diagnostics.record_detail_roles', 'diagnostics.retention_days', 'snapshots.rollback_steps',
    'currency.eur_rate_type', 'intercompany.migration_document_types',
  ]);
  for (const name of KNOWN_EDITABLE_SETTINGS) assert.equal(isKnownEditable(name), true, name);
  assert.equal(isKnownEditable('future.unknown'), false);
  assert.equal(isKnownEditable(null), false);

  for (const [name, meta] of Object.entries(UI_META)) {
    assert.equal(Object.hasOwn(meta, 'editable'), false, `${name}: no client eligibility`);
    assert.equal(Object.hasOwn(meta, 'statusLabel'), false, `${name}: no client status`);
    assert.equal(Object.hasOwn(meta, 'timing'), false, `${name}: no client timing`);
    assert.equal(Object.hasOwn(meta, 'timingShort'), false, `${name}: no client short timing`);
    assert.equal(Object.hasOwn(meta, 'consumer'), false, `${name}: no client consumer`);
    assert.equal(Object.hasOwn(meta, 'defaultText'), false, `${name}: no client default truth`);
  }
  assert.equal(metaFor({ name: 'future.unknown' }).searchTerms, '');
  assert.equal(metaFor({ name: 'future.unknown' }).rangeHint, null);
  assert.doesNotThrow(() => metaFor(null));
  assert.doesNotThrow(() => metaFor(undefined));
  assert.match(metaFor({ name: 'people.show_creator' }).privacyNote, /D7\/DPIA/);
  assert.equal(
    metaFor({ name: 'people.show_creator' }).rangeHint,
    'Off hides IDs on the next read. On requires privacy approval and a new publication.',
  );
  assert.doesNotMatch(metaFor({ name: 'people.show_creator' }).rangeHint, /service stores/i);
  assert.equal(metaFor({ name: 'diagnostics.retention_days' }).rangeHint, null);
});

test('unused state and status badge come from the server consumer status', () => {
  const unused = { name: 'committed.categories', consumer_status: 'no_active_consumer', editable: false };
  const editable = { name: 'diagnostics.retention_days', consumer_status: 'verified', editable: true };
  const readonly = { name: 'future.thing', consumer_status: 'verified', editable: false };
  assert.equal(isUnused(unused), true);
  assert.equal(isQuarantined(unused), true);
  assert.equal(isUnused('committed.categories'), false);
  assert.equal(isUnused(null), false);
  assert.equal(isUnused(editable), false);
  assert.equal(statusLabel(unused), 'Not used');
  assert.equal(statusLabel(editable), 'Editable');
  assert.equal(statusLabel(readonly), 'Read-only');
  assert.match(consumerStatusText('verified'), /Verified consumer/i);
  assert.match(consumerStatusText('no_active_consumer'), /No active consumer/i);
  assert.match(consumerStatusText(null), /not available/i);
});

test('mergeSettings uses server fields and fails closed on missing, malformed or contradictory eligibility', () => {
  const merged = mergeSettings(SETTINGS, catalogueFor(), { catalogueLoaded: true });
  assert.equal(merged.length, 9);
  const byName = Object.fromEntries(merged.map((row) => [row.name, row]));
  for (const name of KNOWN_EDITABLE_SETTINGS) assert.equal(byName[name].editable, true, name);
  for (const name of ['committed.categories', 'committed.included_states', 'timing.overdue_tolerance_days']) {
    assert.equal(byName[name].editable, false, name);
    assert.equal(isUnused(byName[name]), true, name);
  }
  assert.equal(byName['diagnostics.retention_days'].effective_timing, 'At the next clean-up sweep.');
  assert.equal(byName['people.show_creator'].consumer_summary, 'Server consumer summary for people.show_creator.');
  assert.equal(byName['people.show_creator'].consumer_files, 'srv/people.show_creator.ts');
  assert.equal(byName['snapshots.rollback_steps'].value, '2');
  assert.equal(byName['snapshots.rollback_steps'].default_value, '2');
  assert.equal(byName['snapshots.rollback_steps'].is_default, true);
  assert.equal(byName['diagnostics.retention_days'].catalogue_state, 'ok');

  // Server help is used over any local wording; local metadata has none anyway.
  const serverHelp = SETTINGS.map((row) => (row.name === 'diagnostics.retention_days'
    ? { ...row, help: 'Server help text from settings/list().' } : row));
  const withCatHelp = catalogueFor(SETTINGS).map((row) => (row.id === 'diagnostics.retention_days'
    ? { ...row, help: 'Catalogue help text wins.' } : row));
  const helped = mergeSettings(serverHelp, withCatHelp, { catalogueLoaded: true })
    .find((row) => row.name === 'diagnostics.retention_days');
  assert.equal(helped.help, 'Catalogue help text wins.');

  // Catalogue unavailable: settings/list() server eligibility still applies,
  // but effective timing is honestly unavailable.
  const noCatalogue = mergeSettings(SETTINGS, null, { catalogueLoaded: false, catalogueError: new Error('down') });
  const noCatByName = Object.fromEntries(noCatalogue.map((row) => [row.name, row]));
  assert.equal(noCatByName['diagnostics.retention_days'].editable, true);
  assert.equal(noCatByName['diagnostics.retention_days'].effective_timing, null);
  assert.equal(noCatByName['diagnostics.retention_days'].catalogue_state, 'error');
  assert.equal(noCatByName['committed.categories'].editable, false);

  // Contradictory eligibility between the two server sources fails closed.
  const contradictoryCat = catalogueFor(SETTINGS).map((row) => (row.id === 'diagnostics.retention_days'
    ? { ...row, editable: false, consumer_status: 'no_active_consumer' } : row));
  const contradictory = mergeSettings(SETTINGS, contradictoryCat, { catalogueLoaded: true });
  const retention = contradictory.find((row) => row.name === 'diagnostics.retention_days');
  assert.equal(retention.editable, false);
  assert.equal(retention.eligibility_contradiction, true);
  assert.match(retention.read_only_note, /missing or inconsistent/i);

  // A catalogue row claiming editable where settings/list() says no also fails
  // closed (the server list remains authoritative and the disagreement holds
  // the screen read-only).
  const falseEditCat = catalogueFor(SETTINGS).map((row) => (row.id === 'people.show_creator'
    ? { ...row, editable: true, consumer_status: 'verified' } : row));
  const falseEditList = SETTINGS.map((row) => (row.name === 'people.show_creator'
    ? { ...row, editable: false } : row));
  const held = mergeSettings(falseEditList, falseEditCat, { catalogueLoaded: true })
    .find((row) => row.name === 'people.show_creator');
  assert.equal(held.editable, false);
  assert.equal(held.eligibility_contradiction, true);

  // Missing types and malformed values fail closed.
  for (const bad of [
    { editable: 'true' },
    { editable: 1 },
    { editable: undefined },
    { consumer_status: undefined },
    { consumer_status: 'no_active_consumer' },
  ]) {
    const list = SETTINGS.map((row) => (row.name === 'diagnostics.retention_days' ? { ...row, ...bad } : row));
    const result = mergeSettings(list, catalogueFor(SETTINGS), { catalogueLoaded: true })
      .find((row) => row.name === 'diagnostics.retention_days');
    assert.equal(result.editable, false, JSON.stringify(bad));
  }
  // Same with the catalogue unavailable: settings/list() alone must carry a
  // boolean editable === true and a verified consumer.
  const badNoCatalogue = mergeSettings(
    SETTINGS.map((row) => (row.name === 'diagnostics.retention_days' ? { ...row, editable: 'true' } : row)),
    null,
    { catalogueLoaded: false, catalogueError: new Error('down') },
  ).find((row) => row.name === 'diagnostics.retention_days');
  assert.equal(badNoCatalogue.editable, false);

  // Unknown future setting names are never editable from client fallback truth,
  // even when both server sources say editable.
  const futureRow = { name: 'future.thing', group: 'Future', label: 'Future', help: 'Future', value: '1', default_value: '1', is_default: true, editable: true, consumer_status: 'verified' };
  const futureCat = { id: 'future.thing', class: 'E', editable: true, consumer_status: 'verified', effective_timing: 'Later.' };
  const future = mergeSettings([futureRow], [futureCat], { catalogueLoaded: true })[0];
  assert.equal(future.editable, false);
  assert.equal(future.read_only_note, 'This setting is read-only.');

  // Missing row or duplicate catalogue id fails closed for an editable setting.
  const missingCat = catalogueFor(SETTINGS).filter((row) => row.id !== 'diagnostics.retention_days');
  const missing = mergeSettings(SETTINGS, missingCat, { catalogueLoaded: true })
    .find((row) => row.name === 'diagnostics.retention_days');
  assert.equal(missing.editable, false);
  assert.equal(missing.catalogue_missing, true);
  const duplicateCat = [...catalogueFor(SETTINGS), { ...catalogueFor(SETTINGS)[2] }];
  const duplicated = mergeSettings(SETTINGS, duplicateCat, { catalogueLoaded: true })
    .find((row) => row.name === 'diagnostics.retention_days');
  assert.equal(duplicated.editable, false);

  // Duplicate setting rows fail closed for that name.
  const duplicateList = [...SETTINGS, { ...SETTINGS[2] }];
  const duplicatedList = mergeSettings(duplicateList, catalogueFor(SETTINGS), { catalogueLoaded: true })
    .filter((row) => row.name === 'diagnostics.retention_days');
  assert.equal(duplicatedList.length, 2);
  assert.equal(duplicatedList.every((row) => row.editable === false), true);
  assert.equal(duplicatedList.every((row) => row.eligibility_contradiction === true), true);

  // Missing values fall back to the catalogue row; settings/list() values win
  // when both are present.
  const listMissingValues = SETTINGS.map((row) => (row.name === 'diagnostics.retention_days'
    ? { ...row, value: undefined, default_value: undefined, is_default: undefined } : row));
  const fallbackValues = mergeSettings(listMissingValues, catalogueFor(SETTINGS), { catalogueLoaded: true })
    .find((row) => row.name === 'diagnostics.retention_days');
  assert.equal(fallbackValues.value, '30');
  assert.equal(fallbackValues.default_value, '30');
  assert.equal(fallbackValues.is_default, true);
});

test('readable values show No/Yes, names and units while exact raw values remain unchanged', () => {
  const byName = Object.fromEntries(SETTINGS.map((row) => [row.name, row]));
  assert.equal(readableSettingValue(byName['people.show_creator'], 'false'), 'No');
  assert.equal(readableSettingValue(byName['people.show_creator'], 'true'), 'Yes');
  assert.equal(readableSettingValue(byName['people.show_creator'], false), 'No');
  assert.equal(readableSettingValue(byName['committed.categories'], '["PO"]'), 'Purchase orders');
  assert.equal(readableSettingValue(byName['committed.categories'], '["PO","SCHEDULING_AGREEMENT"]'),
    'Purchase orders, Scheduling agreements');
  assert.equal(readableSettingValue(byName['committed.included_states'], '["ACTIVE"]'), 'Active');
  assert.equal(readableSettingValue(byName['committed.included_states'], '["ACTIVE","BLOCKED","UNRELEASED"]'),
    'Active, Blocked, Not yet released');
  assert.equal(readableSettingValue(byName['diagnostics.record_detail_roles'], '["technical","admin"]'),
    'Technical, Admin');
  assert.equal(readableSettingValue(byName['diagnostics.retention_days'], '45'), '45 days');
  assert.equal(readableSettingValue(byName['snapshots.rollback_steps'], '2'), '2 versions');
  assert.equal(readableSettingValue(byName['timing.overdue_tolerance_days'], '5'), '5 days');
  assert.equal(readableSettingValue(byName['diagnostics.retention_days'], null), 'Not available');
  assert.equal(optionLabel('committed.categories', 'SCHEDULING_AGREEMENT'), 'Scheduling agreements');
  assert.equal(optionLabel('future.thing', 'RAW'), 'RAW');

  // Exact transport values are never rewritten by readable display helpers.
  assert.equal(byName['people.show_creator'].value, 'false');
  assert.equal(byName['committed.categories'].value, '["PO"]');
  assert.equal(byName['timing.overdue_tolerance_days'].default_value, '3');
});

test('changed_at is formatted with locale and explicit UTC zone; invalid values stay unavailable', () => {
  assert.equal(formatDateTime('2026-12-01T09:00:00Z'), '1 Dec 2026, 09:00 UTC');
  assert.equal(formatDateTime('2026-12-20T08:00:00.000Z'), '20 Dec 2026, 08:00 UTC');
  assert.equal(formatDateTime('not a date'), 'Not available');
  assert.equal(formatDateTime(null), 'Not available');
  assert.equal(lastChange({ is_default: true, changed_by: 'x', changed_at: '2026-12-01T09:00:00Z' }), 'Not available');
  assert.equal(
    lastChange({ is_default: false, changed_by: 'admin', changed_at: '2026-12-01T09:00:00Z' }),
    'admin · 1 Dec 2026, 09:00 UTC',
  );
  assert.equal(lastChange({ is_default: false, changed_by: null, changed_at: null }), 'Not available');
  assert.equal(lastChange({ is_default: false, changed_by: 'admin', changed_at: null }), 'admin');
  assert.equal(lastChange(null), 'Not available');
});

test('409 SettingNotEditable detection is narrow and preserves other errors', () => {
  assert.equal(isSettingNotEditable({
    status: 409, code: 'SettingNotEditable', message: QUARANTINE_NOTICE,
  }), true);
  assert.equal(isSettingNotEditable({
    statusCode: 409, code: 'SettingNotEditable', message: 'other server wording',
  }), true);
  assert.equal(isSettingNotEditable({ status: 409, message: QUARANTINE_NOTICE }), true);
  assert.equal(isSettingNotEditable({ status: 409, code: 'VersionChanged', message: 'stale' }), false);
  assert.equal(isSettingNotEditable({ status: 400, code: 'SettingNotEditable', message: QUARANTINE_NOTICE }), false);
  assert.equal(isSettingNotEditable({ status: 403, message: 'denied' }), false);
  assert.equal(isSettingNotEditable(null), false);
  assert.equal(isSettingNotEditable(new Error('plain error')), false);
});

test('editor shapes keep typed controls, ranges and canonical option order', () => {
  const byName = Object.fromEntries(SETTINGS.map((setting) => [setting.name, setting]));
  const roles = editorFor(byName['diagnostics.record_detail_roles']);
  assert.equal(roles.kind, 'list');
  assert.deepEqual(roles.options, ['viewer', 'analyst', 'technical', 'admin']);
  assert.equal(roles.emptyMessage, 'Record-detail roles must be a non-empty list of words');

  const retention = editorFor(byName['diagnostics.retention_days']);
  assert.equal(retention.kind, 'number');
  assert.deepEqual([retention.min, retention.max, retention.unit], [1, 365, 'days']);
  assert.equal(retention.message, 'The retention must be a whole number of days from 1 to 365');
  assert.equal(rangeText(retention), '1 to 365');

  const rollback = editorFor(byName['snapshots.rollback_steps']);
  assert.deepEqual([rollback.kind, rollback.min, rollback.max, rollback.unit], ['number', 1, 5, 'versions']);
  assert.equal(rollback.message, 'The number of versions must be a whole number from 1 to 5');

  const creator = editorFor(byName['people.show_creator']);
  assert.equal(creator.kind, 'boolean');
  assert.equal(creator.message, 'The creator display setting must be true or false');

  // Quarantined definitions still know their shape for metadata/tests, but the
  // UI never renders edit controls for them.
  assert.equal(EDITOR_CONFIG['committed.categories'].kind, 'list');
  assert.equal(editorFor(byName['timing.overdue_tolerance_days']).kind, 'number');

  const unknown = editorFor({ name: 'future.thing', value: '{"a":1}', help: 'No range here.' });
  assert.equal(unknown.kind, 'json');
  assert.doesNotThrow(() => editorFor(null));
  assert.doesNotThrow(() => editorFor({ name: 'broken' }));
});

test('list validation enforces non-empty and canonical order', () => {
  const rolesSetting = SETTINGS.find((setting) => setting.name === 'diagnostics.record_detail_roles');
  const editor = editorFor(rolesSetting);
  assert.deepEqual(validateDraft(editor, '["admin","viewer","technical"]'), {
    value: '["viewer","technical","admin"]',
  });
  assert.deepEqual(validateDraft(editor, '[]'), {
    error: 'Record-detail roles must be a non-empty list of words',
  });
  assert.deepEqual(validateDraft(editor, ''), {
    error: 'Record-detail roles must be a non-empty list of words',
  });
  assert.deepEqual(validateDraft(editor, 'not json'), {
    error: 'Record-detail roles must be a non-empty list of words',
  });
  // Unknown options are dropped and duplicates collapse via the canonical list.
  assert.equal(canonicalList(editor, parseList('["admin","bogus","admin"]')), '["admin"]');
  const statesEditor = editorFor(SETTINGS.find((setting) => setting.name === 'committed.included_states'));
  assert.deepEqual(validateDraft(statesEditor, '["BLOCKED"]'), {
    error: 'Committed states must include ACTIVE',
  });
  assert.equal(validateDraft(statesEditor, '["UNRELEASED","ACTIVE"]').value, '["ACTIVE","UNRELEASED"]');
});

test('integer validation covers boundaries, floats, blanks and text', () => {
  const retention = editorFor(SETTINGS.find((setting) => setting.name === 'diagnostics.retention_days'));
  for (const [draft, expected] of [
    ['1', { value: '1' }], ['365', { value: '365' }],
    ['0', { error: retention.message }], ['366', { error: retention.message }],
    ['-1', { error: retention.message }], ['2.5', { error: retention.message }],
    ['', { error: retention.message }], ['abc', { error: retention.message }],
  ]) {
    assert.deepEqual(validateDraft(retention, draft), expected, `retention ${JSON.stringify(draft)}`);
  }

  const rollback = editorFor(SETTINGS.find((setting) => setting.name === 'snapshots.rollback_steps'));
  for (const [draft, expected] of [
    ['1', { value: '1' }], ['5', { value: '5' }],
    ['0', { error: rollback.message }], ['6', { error: rollback.message }],
    ['2.5', { error: rollback.message }], ['', { error: rollback.message }],
  ]) {
    assert.deepEqual(validateDraft(rollback, draft), expected, `rollback ${JSON.stringify(draft)}`);
  }
});

test('boolean parsing handles real booleans and JSON text, never string "false" as true', () => {
  assert.equal(parseBoolean(true), true);
  assert.equal(parseBoolean(false), false);
  assert.equal(parseBoolean('true'), true);
  assert.equal(parseBoolean('false'), false);
  assert.equal(parseBoolean(' true '), true);
  assert.equal(parseBoolean(' false '), false);
  assert.equal(parseBoolean('"true"'), undefined);
  assert.equal(parseBoolean('"false"'), undefined);
  assert.equal(parseBoolean('yes'), undefined);
  assert.equal(parseBoolean(''), undefined);
  assert.equal(parseBoolean(null), undefined);

  const setting = (value, defaultValue = 'false') => ({
    name: 'people.show_creator', value, default_value: defaultValue,
  });
  const editor = editorFor(setting('false'));
  assert.deepEqual(validateDraft(editor, 'true'), { value: 'true' });
  assert.deepEqual(validateDraft(editor, 'false'), { value: 'false' });
  assert.deepEqual(validateDraft(editor, true), { value: 'true' });
  assert.deepEqual(validateDraft(editor, false), { value: 'false' });
  assert.deepEqual(validateDraft(editor, 'maybe'), { error: 'The creator display setting must be true or false' });

  // Initial draft and change detection work for both service encodings.
  for (const value of ['false', false]) {
    assert.equal(initialDraft(editor, setting(value)), 'false');
    assert.equal(canonicalCurrent(editor, setting(value)), 'false');
    assert.equal(isChanged(editor, setting(value), 'false'), false);
    assert.equal(isChanged(editor, setting(value), 'true'), true);
  }
  for (const value of ['true', true]) {
    assert.equal(initialDraft(editor, setting(value)), 'true');
    assert.equal(canonicalCurrent(editor, setting(value)), 'true');
    assert.equal(isChanged(editor, setting(value), 'true'), false);
    assert.equal(isChanged(editor, setting(value), 'false'), true);
  }
  assert.equal(initialDraft(editor, setting(undefined)), 'false');
  assert.equal(initialDraft(editor, setting(null, 'true')), 'true');
});

test('draft encoding and change detection match the service JSON contract', () => {
  const roles = editorFor(SETTINGS.find((setting) => setting.name === 'diagnostics.record_detail_roles'));
  const setting = SETTINGS.find((s) => s.name === 'diagnostics.record_detail_roles');
  assert.equal(initialDraft(roles, setting), '["technical","admin"]');
  assert.equal(isChanged(roles, setting, '["admin","technical"]'), false, 'same canonical list');
  assert.equal(isChanged(roles, setting, '["viewer","technical","admin"]'), true);
  assert.equal(canonicalList(roles, parseList('["admin","technical"]')), '["technical","admin"]');

  const rollback = editorFor(SETTINGS.find((s) => s.name === 'snapshots.rollback_steps'));
  const rollbackSetting = SETTINGS.find((s) => s.name === 'snapshots.rollback_steps');
  assert.equal(initialDraft(rollback, rollbackSetting), '2');
  assert.equal(isChanged(rollback, rollbackSetting, '2'), false);
  assert.equal(isChanged(rollback, rollbackSetting, '3'), true);
  assert.equal(validateDraft(rollback, '3').value, '3');

  const unknown = editorFor({ name: 'future.thing', value: '5', default_value: '3' });
  assert.equal(unknown.kind, 'number');
  assert.equal(initialDraft(unknown, { value: 5, default_value: 3 }), '5');
  assert.equal(editorRows('[1,2]'), 3);
  assert.equal(editorRows('{"a":1}'), 1);
  assert.equal(editorRows('{bad'), 2);
});

test('search filters by label, name, help and group with a live count', () => {
  assert.equal(filterSettings(SETTINGS, '').length, 9);
  assert.equal(filterSettings(SETTINGS, '   ').length, 9);
  assert.deepEqual(filterSettings(SETTINGS, 'retention').map((s) => s.name), ['diagnostics.retention_days']);
  assert.deepEqual(filterSettings(SETTINGS, 'RETENTION DAYS').map((s) => s.name), ['diagnostics.retention_days']);
  assert.deepEqual(filterSettings(SETTINGS, 'Show creator').map((s) => s.name), ['people.show_creator']);
  assert.deepEqual(filterSettings(SETTINGS, 'snapshots.rollback_steps').map((s) => s.name), ['snapshots.rollback_steps']);
  assert.deepEqual(filterSettings(SETTINGS, 'Committed').map((s) => s.name), ['committed.categories', 'committed.included_states']);
  assert.deepEqual(filterSettings(SETTINGS, 'retention clean-up').map((s) => s.name), ['diagnostics.retention_days']);
  assert.deepEqual(filterSettings(SETTINGS, 'Diagnostics').map((s) => s.name), [
    'diagnostics.record_detail_roles', 'diagnostics.retention_days',
  ]);
  assert.equal(filterSettings(SETTINGS, 'zzzz-no-match').length, 0);
  assert.deepEqual(filterSettings(SETTINGS, 'privacy').map((s) => s.name), ['people.show_creator']);

  // Server catalogue search text is included when present.
  assert.equal(filterSettings([{ name: 'future.thing', search_text: 'server searchable phrase' }], 'searchable').length, 1);

  // Missing or odd fields never crash the filter.
  assert.equal(filterSettings([null, { name: 'future.thing' }], 'future').length, 1);
  assert.equal(filterSettings(null, 'anything').length, 0);
  assert.equal(settingSearchText({}).includes(''), true);
  assert.equal(filterSettings(SETTINGS, 'retention').length, 1);

  const original = SETTINGS.map((s) => s.name);
  filterSettings(SETTINGS, 'committed');
  assert.deepEqual(SETTINGS.map((s) => s.name), original, 'does not mutate rows');

  assert.equal(searchSummary(7, 7, ''), 'Showing all 7 settings.');
  assert.equal(searchSummary(7, 2, ' diagnostics '), 'Showing 2 of 7 settings for “diagnostics”.');
  assert.equal(searchSummary(7, 0, 'nope'), 'No settings match “nope”.');
  assert.equal(searchSummary(0, 0, ''), 'No settings were returned.');
});

test('display, state, last change and deterministic ids stay compatible', () => {
  assert.equal(settingState(true), 'Using default');
  assert.equal(settingState(false), 'Changed');
  assert.equal(settingState(undefined), 'Not available');
  assert.equal(groupHeadingId('Diagnostics'), 'admin-settings-group-44-69-61-67-6e-6f-73-74-69-63-73');
  assert.equal(editorIdFor({ name: 'people.show_creator' }), editorIdFor('people.show_creator'));
  assert.match(editorIdFor({ name: 'people.show_creator' }), /^admin-setting-value-[0-9a-f-]+$/);
  assert.equal(editorIdFor({}), 'admin-setting-value-unknown');
});

test('the EUR rate type is a choice of EURX, M or P, sent as the service stores it', () => {
  const setting = SETTINGS.find((row) => row.name === 'currency.eur_rate_type');
  const editor = editorFor(setting);
  assert.equal(editor.kind, 'choice');
  assert.deepEqual(editor.options, ['EURX', 'M', 'P']);
  assert.equal(initialDraft(editor, setting), 'EURX');
  assert.equal(isChanged(editor, setting, 'EURX'), false);
  assert.equal(isChanged(editor, setting, 'M'), true);
  assert.deepEqual(validateDraft(editor, 'M'), { value: '"M"' });
  assert.ok(validateDraft(editor, 'X').error);
  assert.equal(readableSettingValue(setting, '"P"'), 'P');
  assert.match(readableSettingValue(setting), /^EURX/);
});

test('migration document types are typed as text and sent sorted, in capitals; none is allowed', () => {
  const setting = SETTINGS.find((row) => row.name === 'intercompany.migration_document_types');
  const editor = editorFor(setting);
  assert.equal(editor.kind, 'codes');
  assert.equal(initialDraft(editor, setting), 'ZZ');
  assert.equal(isChanged(editor, setting, ' zz '), false);
  assert.equal(isChanged(editor, setting, 'ZZ, AB'), true);
  assert.equal(isChanged(editor, setting, ''), true);
  assert.deepEqual(validateDraft(editor, 'zz, a1'), { value: '["A1","ZZ"]' });
  assert.deepEqual(validateDraft(editor, ''), { value: '[]' });
  for (const draft of ['Z', 'ZZZ', 'Z-', 'ZZ, zz']) assert.deepEqual(validateDraft(editor, draft), { error: editor.message }, draft);
  assert.equal(readableSettingValue(setting), 'ZZ');
  assert.equal(readableSettingValue(setting, '["AB","ZZ"]'), 'AB, ZZ');
  assert.equal(readableSettingValue(setting, '[]'), 'None');
  assert.equal(canonicalCurrent(editor, { ...setting, value: '[]' }), '[]');
});
