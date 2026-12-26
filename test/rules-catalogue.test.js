import { existsSync } from 'node:fs';
// The read-only rules catalogue (issue #430): the approved IDs, what may be edited, who may read it, and that
// nothing through it changes anything or names a person.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { REGISTRY } from '../srv/admin-settings-registry.ts';
import { CATALOGUE_DATA } from '../srv/rules/catalogue-data.ts';
import { DEFINITIONS, parseDefinitions } from '../srv/rules/definitions.ts';
import { addUser, startServer } from './server.js';

const claim = { roles: ['DASH_Viewer', 'DASH_Admin'] };
const ACTOR = 'zz-actor-7731';
const { db, call, stop } = await startServer(
  { [ACTOR]: claim, viewer: claim, analyst: claim, tech: claim, nobody: claim }, { access: 'table' });
after(stop);
await addUser(db, ACTOR, 'admin');
await addUser(db, 'viewer', 'viewer');
await addUser(db, 'analyst', 'analyst');
await addUser(db, 'tech', 'technical');

const list = async () => (await call(ACTOR, 'rules/catalogue()')).body.value;
const idsOf = (rows) => rows.map((row) => row.id);

test('it holds the 128 approved IDs, the nine existing settings among them', () => {
  assert.equal(DEFINITIONS.length, 128);
  assert.equal(new Set(idsOf(DEFINITIONS)).size, 128);
  // The sorted IDs of the approved register, joined with line feeds. A changed ID set needs a new approval.
  // 127th: currency.eur_rate_type, which the owner asked to have in Administration (decision 37).
  // 128th: intercompany.migration_document_types, an admin setting by specification 5.6 of the intercompany report.
  assert.equal(createHash('sha256').update(idsOf(DEFINITIONS).sort().join('\n')).digest('hex'),
    'bbba8e2d01a4d33563f0d7bcdea34f49c420fb213f5cee39a529f36c20acd837');
  const counts = {};
  for (const rule of DEFINITIONS) counts[rule.class] = (counts[rule.class] ?? 0) + 1;
  assert.deepEqual(counts, { G: 62, C: 28, L: 27, U: 2, E: 9 });
  assert.deepEqual(idsOf(DEFINITIONS.filter((rule) => rule.class === 'E')).sort(), REGISTRY.map((def) => def.name).sort());
});

test('only the six verified settings are editable, and the three unused ones say so', () => {
  assert.deepEqual(idsOf(DEFINITIONS.filter((rule) => rule.editable)).sort(), [
    'currency.eur_rate_type', 'diagnostics.record_detail_roles', 'diagnostics.retention_days',
    'intercompany.migration_document_types', 'people.show_creator', 'snapshots.rollback_steps']);
  assert.deepEqual(idsOf(DEFINITIONS.filter((rule) => rule.consumer_status === 'no_active_consumer')).sort(), [
    'committed.categories', 'committed.included_states', 'timing.overdue_tolerance_days']);
  for (const [className, status] of [['G', 'gated'], ['C', 'not_implemented'], ['L', 'verified'], ['U', 'verified']]) {
    for (const rule of DEFINITIONS.filter((each) => each.class === className)) {
      assert.equal(rule.consumer_status, status, rule.id);
      assert.equal(rule.editable, false, rule.id);
    }
  }
});

test('a row that does not fit the allow-list is refused', () => {
  const good = CATALOGUE_DATA.find((row) => row.class === 'G');
  assert.equal(parseDefinitions([good]).length, 1);
  const without = { ...good };
  delete without.steward;
  const cases = [
    null, 'reporting.timezone', [good], without,
    { ...good, sql: 'SELECT 1' }, { ...good, editable: true }, { ...good, label: 5 }, { ...good, label: '' },
    { ...good, summary: 'x'.repeat(201) }, { ...good, id: '__proto__' }, { ...good, id: 'constructor' },
    { ...good, id: 'Reporting.Timezone' }, { ...good, class: 'X' }, { ...good, class: 'E' },
    { ...good, disposition: 'approved' }, { ...good, disposition: 'toString' }, { ...good, steward: 'Nobody' },
    { ...good, id: 'people.show_creator' },
    JSON.parse(`{"__proto__":{},${JSON.stringify(good).slice(1)}`),
  ];
  for (const row of cases) assert.throws(() => parseDefinitions([row]), /Rules catalogue row 1/, JSON.stringify(row));
  assert.throws(() => parseDefinitions([good, good]), /listed twice/);
});

test('an admin reads every rule with its contract fields, and existing settings with their values', async () => {
  const rows = await list();
  assert.deepEqual(idsOf(rows), idsOf(DEFINITIONS));
  const fields = Object.keys(cds.model.definitions['RulesService.Descriptor'].elements).sort();
  for (const row of rows) assert.deepEqual(Object.keys(row).filter((key) => !key.startsWith('@')).sort(), fields, row.id);
  for (const def of REGISTRY) {
    const row = rows.find((each) => each.id === def.name);
    assert.equal(row.default_value, JSON.stringify(def.default), def.name);
    assert.equal(row.current_value, JSON.stringify(def.default), def.name);
    assert.equal(row.is_default, true, def.name);
    assert.ok(row.effective_timing, def.name);
  }
  for (const row of rows.filter((each) => each.class !== 'E')) {
    assert.equal(row.current_value, null, row.id);
    assert.equal(row.default_value, null, row.id);
  }
});

