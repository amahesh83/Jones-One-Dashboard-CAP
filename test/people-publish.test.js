import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import cds from '@sap/cds';
import { buildPeople } from '../srv/core-people.ts';
import { publishPeople, stagePeople } from '../srv/people-publish.ts';

const model = await cds.load('db');
const { SELECT, INSERT } = cds.ql;
const source = new URL('../parity/people/', import.meta.url);
const expectedParity = JSON.parse(readFileSync(new URL('expected.json', source), 'utf8'));
const decimalExpected = JSON.parse(readFileSync(new URL('decimal-expected.json', source), 'utf8'));
const [header, ...lines] = readFileSync(new URL('input/ledger.csv', source), 'utf8').trim().split(/\r?\n/);
const columns = header.split(',');
const rows = lines.map((line) => Object.fromEntries(line.split(',').map((cell, index) => [columns[index], cell])));
const identities = { technicalUsers: new Set(['BATCH02']), requesterAliases: new Map([['TEAM ALPHA', 'U0009']]) };
const creatorList = { technical: new Set(['BATCH01']), business: new Set(['U0009', 'U0100']) };
const input = { rows, identities, creatorList, companies: new Set(['C1', 'C3']), start: '2026-01-01', end: '2026-01-31' };
const expectedGroups = expectedParity.groups.map((row) => ({
  company_code: row.company, document_kind: row.kind, currency_code: row.currency,
  classification: row.classification, amount_text: row.amount, documents: row.documents,
  basis: row.basis, label: row.label, ruleset: row.ruleset,
}));
const controls = {
  groups: expectedGroups,
  coverage: [
    { company_code: 'C1', date_from: input.start, date_to: input.end, state: 'available',
      documents: 6, unclassified_documents: 1, reason: '', ruleset: 'creator-classification-v1' },
    { company_code: 'C3', date_from: input.start, date_to: input.end, state: 'available',
      documents: 0, unclassified_documents: 0, reason: '', ruleset: 'creator-classification-v1' },
  ],
};

async function database() {
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  return db;
}

async function syntheticLoad(db) {
  const load_id = randomUUID();
  await db.run(INSERT.into('jod.raw.Loads').entries({
    load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString(),
  }));
  return load_id;
}

test('People stages and publishes only parity-matched aggregate groups and company coverage', async () => {
  const db = await database();
  const load_id = await syntheticLoad(db);
  const built = await buildPeople(db, load_id, input);
  assert.deepEqual(built, controls);
  const coreGroups = await db.run(SELECT.from('jod.core.PeopleGroups').where({ load_id }));
  const coreCoverage = await db.run(SELECT.from('jod.core.PeopleCoverage').where({ load_id }));
  const before = JSON.stringify([...coreGroups, ...coreCoverage]);
  for (const id of ['BATCH01', 'BATCH02', 'TEAM ALPHA', 'U0001', 'U0009', 'U0100', 'R1B', 'P2B']) {
    assert.equal(before.includes(id), false, `stored People output leaked ${id}`);
  }
  assert.deepEqual(Object.keys(coreGroups[0]).filter((key) => !['load_id'].includes(key)).sort(), [
    'amount_text', 'basis', 'classification', 'company_code', 'currency_code', 'document_kind', 'documents', 'label', 'ruleset',
  ].sort());
  const staged = await stagePeople(db, load_id, controls);
  assert.deepEqual(staged, { version: 1, status: 'checked', problem: '' });
  const countMarkers = await db.run(SELECT.from('jod.mart.ControlTotals').where({ measure: 'people', version: staged.version }));
  assert.deepEqual(countMarkers.map((row) => [row.company_code, row.basis, row.currency, row.lines, row.total]), [
    ['C1', 'COUNT', 'XXX', 6, '0.000000'], ['C3', 'COUNT', 'XXX', 0, '0.000000'],
  ]);
  assert.equal((await db.run(SELECT.from('jod.mart.PeopleGroups'))).length, expectedGroups.length);
  assert.equal((await db.run(SELECT.from('jod.mart.Active').where({ measure: 'people' }))).length, 0);
  await publishPeople(db, staged.version);
  const published = await db.run(SELECT.from('jod.mart.PeopleGroups').where({ version: staged.version }));
  const coverage = await db.run(SELECT.from('jod.mart.PeopleCoverage').where({ version: staged.version }));
  assert.equal(published.length, expectedGroups.length);
  assert.equal(coverage.length, 2);
  assert.deepEqual(published.map((row) => row.amount_text), expectedGroups.map((row) => row.amount_text));
  assert.equal(JSON.stringify([...published, ...coverage]).includes('BATCH01'), false);
});

