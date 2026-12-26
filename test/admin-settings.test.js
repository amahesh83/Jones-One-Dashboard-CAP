// Admin settings (step 7.2): admins only, every value checked against what its measure accepts, every change
// audited with before and after, and a change counts on the next read. Synthetic data only.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { REGISTRY } from '../srv/admin-settings-registry.ts';
import { settingValue } from '../srv/admin-settings.ts';
import { parseTimingSettings } from '../srv/measures/timing.ts';
import { addUser, startServer } from './server.js';

const claim = { roles: ['DASH_Viewer', 'DASH_Admin'] }; // claims that must count for nothing
const { db, call, stop } = await startServer({ root: claim, viewer: claim, tech: claim, nobody: claim }, { access: 'table' });
after(stop);
await addUser(db, 'root', 'admin');
await addUser(db, 'viewer', 'viewer');
await addUser(db, 'tech', 'technical');

const json = { 'content-type': 'application/json' };
const set = (user, name, value) => call(user, 'settings/set', { method: 'POST', headers: json, body: JSON.stringify({ name, value }) });
const reset = (user, name) => call(user, 'settings/reset', { method: 'POST', headers: json, body: JSON.stringify({ name }) });
const list = async (user = 'root') => (await call(user, 'settings/list()')).body.value;
const get = async (name) => (await list()).find((s) => s.name === name);
const audit = () => db.run(cds.ql.SELECT.from('jod.audit.Events').where({ action: 'config' }).orderBy('at'));
const stored = () => db.run(cds.ql.SELECT.from('jod.settings.Values').orderBy('name'));

test('only an admin may read or change settings', async () => {
  for (const user of ['viewer', 'tech', 'nobody']) {
    assert.equal((await call(user, 'settings/list()')).status, 403, user);
    assert.equal((await set(user, 'timing.overdue_tolerance_days', '5')).status, 403, user);
    assert.equal((await reset(user, 'timing.overdue_tolerance_days')).status, 403, user);
  }
  assert.equal((await set(null, 'timing.overdue_tolerance_days', '5')).status, 401);
  assert.deepEqual(await stored(), []);
  assert.deepEqual(await audit(), []);
});

test('the list shows every registered setting at its default, with plain-English text', async () => {
  const all = await list();
  assert.deepEqual(all.map((s) => s.name), REGISTRY.map((d) => d.name));
  for (const s of all) {
    assert.equal(s.is_default, true);
    assert.equal(s.value, s.default_value);
    assert.ok(s.label && s.help && s.group, `${s.name} has text`);
    assert.equal(s.changed_by, null);
  }
});

test('the defaults are what the measures use today', async () => {
  const timing = parseTimingSettings(readFileSync(new URL('../config/timing-settings.json', import.meta.url), 'utf8'));
  assert.equal(await settingValue(db, 'timing.overdue_tolerance_days'), timing.overdue_tolerance_days);
  assert.equal(timing.overdue_tolerance_days, 3);
  assert.deepEqual(await settingValue(db, 'committed.categories'), ['PO']);
  assert.deepEqual(await settingValue(db, 'committed.included_states'), ['ACTIVE']);
});

test('a change is in force on the next read, and is audited with before and after', async () => {
  assert.equal(await settingValue(db, 'diagnostics.retention_days'), 30);
  assert.equal((await set('root', 'diagnostics.retention_days', '45')).status, 204);
  assert.equal(await settingValue(db, 'diagnostics.retention_days'), 45);
  const now = await get('diagnostics.retention_days');
  assert.deepEqual([now.value, now.default_value, now.is_default, now.changed_by], ['45', '30', false, 'root']);
  const [row] = await audit();
  assert.deepEqual([row.user_id, row.subject], ['root', 'diagnostics.retention_days']);
  assert.equal(row.filter, '{"after":45,"before":30,"setting":"diagnostics.retention_days"}');
  assert.equal(row.filter_hash, null);
  assert.equal(row.row_count, null);
});

test('setting the value already in force changes and records nothing', async () => {
  const before = (await audit()).length;
  assert.equal((await set('root', 'diagnostics.retention_days', '45')).status, 204);
  assert.equal((await set('root', 'snapshots.rollback_steps', '2')).status, 204); // the default
  assert.equal((await audit()).length, before);
  assert.equal((await get('snapshots.rollback_steps')).is_default, true);
});

test('lists are stored in one canonical order', async () => {
  const name = 'diagnostics.record_detail_roles';
  assert.equal((await set('root', name, '["admin","viewer"]')).status, 204);
  assert.equal((await get(name)).value, '["viewer","admin"]');
  assert.deepEqual(await settingValue(db, name), ['viewer', 'admin']);
  assert.equal((await set('root', name, '["viewer","admin"]')).status, 204, 'same, other order');
  assert.equal((await audit()).filter((r) => r.subject === name).length, 1);
});

