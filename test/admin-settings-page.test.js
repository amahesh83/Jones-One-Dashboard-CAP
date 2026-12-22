// Pure unit tests for the Admin Settings UI helpers/metadata. No server is
// started and no server module is imported: the page must keep working from
// the settings/list() contract alone.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EDITOR_CONFIG, QUARANTINE_NOTICE, QUARANTINE_REASON, QUARANTINED_SETTINGS,
  SETTING_META, canonicalCurrent, canonicalList, editorFor, editorIdFor, editorRows,
  filterSettings, groupHeadingId, initialDraft, isChanged, isQuarantined, lastChange,
  metaFor, parseBoolean, parseList, rangeText, searchSummary, settingSearchText,
  settingState, validateDraft,
} from '../app/dashboard/pages/admin-settings/rules/rules-client.js';

const SETTINGS = [
  {
    name: 'people.show_creator', group: 'People', label: 'Show creator IDs in the People report',
    help: 'When off, creator IDs are hidden from the People service and published report. Personal-data privacy approval remains an owner step.',
    value: 'false', default_value: 'false', is_default: true, changed_by: null, changed_at: null,
  },
  {
    name: 'diagnostics.record_detail_roles', group: 'Diagnostics',
    label: 'Roles that may see record-level run problems and download the run log',
    help: 'App roles (viewer, analyst, technical, admin) allowed to see document-level run problems and download the run log.',
    value: '["technical","admin"]', default_value: '["technical","admin"]', is_default: true, changed_by: null, changed_at: null,
  },
  {
    name: 'diagnostics.retention_days', group: 'Diagnostics', label: 'Days to keep run problems and run logs',
    help: 'Run problems and run logs older than this many days are removed by the retention clean-up. 1 to 365.',
    value: '30', default_value: '30', is_default: true, changed_by: null, changed_at: null,
  },
  {
    name: 'snapshots.rollback_steps', group: 'Snapshots',
    label: 'How many earlier versions an admin can go back to',
    help: 'After each new version goes live, an admin can go back this many versions, one at a time. 1 to 5. Versions are never deleted.',
    value: '2', default_value: '2', is_default: true, changed_by: null, changed_at: null,
  },
  {
    name: 'committed.categories', group: 'Committed', label: 'Order types that count as committed',
    help: 'Purchase orders always make sense here; scheduling agreements can be added.',
    value: '["PO"]', default_value: '["PO"]', is_default: true, changed_by: null, changed_at: null,
  },
  {
    name: 'committed.included_states', group: 'Committed', label: 'Order line states that count as committed',
    help: 'Active lines always count. Blocked and not yet released lines can be added.',
    value: '["ACTIVE"]', default_value: '["ACTIVE"]', is_default: true, changed_by: null, changed_at: null,
  },
  {
    name: 'timing.overdue_tolerance_days', group: 'Delivery timing',
    label: 'Days a delivery may be late before it counts as overdue',
    help: 'A delivery is overdue only when it is later than this many whole days. Equal is not overdue. 0 to 30.',
    value: '5', default_value: '3', is_default: false, changed_by: 'admin', changed_at: '2026-12-01T09:00:00Z',
  },
];

test('quarantine names and the exact owner-approved wording are pinned', () => {
  assert.deepEqual(QUARANTINED_SETTINGS, [
    'committed.categories', 'committed.included_states', 'timing.overdue_tolerance_days',
  ]);
  assert.equal(QUARANTINE_NOTICE, 'This setting is not currently applied to reports.');
  assert.equal(QUARANTINE_REASON, 'Kept for compatibility. Changing it would not change any report.');
  for (const name of QUARANTINED_SETTINGS) {
    assert.equal(isQuarantined(name), true, name);
    const meta = metaFor({ name });
    assert.equal(meta.editable, false, name);
    assert.match(meta.statusLabel, /Read-only/i, name);
    assert.equal(meta.timing, QUARANTINE_NOTICE, name);
    assert.match(meta.consumer, /No active runtime consumer/i, name);
  }
  for (const name of [
    'people.show_creator', 'diagnostics.record_detail_roles', 'diagnostics.retention_days', 'snapshots.rollback_steps',
  ]) {
    assert.equal(isQuarantined(name), false, name);
    assert.equal(metaFor({ name }).editable, true, name);
    assert.equal(metaFor({ name }).statusLabel, 'Editable', name);
  }
  assert.equal(isQuarantined('future.unknown'), false);
  assert.equal(isQuarantined(null), false);
  assert.equal(metaFor({ name: 'future.unknown' }).editable, true);
  assert.doesNotThrow(() => metaFor(null));
  assert.doesNotThrow(() => metaFor(undefined));
});

test('metadata records the verified consumers and effective timing in plain English', () => {
  const names = Object.keys(SETTING_META);
  assert.deepEqual(names, [
    'people.show_creator', 'diagnostics.record_detail_roles', 'diagnostics.retention_days',
    'snapshots.rollback_steps', 'committed.categories', 'committed.included_states',
    'timing.overdue_tolerance_days',
  ]);
  assert.match(metaFor({ name: 'people.show_creator' }).timing, /new People publication/i);
  assert.match(metaFor({ name: 'people.show_creator' }).timing, /next People read/i);
  assert.match(metaFor({ name: 'people.show_creator' }).privacyNote, /D7\/DPIA/);
  assert.match(metaFor({ name: 'diagnostics.record_detail_roles' }).timing, /next diagnostic request/i);
  assert.match(metaFor({ name: 'diagnostics.retention_days' }).timing, /next retention sweep/i);
  assert.match(metaFor({ name: 'diagnostics.retention_days' }).timing, /re-reads/i);
  assert.match(metaFor({ name: 'snapshots.rollback_steps' }).timing, /next snapshot overview/i);
  assert.match(metaFor({ name: 'snapshots.rollback_steps' }).timing, /never deleted/i);
  assert.match(metaFor({ name: 'snapshots.rollback_steps' }).timing, /policy rollback/i);
  assert.match(metaFor({ name: 'timing.overdue_tolerance_days' }).consumer, /invoice lag/i);
  assert.doesNotMatch(metaFor({ name: 'timing.overdue_tolerance_days' }).timing, /overdue report/i);
  for (const setting of SETTINGS) {
    const meta = metaFor(setting);
    assert.ok(meta.timingShort.length > 10, `${setting.name}: short timing`);
    assert.ok(meta.defaultText.length > 10, `${setting.name}: default text`);
  }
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
  assert.equal(filterSettings(SETTINGS, '').length, 7);
  assert.equal(filterSettings(SETTINGS, '   ').length, 7);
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
  assert.equal(lastChange({ is_default: true, changed_by: 'x', changed_at: 'y' }), 'Not available');
  assert.equal(lastChange({ is_default: false, changed_by: 'admin', changed_at: '2026-12-01T09:00:00Z' }), 'admin · 2026-12-01T09:00:00Z');
  assert.equal(lastChange({ is_default: false, changed_by: null, changed_at: null }), 'Not available');
  assert.equal(settingState(true), 'Using default');
  assert.equal(settingState(false), 'Changed');
  assert.equal(settingState(undefined), 'Not available');
  assert.equal(groupHeadingId('Diagnostics'), 'admin-settings-group-44-69-61-67-6e-6f-73-74-69-63-73');
  assert.equal(editorIdFor({ name: 'people.show_creator' }), editorIdFor('people.show_creator'));
  assert.match(editorIdFor({ name: 'people.show_creator' }), /^admin-setting-value-[0-9a-f-]+$/);
  assert.equal(editorIdFor({}), 'admin-setting-value-unknown');
});
