// Information page (step 7.7): the text is the measure sheets' text, the data-as-of time is the live load's, the
// currency policy states the current Group EUR view and rate rules, and every role (and only a person with access) may read it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { calculateInvoiced } from '../srv/invoiced.ts';
import { WORKED_EXAMPLES } from '../srv/admin-information-examples.ts';
import { parseCsv } from '../load/synthetic.ts';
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
  for (const m of await measures()) assert.deepEqual([m.live_version, m.live_since, m.loaded_at, m.source], [null, null, null, null], m.sheet);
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

// AUD-07: screens said "synthetic" whatever had been loaded. The label now comes from the live version's own load.
test('the source is the live load\'s own, so a real extract is never reported as synthetic', async () => {
  const source = async () => (await measures()).find((m) => m.measure === 'invoiced').source;
  assert.equal(await source(), 'synthetic');
  const { SELECT, UPDATE } = cds.ql;
  const [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure: 'invoiced' }));
  const [version] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'invoiced', version: active.version }));
  const relabel = (label) => db.run(UPDATE('jod.raw.Loads').set({ source: label }).where({ load_id: version.load_id }));
  await relabel('qas-extract');
  try {
    assert.equal(await source(), 'qas-extract');
  } finally {
    await relabel('synthetic');
  }
});

test('a sheet without published data has no measure id and no version', async () => {
  const unpublished = (await measures()).find((m) => m.sheet === 'descriptions');
  assert.deepEqual([unpublished.measure, unpublished.live_version, unpublished.loaded_at], [null, null, null]);
});

test('it carries no company data: a viewer with no company reads it, and the rows have only the listed fields', async () => {
  const all = await measures('viewer');
  const keys = ['definition', 'live_since', 'live_version', 'loaded_at', 'measure', 'sheet', 'source', 'status', 'title', 'tooltip'];
  for (const m of all) assert.deepEqual(Object.keys(m).sort(), keys);
  assert.deepEqual(await measures('root'), all, 'every role sees the same page');
});

test('the currency policy states the current Group EUR view and amounts are never added across company currencies', async () => {
  const policy = (await call('viewer', 'information/currencyPolicy()')).body;
  assert.equal(policy.eur_view_on, true);
  assert.match(policy.in_force, /never added across currencies/);
  assert.match(policy.in_force, /Group EUR/);
  assert.match(policy.in_force, /chosen in Administration/);
  assert.match(policy.planned, /Group EUR is built/);
  assert.match(policy.planned, /currency\.eur_rate_type/);
  assert.match(policy.planned, /missing rate is shown as missing/i);
  assert.match(policy.planned, /Recoverable Money and Invoiced by company/);
  assert.doesNotMatch(policy.planned, /switched off|decision 10|planned \(step 6\.12\)/i);
  assert.ok(policy.in_force.length <= 800 && policy.planned.length <= 1200);
});

// The examples against the parity fixture: the real calculation over the reference ledger gives these exact figures.
const parity = (file) => readFileSync(new URL(`../parity/invoiced/${file}`, import.meta.url), 'utf8');
const ledger = parseCsv(parity('input/ledger.csv')).rows;
const options = JSON.parse(parity('input/controls.json'));
const expectedCases = JSON.parse(parity('expected.json'));

test('every worked example is the real Invoiced calculation over the parity fixture', () => {
  assert.ok(WORKED_EXAMPLES.length >= 2);
  for (const example of WORKED_EXAMPLES) {
    const dates = example.lines.map((line) => line.date).sort();
    const range = { date_from: dates[0], date_to: dates.at(-1) };
    const rows = ledger.filter((row) => row.company_code === example.company);
    // The lines shown are exactly the fixture rows in that range: nothing added, nothing left out.
    const inRange = rows.filter((row) => row.posting_date >= range.date_from && row.posting_date <= range.date_to);
    assert.deepEqual(
      example.lines.map((l) => [l.document, l.date, l.origin, l.amount, l.currency]),
      inRange.map((r) => [String(Number(r.document_key)), r.posting_date, r.origin, r.net_document, r.currency_document]), example.id);
    const whole = example.lines.length === rows.length;
    const { groups } = calculateInvoiced(ledger, whole ? options : { ...options, ...range });
    for (const result of example.results) {
      const group = groups.find((g) => g.company_code === example.company && g.basis === result.basis &&
        g.origin === result.origin && g.currency === result.currency);
      assert.ok(group, `${example.id}: no group for ${JSON.stringify(result)}`);
      assert.equal(group.total, result.total, `${example.id} ${result.label} ${result.basis}`);
    }
    // ... and it is what the pinned reference expected, for the whole period or for the stated date case.
    const reference = whole ? expectedCases.groups : expectedCases.posting_date_cases.find((c) => c.from === range.date_from && c.to === range.date_to)?.groups;
    assert.ok(reference, `${example.id}: the fixture has no such case`);
    for (const result of example.results) {
      assert.ok(reference.some((g) => g.company_code === example.company && g.basis === result.basis && g.origin === result.origin &&
        g.currency === result.currency && g.total === result.total), `${example.id}: reference differs for ${result.label}`);
    }
  }
});

test('the first example: spend is the two origins added within one currency, and the sums in the note are true', () => {
  const [example] = WORKED_EXAMPLES;
  const spend = (basis) => example.results.filter((r) => r.basis === basis).map((r) => Number(r.total)).reduce((a, b) => a + b, 0);
  assert.equal(spend('DOCUMENT'), 80);
  assert.equal(spend('LOCAL'), 800);
  assert.equal(100.125 - 20.125, 80);
  assert.equal(50 - 50, 0);
  for (const piece of ['100.125 - 20.125 = 80.000', '50.000 - 50.000 = 0.000', '80.000 BHD', '800 JPY']) assert.ok(example.note.includes(piece), piece);
  const [, second] = WORKED_EXAMPLES;
  assert.match(second.note, /4 January/);
  assert.match(second.note, /2 January/);
});

test('the service gives every role the examples, as data', async () => {
  const all = (await call('viewer', 'information/examples()')).body.value;
  assert.deepEqual(all.map((e) => e.id), WORKED_EXAMPLES.map((e) => e.id));
  assert.equal(all[0].lines.length, 4);
  assert.deepEqual(all[0].results.map((r) => r.total), ['80.000', '0.000', '800', '0']);
  assert.equal((await call('nobody', 'information/examples()')).status, 403);
  assert.equal((await call(null, 'information/examples()')).status, 401);
});
