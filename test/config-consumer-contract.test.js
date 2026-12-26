// Configuration-consumer verification (C2V) contract baseline for the admin
// settings (tests only; no API mutation).
//
// C2V seven-point contract: every editable control needs all seven evidenced:
//   1 typed definition and validation
//   2 identified effective consumer (file/symbol/timing)
//   3 documented default/override hierarchy
//   4 demonstrable behavioural change through the real consumer
//   5 automated before/after, negative and boundary tests
//   6 plain-English effective timing
//   7 audit and recovery
//
// Current consumer truth (see docs/business-rules/administration-centre-contract.md):
//   Wired: people.show_creator (build + request timing), diagnostics.record_detail_roles,
//          diagnostics.retention_days, snapshots.rollback_steps.
//   Quarantined, no runtime consumer: committed.categories, committed.included_states,
//          timing.overdue_tolerance_days. These are not wired to reports; the UI wording
//          must be "This setting is not currently applied to reports." Server-layer
//          enforcement (#429) and its direct API set/reset regression tests land on the
//          platform lane; this file does not mutate setting state through the API.
//   currency.eur_rate_type (decision 37): read on every EUR request (test/eur-invoiced.test.js).
//   intercompany.migration_document_types: read at every Intercompany build (test/intercompany-build.test.js).
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY, settingDef } from '../srv/admin-settings-registry.ts';

const EXPECTED = [
  { name: 'timing.overdue_tolerance_days', default: 3 },
  { name: 'committed.categories', default: ['PO'] },
  { name: 'committed.included_states', default: ['ACTIVE'] },
  { name: 'diagnostics.record_detail_roles', default: ['technical', 'admin'] },
  { name: 'diagnostics.retention_days', default: 30 },
  { name: 'snapshots.rollback_steps', default: 2 },
  { name: 'people.show_creator', default: false },
  { name: 'currency.eur_rate_type', default: 'EURX' },
  { name: 'intercompany.migration_document_types', default: ['ZZ'] },
];

const labelOf = (value) => {
  if (typeof value === 'string') return JSON.stringify(value);
  if (value === undefined) return 'undefined';
  try { return JSON.stringify(value); } catch { return String(value); }
};

const rejects = (def, value) => {
  assert.throws(() => def.check(value), `${def.name} must reject ${labelOf(value)}`);
};

test('the registry is the exact nine settings with their approved defaults', () => {
  assert.equal(REGISTRY.length, 9);
  assert.deepEqual(REGISTRY.map((def) => def.name), EXPECTED.map((item) => item.name));
  for (const [index, expected] of EXPECTED.entries()) {
    const def = REGISTRY[index];
    assert.deepEqual(def.default, expected.default, `${expected.name}: default`);
    assert.equal(typeof def.group, 'string');
    assert.ok(def.group.length > 0, `${expected.name}: group text`);
    assert.equal(typeof def.label, 'string');
    assert.ok(def.label.length > 0, `${expected.name}: label text`);
    assert.equal(typeof def.help, 'string');
    assert.ok(def.help.length > 0, `${expected.name}: help text`);
    assert.equal(typeof def.check, 'function', `${expected.name}: check`);
    assert.equal(settingDef(expected.name), def, `${expected.name}: settingDef lookup`);
    assert.deepEqual(def.check(def.default), def.default, `${expected.name}: default is canonical`);
  }
});

test('timing.overdue_tolerance_days accepts whole days 0..30 and rejects everything else', () => {
  const def = settingDef('timing.overdue_tolerance_days');
  for (const value of [0, 1, 3, 30]) assert.equal(def.check(value), value, String(value));
  for (const value of [-1, 31, 2.5, 0.1, Number.NaN, Number.POSITIVE_INFINITY, '3', true, null,
    undefined, [], [3], { value: 3 }]) {
    rejects(def, value);
  }
});

test('committed.categories accepts allowed unique categories in canonical order', () => {
  const def = settingDef('committed.categories');
  assert.deepEqual(def.check(['PO']), ['PO']);
  assert.deepEqual(def.check(['PO', 'SCHEDULING_AGREEMENT']), ['PO', 'SCHEDULING_AGREEMENT']);
  assert.deepEqual(def.check(['SCHEDULING_AGREEMENT']), ['SCHEDULING_AGREEMENT']);
  assert.deepEqual(def.check(['SCHEDULING_AGREEMENT', 'PO']), ['PO', 'SCHEDULING_AGREEMENT']);
  for (const value of [[], ['CONTRACT'], ['RFQ'], ['PO', 'PO'], ['PO', 'UNKNOWN'], 'PO', ['PO', 1],
    [1], null, undefined, {}, true]) {
    rejects(def, value);
  }
});