test('a changed setting shows its value now, without who changed it', async () => {
  const set = await call(ACTOR, 'settings/set', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'diagnostics.retention_days', value: '45' }) });
  assert.equal(set.status, 204);
  const response = await call(ACTOR, 'rules/catalogue()');
  const row = response.body.value.find((each) => each.id === 'diagnostics.retention_days');
  assert.deepEqual([row.current_value, row.default_value, row.is_default], ['45', '30', false]);
  assert.ok(!response.bytes.toString('utf8').includes(ACTOR), 'no user ID is sent');
});

test('nobody else may read it, and it has nothing that changes anything', async () => {
  for (const user of ['viewer', 'analyst', 'tech', 'nobody']) {
    assert.equal((await call(user, 'rules/catalogue()')).status, 403, user);
  }
  assert.equal((await call(null, 'rules/catalogue()')).status, 401);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    assert.notEqual(Math.floor((await call(ACTOR, 'rules/catalogue()', { method })).status / 100), 2, method);
  }
  const ours = Object.entries(cds.model.definitions).filter(([name]) => name.startsWith('RulesService.'));
  assert.deepEqual(ours.map(([name, def]) => [name, def.kind]).sort(),
    [['RulesService.Descriptor', 'type'], ['RulesService.catalogue', 'function']]);
});

test('no rule describes the supplier spend row limit the server no longer has (AUD-05)', () => {
  const rule = (id) => CATALOGUE_DATA.find((each) => each.id === id);
  for (const field of ['status', 'consumers', 'symbols']) {
    assert.doesNotMatch(rule('supplier.annual')[field], /100[,_]?000|TooManyRows|MAX_SUPPLIER_ROWS/, field);
  }
  assert.doesNotMatch(rule('exports.large').files, /MAX_SUPPLIER_ROWS/);
});

test('the migration document types rule names the Intercompany screen and its changed-list fields as consumers', () => {
  const rule = CATALOGUE_DATA.find((each) => each.id === 'intercompany.migration_document_types');
  assert.match(rule.consumers, /migration_list_changed/);
  assert.match(rule.consumers, /stay in Invoiced/);
  assert.match(rule.files, /app\/dashboard\/pages\/intercompany\/words\.js/);
  assert.match(rule.symbols, /migrationListNotice/);
});

test('the export safety rule no longer reports the closed access gap (AUD-23)', () => {
  const rule = CATALOGUE_DATA.find((each) => each.id === 'export.boundary');
  for (const field of ['status', 'consumers']) assert.doesNotMatch(rule[field], /OPEN|gap|not revalidated/, field);
});

// Wording checked against the code on 23 December 2026: each phrase below described something that had changed.
test('rules no longer describe behaviour that has since changed', () => {
  const stale = {
    'access.scope': ['consumers', /mid-request export edge/],
    'snapshots.rollback_steps': ['consumers', /rollback UI still absent/],
    'ap.keydate': ['consumers', /rejects non-synthetic load/],
    'alerts.routing': ['status', /incomplete-origin groups only/],
    'home.action': ['consumers', /Only fixed incomplete-origin action items/],
    'display.numbers': ['status', /blocked by issue #417/],
    'display.density': ['status', /awaits #417/],
    'money.basis': ['consumers', /Information currency policy shows EUR view off/],
    'money.group': ['status', /used by no load, service or screen yet|EUR view still off/],
    'money.rate_date': ['status', /no rate loader or service consumer yet/],
  };
  for (const [id, [field, phrase]] of Object.entries(stale)) {
    assert.doesNotMatch(CATALOGUE_DATA.find((each) => each.id === id)[field], phrase, id);
  }
  const moneyGroup = CATALOGUE_DATA.find((each) => each.id === 'money.group');
  assert.match(moneyGroup.status, /Group EUR is built/);
  assert.match(moneyGroup.consumers, /eur-read\.ts|scoped-service\.ts/);
  assert.match(moneyGroup.files, /app\/dashboard\/eur-view\.js/);
  const moneyRateDate = CATALOGUE_DATA.find((each) => each.id === 'money.rate_date');
  assert.doesNotMatch(moneyRateDate.consumers, /not imported by services or load job/);
  assert.match(moneyRateDate.consumers, /eur-read\.ts|eur-stage\.ts/);
  const moneyBasis = CATALOGUE_DATA.find((each) => each.id === 'money.basis');
  assert.doesNotMatch(moneyBasis.files, /group-currency\.ts:1-16 \(off\)/);
});

test('rules point at files that exist', () => {
  const ids = ['timing.bands', 'chain.identity', 'chain.filter', 'open.materiality', 'diagnostics.record_detail_roles',
    'diagnostics.retention_days'];
  for (const id of ids) {
    const { files } = CATALOGUE_DATA.find((each) => each.id === id);
    assert.doesNotMatch(files, /load\/bootstrap|\.cds\/\.ts/, id);
    for (const [path] of files.matchAll(/\b(?:app|srv|docs)\/[\w./-]*[\w-]/g)) assert.ok(existsSync(path), `${id}: ${path}`);
  }
});
