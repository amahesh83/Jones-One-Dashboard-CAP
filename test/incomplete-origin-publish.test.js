import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import cds from '@sap/cds';
import { parseCsv } from '../srv/measures/csv.ts';
import { buildIncompleteOrigin } from '../srv/core-incomplete-origin.ts';
import { publishIncompleteOrigin, stageIncompleteOrigin } from '../srv/incomplete-origin-publish.ts';

const folder = new URL('../parity/incomplete-origin/', import.meta.url);
const json = (file) => JSON.parse(readFileSync(new URL(file, folder), 'utf8'));
const [header, ...values] = parseCsv(readFileSync(new URL('input/ledger.csv', folder), 'utf8'));
const rows = values.map((value) => Object.fromEntries(header.map((field, index) => [field, value[index]])));
const controls = json('input/controls.json');
const settings = json('input/settings.json');
const options = { ...controls, settings };
const expected = json('expected.json');

function fixturePublication() {
  const groups = expected.map((row) => ({
    company_code: row.company_code, basis: row.basis, currency: row.currency,
    metric_revision: settings.metric_revision, expected_origins: settings.expected_origins.join(','),
    po_total: row.po_total, non_po_total: row.non_po_total, total_text: row.total,
    missing_origins: row.missing_origins.join(','),
  }));
  const details = expected.flatMap((row) => row.contributing_rows.flatMap(({ origin, row_keys }) =>
    row_keys.map((row_key) => ({ company_code: row.company_code, basis: row.basis, currency: row.currency, origin, row_key }))));
  const coverage = controls.controls.map(([basis, company_code, currency, source_rows, source_total_text]) => ({
    company_code, basis, currency, metric_revision: settings.metric_revision,
    expected_origins: settings.expected_origins.join(','), source_rows, source_total_text,
  }));
  return { groups, details, coverage };
}

async function memoryDb(t) {
  const model = await cds.load(['db', 'srv']);
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  t.after(() => db.disconnect());
  return db;
}

async function syntheticLoad(db) {
  const load_id = randomUUID();
  await db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({
    load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString(),
  }));
  return load_id;
}

test('synthetic incomplete-origin publication matches independent group, detail and coverage fixtures', async (t) => {
  const db = await memoryDb(t);
  const load_id = await syntheticLoad(db);
  const fixture = fixturePublication();
  const built = await buildIncompleteOrigin(db, load_id, rows, options);
  assert.deepEqual(built, fixture);
  const staged = await stageIncompleteOrigin(db, load_id, fixture);
  assert.equal(staged.status, 'checked');
  await publishIncompleteOrigin(db, staged.version);

  const groups = await db.run(cds.ql.SELECT.from('jod.mart.IncompleteOriginGroups').where({ version: staged.version }));
  const details = await db.run(cds.ql.SELECT.from('jod.mart.IncompleteOriginDetails').where({ version: staged.version }));
  const coverage = await db.run(cds.ql.SELECT.from('jod.mart.IncompleteOriginCoverage').where({ version: staged.version }));
  assert.equal(groups.length, 5);
  assert.equal(details.length, 6);
  assert.equal(coverage.length, 7);
  const zero = groups.find((row) => row.company_code === 'S001' && row.basis === 'DOCUMENT' && row.currency === 'EUR');
  assert.equal(zero.po_total, null);
  assert.equal(String(zero.non_po_total), '0.00');
  assert.equal(zero.total_text, null);
  assert.ok(groups.every((row) => row.total_text === null));
});

test('synthetic incomplete-origin rejects missing Finance settings and mismatched source controls before writing', async (t) => {
  const db = await memoryDb(t);
  const load_id = await syntheticLoad(db);
  const withoutSettings = { ...options, settings: undefined };
  await assert.rejects(buildIncompleteOrigin(db, load_id, rows, withoutSettings), /explicit Finance expected_origins/);
  const altered = { ...options, controls: options.controls.map((row, index) => index === 1 ? [...row.slice(0, 4), '99.99'] : row) };
  await assert.rejects(buildIncompleteOrigin(db, load_id, rows, altered), /rejected the supplied synthetic invoice rows or controls/);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.core.IncompleteOriginCoverage').where({ load_id }))).length, 0);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.mart.Versions').where({ measure: 'incomplete-origin' }))).length, 0);
});

test('incomplete-origin staging rejects altered contributing keys and cannot publish them', async (t) => {
  const db = await memoryDb(t);
  const load_id = await syntheticLoad(db);
  const fixture = fixturePublication();
  await buildIncompleteOrigin(db, load_id, rows, options);
  const { UPDATE } = cds.ql;
  await db.run(UPDATE('jod.core.IncompleteOriginDetails').set({ row_key: 'forged/001' })
    .where({ load_id, company_code: 'S001', basis: 'DOCUMENT', currency: 'USD', origin: 'PO' }));
  await assert.rejects(stageIncompleteOrigin(db, load_id, fixture), /CORE differs from synthetic fixture controls/);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.mart.Versions').where({ measure: 'incomplete-origin' }))).length, 0);
});

test('a reconciled complete replacement publishes no missing-origin group and supersedes stale active data', async (t) => {
  const db = await memoryDb(t);
  const firstLoad = await syntheticLoad(db);
  const fixture = fixturePublication();
  await buildIncompleteOrigin(db, firstLoad, rows, options);
  const first = await stageIncompleteOrigin(db, firstLoad, fixture);
  await publishIncompleteOrigin(db, first.version);

  const replacementLoad = await syntheticLoad(db);
  const replacementRows = [
    { company_code: 'S001', document_key: 'DOC-1', line_key: '001', posting_date: '2026-02-01', origin: 'PO', event_kind: 'INVOICE', net_document: '5.00', currency_document: 'USD', net_local: '10', currency_local: 'JPY', reversal_document: '', reversal_line: '' },
    { company_code: 'S001', document_key: 'DOC-2', line_key: '001', posting_date: '2026-02-02', origin: 'NON_PO', event_kind: 'INVOICE', net_document: '10.00', currency_document: 'USD', net_local: '20', currency_local: 'JPY', reversal_document: '', reversal_line: '' },
  ];
  const replacementOptions = {
    companies: ['S001'], company_currencies: { S001: 'JPY' }, currency_decimals: { USD: 2, JPY: 0 },
    controls: [['DOCUMENT', 'S001', 'USD', 2, '15.00'], ['LOCAL', 'S001', 'JPY', 2, '30']],
    settings: { metric_revision: 'incomplete-origin-v1', expected_origins: ['PO', 'NON_PO'] },
  };
  const replacement = await buildIncompleteOrigin(db, replacementLoad, replacementRows, replacementOptions);
  assert.deepEqual(replacement.groups, []);
  assert.deepEqual(replacement.details, []);
  const second = await stageIncompleteOrigin(db, replacementLoad, replacement);
  assert.equal(second.status, 'checked');
  await publishIncompleteOrigin(db, second.version);
  assert.equal(await (async () => {
    const [active] = await db.run(cds.ql.SELECT.from('jod.mart.Active').where({ measure: 'incomplete-origin' }));
    return active?.version;
  })(), second.version);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.mart.IncompleteOriginGroups').where({ version: second.version }))).length, 0);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.mart.IncompleteOriginCoverage').where({ version: second.version }))).length, 2);
});
