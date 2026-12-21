// Admin settings (step 7.2): admins only, every value checked against what its measure accepts, every change
// audited with before and after, and a change counts on the next read. Synthetic data only.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { REGISTRY } from '../srv/admin-settings-registry.ts';
import { settingValue } from '../srv/admin-settings.ts';
import { isOverdue, parseTimingSettings } from '../srv/measures/timing.ts';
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

test('a change takes effect on the measure that reads it, and is audited with before and after', async () => {
  const day = (when) => isOverdue('2026-01-10', when, 3);
  assert.equal(day('2026-01-14'), true); // 4 days late, tolerance 3
  assert.equal((await set('root', 'timing.overdue_tolerance_days', '5')).status, 204);
  const tolerance = await settingValue(db, 'timing.overdue_tolerance_days');
  assert.equal(tolerance, 5);
  assert.equal(isOverdue('2026-01-10', '2026-01-14', tolerance), false, 'the same delivery is no longer overdue');
  assert.equal(isOverdue('2026-01-10', '2026-01-16', tolerance), true);
  const now = await get('timing.overdue_tolerance_days');
  assert.deepEqual([now.value, now.default_value, now.is_default, now.changed_by], ['5', '3', false, 'root']);
  const [row] = await audit();
  assert.deepEqual([row.user_id, row.subject], ['root', 'timing.overdue_tolerance_days']);
  assert.equal(row.filter, '{"after":5,"before":3,"setting":"timing.overdue_tolerance_days"}');
  assert.equal(row.filter_hash, null);
  assert.equal(row.row_count, null);
});

test('setting the value already in force changes and records nothing', async () => {
  const before = (await audit()).length;
  assert.equal((await set('root', 'timing.overdue_tolerance_days', '5')).status, 204);
  assert.equal((await set('root', 'committed.categories', '["PO"]')).status, 204); // the default
  assert.equal((await audit()).length, before);
  assert.equal((await get('committed.categories')).is_default, true);
});

test('lists are stored in one canonical order and states must include ACTIVE', async () => {
  assert.equal((await set('root', 'committed.included_states', '["UNRELEASED","ACTIVE"]')).status, 204);
  assert.equal((await get('committed.included_states')).value, '["ACTIVE","UNRELEASED"]');
  assert.deepEqual(await settingValue(db, 'committed.included_states'), ['ACTIVE', 'UNRELEASED']);
  assert.equal((await set('root', 'committed.included_states', '["ACTIVE","UNRELEASED"]')).status, 204, 'same, other order');
  assert.equal((await audit()).filter((r) => r.subject === 'committed.included_states').length, 1);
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
    ['timing.overdue_tolerance_days', '31'], ['timing.overdue_tolerance_days', '-1'], ['timing.overdue_tolerance_days', '2.5'],
    ['timing.overdue_tolerance_days', '"3"'], ['timing.overdue_tolerance_days', 'null'], ['timing.overdue_tolerance_days', '[3]'],
    ['committed.categories', '[]'], ['committed.categories', '["CONTRACT"]'], ['committed.categories', '["PO","PO"]'],
    ['committed.categories', '"PO"'], ['committed.categories', '[1]'],
    ['committed.included_states', '["BLOCKED"]'], ['committed.included_states', '["ACTIVE","HELD"]'],
    ['committed.included_states', '["ACTIVE","DELETED"]'],
    ['timing.overdue_tolerance_days', 'not json'], ['timing.overdue_tolerance_days', ''],
    ['committed.categories', JSON.stringify(['PO'].concat(Array(900).fill('x')))],
  ];
  for (const [name, value] of refused) assert.equal((await set('root', name, value)).status, 400, `${name} ${value.slice(0, 30)}`);
  assert.equal((await call('root', 'settings/set', { method: 'POST', headers: json, body: JSON.stringify({ name: 'timing.overdue_tolerance_days', value: 7 }) })).status, 400, 'value must be text');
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
  assert.equal((await reset('root', 'timing.overdue_tolerance_days')).status, 204);
  assert.equal(await settingValue(db, 'timing.overdue_tolerance_days'), 3);
  assert.equal((await get('timing.overdue_tolerance_days')).is_default, true);
  const rows = await audit();
  assert.equal(rows.length, before + 1);
  assert.equal(rows.at(-1).filter, '{"after":3,"before":5,"reset":true,"setting":"timing.overdue_tolerance_days"}');
  assert.equal((await reset('root', 'timing.overdue_tolerance_days')).status, 204);
  assert.equal((await audit()).length, before + 1);
});

test('the audit trail shows the changes to the admins, and the settings carry who and when', async () => {
  const events = await call('root', 'audit/Events?$filter=action eq \'config\'');
  assert.equal(events.status, 200);
  assert.ok(events.body.value.length >= 3);
  const now = await get('committed.included_states');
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
    const response = await set('root', 'timing.overdue_tolerance_days', '9');
    assert.ok(response.status >= 500, `status ${response.status}`);
  } finally { await db.run('DROP TRIGGER audit_down'); }
  assert.equal(await settingValue(db, 'timing.overdue_tolerance_days'), 3, 'no audit, no change');
  assert.equal((await set('root', 'timing.overdue_tolerance_days', '9')).status, 204, 'works again afterwards');
});

test('a stored value that its check no longer accepts is never handed to a measure', async () => {
  // As after a check is made stricter: written straight to the table, as an older release would have saved it.
  await db.run(cds.ql.UPSERT.into('jod.settings.Values').entries({
    name: 'timing.overdue_tolerance_days', value: '99', changed_by: 'root', changed_at: new Date().toISOString(),
  }));
  await assert.rejects(settingValue(db, 'timing.overdue_tolerance_days'), /0 to 30/);
  await reset('root', 'timing.overdue_tolerance_days');
  assert.equal(await settingValue(db, 'timing.overdue_tolerance_days'), 3);
});
