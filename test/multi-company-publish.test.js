// Step 3.4, option A (docs/runbooks/multi-company-publish-gap.md): one load holds everything published so far,
// and a version that drops a live company or month is refused. T-numbers are that note's section 6.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { activeVersion, publishInvoiced, publishMeasure, rollbackInvoiced, rollbackMeasure, stageInvoiced, stageMeasure } from '../srv/publish.ts';
import { liveVersion } from '../srv/summary.ts';

const model = await cds.load('db');
const { SELECT, DELETE, INSERT } = cds.ql;

async function database() {
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  return db;
}

const total = (company_code, basis, currency, lines, amount, period = '2026-01') =>
  ({ company_code, period, basis, currency, lines, total: amount });
// The source system's totals for the synthetic invoiced load, stated by hand.
const controls = [
  total('S001', 'DOCUMENT', 'BHD', 4, '80.000'),
  total('S001', 'LOCAL', 'JPY', 4, '800'),
  total('S002', 'DOCUMENT', 'JPY', 1, '100'),
  total('S002', 'LOCAL', 'BHD', 1, '0.250'),
];

// An invoiced load reduced to the given companies: the other companies' CORE rows are deleted.
async function invoicedLoad(db, companies = ['S001', 'S002']) {
  const load_id = await loadSynthetic(db, 'invoiced');
  await buildInvoiced(db, load_id);
  const gone = ['S001', 'S002'].filter((code) => !companies.includes(code));
  if (gone.length) await db.run(DELETE.from('jod.core.InvoiceLines').where({ load_id, company_code: { in: gone } }));
  return load_id;
}
const stageCompanies = async (db, companies) => stageInvoiced(
  db, await invoicedLoad(db, companies), controls.filter((c) => companies.includes(c.company_code)));

// A version of any measure with the given company and month groups, without CORE rows.
async function bare(db, measure, groups) {
  const load_id = randomUUID();
  await db.run(INSERT.into('jod.raw.Loads').entries({ load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString() }));
  const totals = groups.map(([company, period]) => total(company, 'LOCAL', 'EUR', 1, '1.00', period));
  return stageMeasure(db, measure, load_id, totals, async () => totals);
}
const allGroups = [['S001', '2026-01'], ['S001', '2026-02'], ['S002', '2026-01'], ['S002', '2026-02']];

const count = async (db, entity, where = {}) => (await db.run(SELECT.from(`jod.mart.${entity}`).where(where))).length;
const everything = async (db) => [await count(db, 'Versions'), await count(db, 'ControlTotals'), await count(db, 'InvoiceLines'), await activeVersion(db)];

test('T1 a later single-company load cannot replace the live scope; the reader still shows the first company', async () => {
  const db = await database();
  const first = await stageCompanies(db, ['S001']);
  assert.equal(first.status, 'checked');
  await publishInvoiced(db, first.version);
  const second = await stageCompanies(db, ['S002']);
  assert.equal(second.status, 'checked');
  await assert.rejects(publishInvoiced(db, second.version), /drops published.*S001 2026-01/);
  assert.equal(await activeVersion(db), first.version);
  const live = await liveVersion(db, ['S001', 'S002']);
  assert.deepEqual([live.published, live.missing], [['S001'], ['S002']]);
});

test('T2 a full-scope load shows every company from one load', async () => {
  const db = await database();
  const staged = await stageCompanies(db, ['S001', 'S002']);
  await publishInvoiced(db, staged.version);
  const live = await liveVersion(db, ['S001', 'S002']);
  assert.deepEqual([live.published, live.missing], [['S001', 'S002'], []]);
  assert.equal((await db.run(SELECT.from('jod.raw.Loads'))).length, 1);
});

test('T3 publish refuses a version that drops a published company, names it, and leaves the live version alone', async () => {
  const db = await database();
  const full = await stageCompanies(db, ['S001', 'S002']);
  await publishInvoiced(db, full.version);
  const shrunk = await stageCompanies(db, ['S001']);
  assert.equal(shrunk.status, 'checked');
  const before = await everything(db);
  await assert.rejects(publishInvoiced(db, shrunk.version), (error) => {
    assert.match(error.message, /drops published/);
    assert.match(error.message, /S002 2026-01/);
    assert.doesNotMatch(error.message, /S001/);
    assert.doesNotMatch(error.message, /\d\.\d|800|80\.|100|0\.250/, 'names groups, never amounts');
    return true;
  });
  assert.deepEqual(await everything(db), before);
  assert.equal(await activeVersion(db), full.version);
});