test('committed.included_states requires ACTIVE and accepts allowed unique states canonically', () => {
  const def = settingDef('committed.included_states');
  assert.deepEqual(def.check(['ACTIVE']), ['ACTIVE']);
  assert.deepEqual(def.check(['UNRELEASED', 'ACTIVE']), ['ACTIVE', 'UNRELEASED']);
  assert.deepEqual(def.check(['ACTIVE', 'BLOCKED']), ['ACTIVE', 'BLOCKED']);
  assert.deepEqual(def.check(['UNRELEASED', 'BLOCKED', 'ACTIVE']),
    ['ACTIVE', 'BLOCKED', 'UNRELEASED']);
  for (const value of [[], ['BLOCKED'], ['UNRELEASED'], ['ACTIVE', 'ACTIVE'], ['ACTIVE', 'HELD'],
    ['ACTIVE', 'DELETED'], ['ACTIVE', 'UNKNOWN'], 'ACTIVE', ['ACTIVE', 1], null, undefined, {}]) {
    rejects(def, value);
  }
});

test('diagnostics.record_detail_roles accepts only unique app roles', () => {
  const def = settingDef('diagnostics.record_detail_roles');
  assert.deepEqual(def.check(['technical', 'admin']), ['technical', 'admin']);
  assert.deepEqual(def.check(['admin', 'technical']), ['technical', 'admin']);
  assert.deepEqual(def.check(['viewer']), ['viewer']);
  assert.deepEqual(def.check(['admin']), ['admin']);
  assert.deepEqual(def.check(['admin', 'technical', 'analyst', 'viewer']),
    ['viewer', 'analyst', 'technical', 'admin']);
  for (const value of [[], ['technical', 'technical'], ['root'], ['DASH_Admin'], ['admin', ''],
    'admin', ['admin', 1], null, undefined, {}, true]) {
    rejects(def, value);
  }
});

test('diagnostics.retention_days accepts whole days 1..365 and rejects everything else', () => {
  const def = settingDef('diagnostics.retention_days');
  for (const value of [1, 30, 90, 365]) assert.equal(def.check(value), value, String(value));
  for (const value of [0, -1, 366, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '30', true, null,
    undefined, [], {}]) {
    rejects(def, value);
  }
});

test('snapshots.rollback_steps accepts whole steps 1..5 and rejects everything else', () => {
  const def = settingDef('snapshots.rollback_steps');
  for (const value of [1, 2, 3, 5]) assert.equal(def.check(value), value, String(value));
  for (const value of [0, -1, 6, 2.5, Number.NaN, Number.POSITIVE_INFINITY, '2', true, null,
    undefined, [], {}]) {
    rejects(def, value);
  }
});

test('people.show_creator accepts only literal booleans', () => {
  const def = settingDef('people.show_creator');
  assert.equal(def.check(true), true);
  assert.equal(def.check(false), false);
  for (const value of ['true', 'false', 1, 0, null, undefined, {}, [], [true]]) {
    rejects(def, value);
  }
});

test('currency.eur_rate_type accepts only the three rate types', () => {
  const def = settingDef('currency.eur_rate_type');
  for (const value of ['EURX', 'M', 'P']) assert.equal(def.check(value), value, value);
  for (const value of ['eurx', 'B', '', ['M'], 1, true, null, undefined, {}]) rejects(def, value);
});

test('intercompany.migration_document_types takes two-character types, none twice, and may be empty', () => {
  const def = settingDef('intercompany.migration_document_types');
  assert.deepEqual(def.check([]), []);
  assert.deepEqual(def.check(['ZZ']), ['ZZ']);
  assert.deepEqual(def.check(['zz', 'A1']), ['A1', 'ZZ']);
  for (const value of [['Z'], ['ZZZ'], ['Z '], ['Z-'], ['ZZ', 'zz'], [''], [1], 'ZZ', null, undefined, {}, true]) {
    rejects(def, value);
  }
});