test('the people.show_creator setting is a boolean and off by default', async () => {
  assert.equal(await settingValue(db, 'people.show_creator'), false);
  assert.equal((await set('root', 'people.show_creator', 'true')).status, 204);
  assert.equal(await settingValue(db, 'people.show_creator'), true);
  assert.equal((await set('root', 'people.show_creator', 'false')).status, 204);
  assert.equal((await set('root', 'people.show_creator', '"true"')).status, 400);
  await reset('root', 'people.show_creator');
  assert.equal(await settingValue(db, 'people.show_creator'), false);
});

test('a value the measure would refuse is refused, and nothing is stored or recorded', async () => {
  const before = JSON.stringify([await stored(), await audit()]);
  const refused = [
    ['diagnostics.retention_days', '366'], ['diagnostics.retention_days', '0'], ['diagnostics.retention_days', '2.5'],
    ['diagnostics.retention_days', '"3"'], ['diagnostics.retention_days', 'null'], ['diagnostics.retention_days', '[3]'],
    ['diagnostics.record_detail_roles', '[]'], ['diagnostics.record_detail_roles', '["owner"]'],
    ['diagnostics.record_detail_roles', '["admin","admin"]'], ['diagnostics.record_detail_roles', '"admin"'],
    ['diagnostics.record_detail_roles', '[1]'], ['snapshots.rollback_steps', '6'],
    ['diagnostics.retention_days', 'not json'], ['diagnostics.retention_days', ''],
    ['diagnostics.record_detail_roles', JSON.stringify(['admin'].concat(Array(900).fill('x')))],
  ];
  for (const [name, value] of refused) assert.equal((await set('root', name, value)).status, 400, `${name} ${value.slice(0, 30)}`);
  assert.equal((await call('root', 'settings/set', { method: 'POST', headers: json, body: JSON.stringify({ name: 'diagnostics.retention_days', value: 7 }) })).status, 400, 'value must be text');
  assert.equal(JSON.stringify([await stored(), await audit()]), before);
});

test('an unknown or odd setting name is refused', async () => {
  for (const name of ['nope', '', 'toString', '__proto__', 'timing.overdue_tolerance_days ', 'TIMING.OVERDUE_TOLERANCE_DAYS']) {
    assert.equal((await set('root', name, '1')).status, 404, JSON.stringify(name));
    assert.equal((await reset('root', name)).status, 404, JSON.stringify(name));
  }
  assert.equal((await call('root', 'settings/set', { method: 'POST', headers: json, body: '{}' })).status, 404);
});

test('reset puts the default back, is audited, and a second reset does nothing', async () => {
  const before = (await audit()).length;
  assert.equal((await reset('root', 'diagnostics.retention_days')).status, 204);
  assert.equal(await settingValue(db, 'diagnostics.retention_days'), 30);
  assert.equal((await get('diagnostics.retention_days')).is_default, true);
  const rows = await audit();
  assert.equal(rows.length, before + 1);
  assert.equal(rows.at(-1).filter, '{"after":30,"before":45,"reset":true,"setting":"diagnostics.retention_days"}');
  assert.equal((await reset('root', 'diagnostics.retention_days')).status, 204);
  assert.equal((await audit()).length, before + 1);
});

test('the audit trail shows the changes to the admins, and the settings carry who and when', async () => {
  const events = await call('root', 'audit/Events?$filter=action eq \'config\'');
  assert.equal(events.status, 200);
  assert.ok(events.body.value.length >= 3);
  const now = await get('diagnostics.record_detail_roles');
  assert.equal(now.changed_by, 'root');
  assert.match(now.changed_at, /^\d{4}-\d\d-\d\dT/);
});

test('every registered default passes its own check, and each check refuses an empty value', () => {
  for (const def of REGISTRY) {
    assert.deepEqual(def.check(def.default), def.default, def.name);
    assert.throws(() => def.check(undefined), def.name);
    assert.throws(() => def.check(null), def.name);
  }
  assert.equal(new Set(REGISTRY.map((d) => d.name)).size, REGISTRY.length, 'names are unique');
  for (const def of REGISTRY) assert.ok(def.name.length <= 60 && JSON.stringify(def.default).length <= 800);
});