test('T4 publish refuses a version that drops a month', async () => {
  const db = await database();
  const full = await bare(db, 'paid', allGroups);
  await publishMeasure(db, 'paid', full.version);
  const fewer = await bare(db, 'paid', allGroups.filter(([, period]) => period === '2026-01'));
  assert.equal(fewer.status, 'checked');
  await assert.rejects(publishMeasure(db, 'paid', fewer.version),
    /drops published.*S001 2026-02; S002 2026-02/);
  assert.equal(await activeVersion(db, 'paid'), full.version);
});

test('T5 a widening load that contains the old scope publishes', async () => {
  const db = await database();
  const first = await bare(db, 'paid', [['S001', '2026-01']]);
  await publishMeasure(db, 'paid', first.version);
  const wider = await bare(db, 'paid', allGroups);
  await publishMeasure(db, 'paid', wider.version);
  assert.equal(await activeVersion(db, 'paid'), wider.version);
  const live = await liveVersion(db, ['S001', 'S002'], 'paid');
  assert.deepEqual(live.published, ['S001', 'S002']);
  assert.equal(await count(db, 'ControlTotals', { measure: 'paid', version: wider.version }), 4);
});

test('T6 one failing company fails the whole version, names only that company, and the last good version stays live', async () => {
  const db = await database();
  const good = await stageCompanies(db, ['S001', 'S002']);
  await publishInvoiced(db, good.version);
  const off = controls.map((c) => (c.company_code === 'S002' && c.basis === 'DOCUMENT' ? { ...c, total: '101' } : c));
  const bad = await stageInvoiced(db, await invoicedLoad(db), off);
  assert.equal(bad.status, 'failed');
  assert.match(bad.problem, /S002/);
  assert.doesNotMatch(bad.problem, /S001/);
  await assert.rejects(publishInvoiced(db, bad.version), /Only a checked version/);
  assert.equal(await activeVersion(db), good.version);
});

test('T7 rollback after a refused shrink leaves the pointer alone and deletes nothing', async () => {
  const db = await database();
  const full = await stageCompanies(db, ['S001', 'S002']);
  await publishInvoiced(db, full.version);
  const shrunk = await stageCompanies(db, ['S001']);
  await assert.rejects(publishInvoiced(db, shrunk.version), /drops published/);
  const before = await everything(db);
  await assert.rejects(rollbackInvoiced(db), /No previous version/);
  assert.deepEqual(await everything(db), before);
  // A refused publish also leaves the one-step-back rule as it was after the successful one.
  const wider = await bare(db, 'paid', [['S001', '2026-01']]);
  await publishMeasure(db, 'paid', wider.version);
  const widest = await bare(db, 'paid', [['S001', '2026-01'], ['S002', '2026-01']]);
  await publishMeasure(db, 'paid', widest.version);
  assert.equal(await rollbackMeasure(db, 'paid'), wider.version);
});

test('T8 the loader writes one load for all companies, and a company that did not report blocks staging', {
  todo: 'Waits for the loader (step 3.2). It does not exist yet; see docs/runbooks/multi-company-publish-gap.md R2.',
}, () => {});

// Every measure's publish goes through publishMeasure, so the guard covers all of them.
const measures = ['invoiced', 'committed', 'fiscal-periods', 'commitment-ageing', 'allocation', 'po-counts',
  'down-payment-chains', 'lifecycle', 'open-commitment', 'received', 'invoice-timing', 'paid', 'payables-ageing', 'people', 'incomplete-origin', 'intercompany', 'project-costs', 'recoverable-money'];
for (const measure of measures) {
  test(`T9 ${measure} refuses a version that drops a published company or month`, async () => {
    const db = await database();
    const full = await bare(db, measure, allGroups);
    await publishMeasure(db, measure, full.version);
    const dropsCompany = allGroups.slice(0, 2);
    const dropsMonth = [allGroups[0], allGroups[2]];
    for (const kept of [dropsCompany, dropsMonth]) {
      const shrunk = await bare(db, measure, kept);
      await assert.rejects(publishMeasure(db, measure, shrunk.version), /drops published/);
    }
    assert.equal(await activeVersion(db, measure), full.version);
  });
}

test('T9 every *-publish.ts wrapper publishes through publishMeasure, and every measure above has one', () => {
  const dir = new URL('../srv/', import.meta.url);
  const wrappers = readdirSync(dir).filter((file) => file.endsWith('-publish.ts'));
  assert.ok(wrappers.length >= 10);
  const named = new Set();
  for (const file of wrappers) {
    const source = readFileSync(new URL(file, dir), 'utf8');
    assert.match(source, /publishMeasure\(db, '/, `${file} must publish through publishMeasure`);
    for (const [, name] of source.matchAll(/publishMeasure\(db, '([a-z0-9-]+)'/g)) named.add(name);
  }
  for (const name of named) assert.ok(measures.includes(name), `${name} has a guard test above`);
});