test('incomplete or mismatched aggregate controls fail staging and cannot publish', async () => {
  const db = await database();
  const load_id = await syntheticLoad(db);
  await buildPeople(db, load_id, input);
  const bad = { ...controls, groups: controls.groups.slice(1) };
  const staged = await stagePeople(db, load_id, bad);
  assert.equal(staged.status, 'failed');
  assert.equal(staged.problem, 'People groups or coverage differ from synthetic controls');
  await assert.rejects(publishPeople(db, staged.version), /Only a checked version/);
  assert.equal((await db.run(SELECT.from('jod.mart.PeopleGroups'))).length, 0);

  const changedLoad = await syntheticLoad(db);
  await buildPeople(db, changedLoad, input);
  await db.run(cds.ql.DELETE.from('jod.core.PeopleGroups').where({ load_id: changedLoad, classification: 'TECHNICAL' }));
  const missing = await stagePeople(db, changedLoad, { ...controls, groups: controls.groups.filter((row) => row.classification !== 'TECHNICAL') });
  assert.equal(missing.status, 'failed', 'coverage totals detect a missing group even if its control is also missing');
});

test('a non-synthetic load cannot build People aggregates', async () => {
  const db = await database();
  const load_id = randomUUID();
  await db.run(INSERT.into('jod.raw.Loads').entries({
    load_id, source: 'legacy', client: '300', loaded_at: new Date().toISOString(),
  }));
  await assert.rejects(buildPeople(db, load_id, input), /requires a synthetic load/);
  assert.equal((await db.run(SELECT.from('jod.core.PeopleGroups'))).length, 0);
});

test('unavailable classification retains only coverage counts, and exact amount text survives publication', async () => {
  const db = await database();
  const load_id = await syntheticLoad(db);
  const unavailableInput = {
    ...input, identities: { technicalUsers: new Set(), requesterAliases: new Map() },
    creatorList: { technical: new Set(), business: new Set(['U0009']) },
  };
  const expected = {
    groups: [],
    coverage: controls.coverage.map((row) => ({ ...row, state: 'not_available',
      documents: row.company_code === 'C1' ? 6 : 0, unclassified_documents: null,
      reason: 'creator classification not available: no technical-creator list supplied' })),
  };
  assert.deepEqual(await buildPeople(db, load_id, unavailableInput), expected);
  const staged = await stagePeople(db, load_id, expected);
  assert.equal(staged.status, 'checked');
  await publishPeople(db, staged.version);
  assert.equal((await db.run(SELECT.from('jod.mart.PeopleGroups'))).length, 0);
  assert.deepEqual((await db.run(SELECT.from('jod.mart.PeopleCoverage'))).map((row) => row.state), ['not_available', 'not_available']);

  const collisionLoad = await syntheticLoad(db);
  const collisionInput = {
    ...unavailableInput, rows: [{ ...rows[0], company_code: '12', creator_id: '12' }], companies: new Set(['12']),
  };
  // A user called like the company is a real user: built and counted, with no field that could carry the ID.
  const built = await buildPeople(db, collisionLoad, collisionInput);
  assert.deepEqual(built.coverage.map((row) => [row.company_code, row.documents]), [['12', 1]]);
  const kept = await db.run(SELECT.from('jod.core.PeopleCoverage').where({ load_id: collisionLoad }));
  assert.equal(kept.length, 1);
  assert.equal('creator_id' in kept[0], false);

  const preciseDb = await database();
  const preciseLoad = await syntheticLoad(preciseDb);
  const preciseInput = { ...input, rows: [{ ...rows[0], amount: '1E-7' }], companies: new Set(['C1']) };
  const preciseExpected = {
    groups: [{ company_code: 'C1', document_kind: 'PR', currency_code: 'EUR', classification: 'TECHNICAL',
      amount_text: decimalExpected.single_negative_exponent, documents: 1, basis: 'exact', label: '', ruleset: 'creator-classification-v1' }],
    coverage: [{ company_code: 'C1', date_from: input.start, date_to: input.end, state: 'available',
      documents: 1, unclassified_documents: 0, reason: '', ruleset: 'creator-classification-v1' }],
  };
  await buildPeople(preciseDb, preciseLoad, preciseInput);
  const exact = await stagePeople(preciseDb, preciseLoad, preciseExpected);
  assert.equal(exact.status, 'checked');
  await publishPeople(preciseDb, exact.version);
  const stored = await preciseDb.run(SELECT.from('jod.mart.PeopleGroups').where({ version: exact.version }));
  assert.equal(stored[0].amount_text, '1E-7');
});