test('a change is rolled back with its audit row when the audit write fails', async () => {
  // SQLite stands in for HANA: a trigger makes every audit insert fail, as a full or broken audit table would.
  await db.run('CREATE TRIGGER audit_down BEFORE INSERT ON jod_audit_Events BEGIN SELECT RAISE(ABORT, \'audit down\'); END');
  try {
    const response = await set('root', 'diagnostics.retention_days', '9');
    assert.ok(response.status >= 500, `status ${response.status}`);
  } finally { await db.run('DROP TRIGGER audit_down'); }
  assert.equal(await settingValue(db, 'diagnostics.retention_days'), 30, 'no audit, no change');
  assert.equal((await set('root', 'diagnostics.retention_days', '9')).status, 204, 'works again afterwards');
});

test('a stored value that its check no longer accepts is never handed to a measure', async () => {
  // As after a check is made stricter: written straight to the table, as an older release would have saved it.
  await db.run(cds.ql.UPSERT.into('jod.settings.Values').entries({
    name: 'diagnostics.retention_days', value: '999', changed_by: 'root', changed_at: new Date().toISOString(),
  }));
  await assert.rejects(settingValue(db, 'diagnostics.retention_days'), /1 to 365/);
  await reset('root', 'diagnostics.retention_days');
  assert.equal(await settingValue(db, 'diagnostics.retention_days'), 30);
});

// #429: nothing that runs reads these three (E-1, E-2), so the server refuses to change them, not only the screen.
const UNUSED = [
  ['timing.overdue_tolerance_days', '5', '3'],
  ['committed.categories', '["PO","SCHEDULING_AGREEMENT"]', '["PO"]'],
  ['committed.included_states', '["ACTIVE","BLOCKED"]', '["ACTIVE"]'],
];

async function assertRefused(response, label) {
  assert.equal(response.status, 409, `${label}: ${JSON.stringify(response.body)}`);
  assert.equal(response.body.error.code, 'SettingNotEditable', label);
  assert.equal(response.body.error.message, 'This setting is not currently applied to reports.', label);
}

async function assertUnusedRefused() {
  const before = JSON.stringify([await stored(), await audit()]);
  for (const [name, other, standard] of UNUSED) {
    // Another value, the default and a value its check would refuse all get the same answer.
    for (const value of [other, standard, 'not json']) {
      await assertRefused(await set('root', name, value), `set ${name} ${value}`);
    }
    await assertRefused(await reset('root', name), `reset ${name}`);
  }
  assert.equal(JSON.stringify([await stored(), await audit()]), before, 'nothing stored, removed or recorded');
}

test('the three settings nothing reads cannot be set or reset, with or without a stored value', async () => {
  await db.run(cds.ql.DELETE.from('jod.settings.Values').where({ name: { in: UNUSED.map(([name]) => name) } }));
  await assertUnusedRefused();
  for (const [name, , standard] of UNUSED) {
    const shown = await get(name);
    assert.deepEqual([shown.value, shown.default_value, shown.is_default, shown.editable, shown.consumer_status],
      [standard, standard, true, false, 'no_active_consumer'], name);
  }

  // Values an earlier release saved are kept and still shown.
  await db.run(cds.ql.INSERT.into('jod.settings.Values').entries(UNUSED.map(([name, value]) =>
    ({ name, value, changed_by: 'earlier', changed_at: '2026-12-01T00:00:00.000Z' }))));
  await assertUnusedRefused();
  for (const [name, other, standard] of UNUSED) {
    const shown = await get(name);
    assert.deepEqual([shown.value, shown.default_value, shown.is_default, shown.changed_by, shown.editable],
      [other, standard, false, 'earlier', false], name);
    assert.deepEqual(await settingValue(db, name), JSON.parse(other), name);
  }
});

test('the six settings with a reader stay editable, each change and reset audited', async () => {
  const changes = [
    ['people.show_creator', 'true'], ['diagnostics.record_detail_roles', '["admin"]'],
    ['diagnostics.retention_days', '60'], ['snapshots.rollback_steps', '4'], ['currency.eur_rate_type', '"M"'],
    ['intercompany.migration_document_types', '["AB","ZZ"]'],
  ];
  assert.deepEqual((await list()).filter((s) => s.editable).map((s) => s.name).sort(), changes.map(([name]) => name).sort());
  for (const [name, value] of changes) {
    await reset('root', name);
    const before = (await audit()).length;
    assert.equal((await set('root', name, value)).status, 204, name);
    assert.deepEqual([(await get(name)).value, (await get(name)).consumer_status], [value, 'verified'], name);
    assert.equal((await reset('root', name)).status, 204, name);
    assert.equal((await get(name)).is_default, true, name);
    assert.equal((await audit()).length, before + 2, name);
  }
});
