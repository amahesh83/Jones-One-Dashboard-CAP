// Information page (step 7.7): the text is the measure sheets' text, the data-as-of time is the live load's, the
// currency policy says the EUR view is off, and every role (and only a person with access) may read it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { MEASURE_SHEETS } from '../srv/admin-information-catalogue.ts';
import { SHEET_MEASURE } from '../srv/admin-information.ts';
import { OUTPUT, readCatalogue, render } from '../setup/measure-catalogue.js';
import { addUser, publishSynthetic, startServer } from './server.js';

const claim = { roles: ['DASH_Viewer', 'DASH_Admin'] }; // claims that must count for nothing
const { db, call, stop } = await startServer({ viewer: claim, analyst: claim, tech: claim, root: claim, nobody: claim }, { access: 'table' });
after(stop);
for (const [user, role] of [['viewer', 'viewer'], ['analyst', 'analyst'], ['tech', 'technical'], ['root', 'admin']]) await addUser(db, user, role);

const measures = async (user = 'viewer') => (await call(user, 'information/measures()')).body.value;

test('every role may read it; a person with no access row and nobody signed out may not', async () => {
  for (const user of ['viewer', 'analyst', 'tech', 'root']) {
    assert.equal((await call(user, 'information/measures()')).status, 200, user);
    assert.equal((await call(user, 'information/currencyPolicy()')).status, 200, user);
  }
  assert.equal((await call('nobody', 'information/measures()')).status, 403);
  assert.equal((await call('nobody', 'information/currencyPolicy()')).status, 403);
  assert.equal((await call(null, 'information/measures()')).status, 401);
});

test('it is read only', async () => {
  const response = await call('root', 'information/measures()', { method: 'POST' });
  assert.ok(response.status >= 400 && response.status < 500, `status ${response.status}`);
});

test('the catalogue is the measure sheets: generated file and sheets agree, nothing is hand-edited', () => {
  assert.deepEqual(MEASURE_SHEETS, readCatalogue(), 'run: node setup/measure-catalogue.js');
  assert.equal(readFileSync(OUTPUT, 'utf8'), render(readCatalogue()), 'run: node setup/measure-catalogue.js');
  assert.ok(MEASURE_SHEETS.length >= 15);
  for (const sheet of MEASURE_SHEETS) {
    assert.ok(sheet.title && sheet.status && sheet.definition, sheet.sheet);
    assert.ok(sheet.definition.length <= 5000 && sheet.status.length <= 500 && sheet.title.length <= 120, sheet.sheet);
    assert.ok((sheet.tooltip ?? '').length <= 600, sheet.sheet);
    assert.ok(!/^\s*Tooltip:/m.test(sheet.definition), `${sheet.sheet}: the tooltip is its own field`);
  }
});

test('each sheet is shown as the sheet says it, with its status', async () => {
  const all = await measures();
  assert.deepEqual(all.map((m) => m.sheet), MEASURE_SHEETS.map((s) => s.sheet));
  const invoiced = all.find((m) => m.sheet === 'invoiced');
  assert.equal(invoiced.title, 'Invoiced');
  assert.match(invoiced.definition, /^Invoiced = PO-based invoiced \+ non-PO invoiced\./);
  assert.match(invoiced.tooltip, /^Invoiced = PO-based \+ non-PO\. Net of credits and reversals;/);
  assert.match(invoiced.status, /not reconciled to SAP/);
  const sheet = readFileSync(new URL('../docs/measures/invoiced.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(sheet.includes(invoiced.definition.slice(0, 80).replace(/\s+/g, ' ')));
});

test('every published measure has a sheet, and every mapped sheet exists', () => {
  const sheets = new Set(MEASURE_SHEETS.map((s) => s.sheet));
  const published = Object.values(cds.model.definitions).map((d) => d['@jod.measure']).filter(Boolean);
  assert.ok(published.length >= 12);
  for (const id of published) assert.ok(Object.values(SHEET_MEASURE).includes(id), `no sheet for measure ${id}`);
  for (const sheet of Object.keys(SHEET_MEASURE)) assert.ok(sheets.has(sheet), `no sheet ${sheet}`);
});

test('data as of: nothing is live before a publish, the live version and load time after it', async () => {
  for (const m of await measures()) assert.deepEqual([m.live_version, m.live_since, m.loaded_at], [null, null, null], m.sheet);
  const version = await publishSynthetic(db);
  const [load] = await db.run(cds.ql.SELECT.from('jod.raw.Loads'));
  const [active] = await db.run(cds.ql.SELECT.from('jod.mart.Active').where({ measure: 'invoiced' }));
  const all = await measures();
  const invoiced = all.find((m) => m.measure === 'invoiced');
  assert.equal(invoiced.live_version, version);
  assert.equal(invoiced.loaded_at, load.loaded_at);
  assert.equal(invoiced.live_since, active.changed_at);
  for (const m of all.filter((x) => x.measure !== 'invoiced')) assert.equal(m.live_version, null, `${m.sheet} is not published`);
});

test('a sheet without published data has no measure id and no version', async () => {
  const people = (await measures()).find((m) => m.sheet === 'people');
  assert.deepEqual([people.measure, people.live_version, people.loaded_at], [null, null, null]);
});

test('it carries no company data: a viewer with no company reads it, and the rows have only the listed fields', async () => {
  const all = await measures('viewer');
  const keys = ['definition', 'live_since', 'live_version', 'loaded_at', 'measure', 'sheet', 'status', 'title', 'tooltip'];
  for (const m of all) assert.deepEqual(Object.keys(m).sort(), keys);
  assert.deepEqual(await measures('root'), all, 'every role sees the same page');
});

test('the currency policy says the EUR view is off and amounts are never added across currencies', async () => {
  const policy = (await call('viewer', 'information/currencyPolicy()')).body;
  assert.equal(policy.eur_view_on, false);
  assert.match(policy.in_force, /never added across currencies/);
  assert.match(policy.planned, /switched off/);
  assert.match(policy.planned, /decision 10/);
});
