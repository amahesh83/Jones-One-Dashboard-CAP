import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import cds from '@sap/cds';
import {
  availablePeopleSourceFields, buildPeopleFromLoad, buildPoCreatorRows, buildPrCreatorRows,
} from '../srv/core-people.ts';
import { publishPeople, stagePeopleFromSource } from '../srv/people-publish.ts';
import { setSetting } from '../srv/admin-settings.ts';
import { configuredControls } from '../load/controls.ts';
import { JOBS } from '../load/run-now.ts';
import {
  PEOPLE_REQUIRED_SOURCE_FIELDS, PEOPLE_RULESET, missingSourceFields,
} from '../srv/measures/people.ts';

const model = await cds.load('db');
const { SELECT, INSERT } = cds.ql;

async function database() {
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  return db;
}

async function sourceLoad(db, source = 'qas-extract') {
  const load_id = randomUUID();
  await db.run(INSERT.into('jod.raw.Loads').entries({
    load_id, source, client: '300', loaded_at: new Date().toISOString(),
  }));
  // The load's currency table, complete: a currency not in it (EUR) has two places.
  const tcurx = [{ CURRKEY: 'BHD', CURRDEC: 3 }, { CURRKEY: 'JPY', CURRDEC: 0 }];
  await db.run(INSERT.into('jod.raw.TCURX').entries(tcurx.map((row) => ({ load_id, source, ...row }))));
  const now = new Date().toISOString();
  await db.run(INSERT.into('jod.load.LoadLog').entries({
    load_id, table_name: 'TCURX', started_at: now, finished_at: now, seconds: 0, slices: 1, retries: 0,
    source_rows: tcurx.length, loaded_rows: tcurx.length, trimmed_rows: 0, status: 'ok', note: 'test', complete: true,
  }));
  return load_id;
}

async function header(db, load_id, values = {}) {
  await db.run(INSERT.into('jod.raw.EKKO').entries({
    load_id, source: 'qas-extract', MANDT: '300', EBELN: '4500000001', BUKRS: 'C1', BSTYP: 'F',
    BSART: 'NB', WAERS: 'EUR', BEDAT: '20250115', ...values,
  }));
}

async function item(db, load_id, values = {}) {
  await db.run(INSERT.into('jod.raw.EKPO').entries({
    load_id, source: 'qas-extract', MANDT: '300', EBELN: '4500000001', EBELP: '00010', NETWR: '10.00',
    NETPR: '10.00', PEINH: 1, LOEKZ: '', ...values,
  }));
}

const scope = (companies = ['C1', 'C2']) => ({
  companies: new Set(companies), start: '2025-01-01', end: '2025-01-31',
});

test('missing creator fields publish not_available coverage with distinct PO headers and no groups', async () => {
  const db = await database();
  const load_id = await sourceLoad(db);
  // C1: two standard POs in range, plus one purchase order type L and one outside the date range.
  await header(db, load_id, { EBELN: '4500000001', BEDAT: '20250110' });
  await header(db, load_id, { EBELN: '4500000002', BEDAT: '20250131' });
  await header(db, load_id, { EBELN: '4500000003', BSTYP: 'L', BEDAT: '20250120' });
  await header(db, load_id, { EBELN: '4500000004', BEDAT: '20250201' });
  // C2: one standard PO in range and one before the range.
  await header(db, load_id, { EBELN: '4500000010', BUKRS: 'C2', BEDAT: '20250101' });
  await header(db, load_id, { EBELN: '4500000011', BUKRS: 'C2', BEDAT: '20241231' });
  await item(db, load_id, { EBELN: '4500000001' });

  const built = await buildPeopleFromLoad(db, load_id, scope());
  assert.deepEqual(built.groups, []);
  assert.deepEqual(built.coverage.map((row) => [row.company_code, row.state, row.documents, row.unclassified_documents, row.ruleset]), [
    ['C1', 'not_available', 2, null, PEOPLE_RULESET],
    ['C2', 'not_available', 1, null, PEOPLE_RULESET],
  ]);
  for (const row of built.coverage) {
    assert.deepEqual([row.date_from, row.date_to], ['2025-01-01', '2025-01-31']);
    for (const field of ['EKKO-ERNAM', 'EKKO-EKGRP', 'owner D7 approval']) {
      assert.ok(row.reason.includes(field), `reason names ${field}`);
    }
    assert.ok(row.reason.length <= 120, 'reason fits the CORE column');
  }
  const storedGroups = await db.run(SELECT.from('jod.core.PeopleGroups').where({ load_id }));
  const storedCoverage = await db.run(SELECT.from('jod.core.PeopleCoverage').where({ load_id }));
  assert.equal(storedGroups.length, 0);
  assert.equal(storedCoverage.length, 2);
  assert.equal((await db.run(SELECT.from('jod.raw.EKKO').where({ load_id }))).length, 6, 'RAW source rows are kept');
  await assert.rejects(buildPeopleFromLoad(db, load_id, scope()), /already been built/);
});

test('build refuses an empty company scope or unordered/invalid dates before writing CORE', async () => {
  const db = await database();
  const load_id = await sourceLoad(db);
  await assert.rejects(buildPeopleFromLoad(db, load_id, { ...scope(), companies: new Set() }), /Explicit company scope/);
  await assert.rejects(buildPeopleFromLoad(db, load_id, { ...scope(), start: '2025-02-30' }), /Explicit company scope/);
  await assert.rejects(buildPeopleFromLoad(db, load_id, { ...scope(), start: '2025-02-01', end: '2025-01-01' }), /Explicit company scope/);
  assert.equal((await db.run(SELECT.from('jod.core.PeopleCoverage').where({ load_id }))).length, 0);
});

test('PO headers outside the inclusive document-date range and blank dates are excluded', async () => {
  const db = await database();
  const load_id = await sourceLoad(db);
  await header(db, load_id, { EBELN: '4500000001', BEDAT: '20241231' });
  await header(db, load_id, { EBELN: '4500000002', BEDAT: '20250101' });
  await header(db, load_id, { EBELN: '4500000003', BEDAT: '20250131' });
  await header(db, load_id, { EBELN: '4500000004', BEDAT: '20250201' });
  await header(db, load_id, { EBELN: '4500000005', BEDAT: '00000000' });
  await header(db, load_id, { EBELN: '4500000006', BEDAT: '' });
  const built = await buildPeopleFromLoad(db, load_id, scope(['C1']));
  assert.deepEqual(built.coverage.map((row) => [row.company_code, row.documents, row.state]), [
    ['C1', 2, 'not_available'],
  ]);
});

test('multiple EKPO lines under one PO header count as one document, and deleted lines never change it', async () => {
  const db = await database();
  const load_id = await sourceLoad(db);
  // Rule: the People document count is header-grain from EKKO (scope: BUKRS, BSTYP=F, BEDAT range).
  // EKPO line multiplicity and LOEKZ='L'/'X' never change it; the lines are read only for amounts.
  await header(db, load_id, { EBELN: '4500000001' });
  await item(db, load_id, { EBELN: '4500000001', EBELP: '00010', LOEKZ: '' });
  await item(db, load_id, { EBELN: '4500000001', EBELP: '00020', LOEKZ: 'L' });
  await item(db, load_id, { EBELN: '4500000001', EBELP: '00030', LOEKZ: 'X' });
  await header(db, load_id, { EBELN: '4500000002' });
  await item(db, load_id, { EBELN: '4500000002', EBELP: '00010', LOEKZ: 'L' });
  await header(db, load_id, { EBELN: '4500000003' });
  await header(db, load_id, { EBELN: '4500000004' });
  await item(db, load_id, { EBELN: '4500000004', EBELP: '00010', LOEKZ: 'X' });

  const built = await buildPeopleFromLoad(db, load_id, scope(['C1']));
  assert.deepEqual(built.groups, []);
  assert.equal(built.coverage[0].documents, 4, 'four headers, not the five EKPO rows');
});

test('two companies stay separate and a single-company scope excludes the other company', async () => {
  const db = await database();
  const load_id = await sourceLoad(db);
  await header(db, load_id, { EBELN: '4500000001', BUKRS: 'C1' });
  await header(db, load_id, { EBELN: '4500000002', BUKRS: 'C1' });
  await header(db, load_id, { EBELN: '4500000010', BUKRS: 'C2' });
  await header(db, load_id, { EBELN: '4500000020', BUKRS: 'C3' });

  const both = await buildPeopleFromLoad(db, load_id, scope(['C2', 'C1']));
  assert.deepEqual(both.coverage.map((row) => [row.company_code, row.documents]), [['C1', 2], ['C2', 1]]);

  const secondLoad = await sourceLoad(db);
  await header(db, secondLoad, { EBELN: '4500000001', BUKRS: 'C1' });
  await header(db, secondLoad, { EBELN: '4500000002', BUKRS: 'C2' });
  const onlyC1 = await buildPeopleFromLoad(db, secondLoad, scope(['C1']));
  assert.deepEqual(onlyC1.coverage.map((row) => [row.company_code, row.documents]), [['C1', 1]]);
});

test('no creator-like value from RAW or document keys appears in any CORE People row', async () => {
  const db = await database();
  const load_id = await sourceLoad(db);
  await header(db, load_id, {
    EBELN: 'BATCH01', LIFNR: 'U0001', BSART: 'U0009', BEDAT: '20250115',
  });
  await header(db, load_id, { EBELN: '4500000002', LIFNR: 'BATCH02', BSART: 'TECH01' });
  await item(db, load_id, { EBELN: 'BATCH01', NETWR: '12.34' });

  await buildPeopleFromLoad(db, load_id, scope(['C1']));
  const groups = await db.run(SELECT.from('jod.core.PeopleGroups').where({ load_id }));
  const coverage = await db.run(SELECT.from('jod.core.PeopleCoverage').where({ load_id }));
  assert.equal(groups.length, 0);
  assert.equal(coverage.length, 1);
  const text = JSON.stringify([...groups, ...coverage]);
  for (const token of ['BATCH01', 'BATCH02', 'U0001', 'U0009', 'TECH01', '4500000002', '12.34']) {
    assert.equal(text.includes(token), false, `CORE People rows must not contain ${token}`);
  }
  assert.deepEqual(Object.keys(coverage[0]).sort(), [
    'company_code', 'date_from', 'date_to', 'documents', 'load_id', 'reason',
    'ruleset', 'state', 'unclassified_documents', 'unvalued_documents',
  ].sort());
});

test('source-aware staging matches the PO header control and records mismatches as failed without moving Active', async () => {
  const db = await database();
  const goodLoad = await sourceLoad(db);
  await header(db, goodLoad, { EBELN: '4500000001' });
  await header(db, goodLoad, { EBELN: '4500000002' });
  await header(db, goodLoad, { EBELN: '4500000003', BUKRS: 'C2' });
  await buildPeopleFromLoad(db, goodLoad, scope());

  const good = await stagePeopleFromSource(db, goodLoad, [
    { company_code: 'C1', po_headers: 2, po_lines: 5 },
    { company_code: 'C2', po_headers: 1, po_lines: 1 },
  ]);
  assert.deepEqual(good, { version: 1, status: 'checked', problem: '' });
  const markers = await db.run(SELECT.from('jod.mart.ControlTotals').where({ measure: 'people', version: good.version }));
  assert.deepEqual(markers.map((row) => [row.company_code, row.period, row.basis, row.currency, row.lines, row.total]), [
    ['C1', 'ALL', 'COVERAGE', 'XXX', 2, '0.000000'],
    ['C2', 'ALL', 'COVERAGE', 'XXX', 1, '0.000000'],
  ]);
  await publishPeople(db, good.version);
  const activeBefore = await db.run(SELECT.from('jod.mart.Active').where({ measure: 'people' }));
  assert.deepEqual(activeBefore.map((row) => row.version), [1]);

  const badLoad = await sourceLoad(db);
  await header(db, badLoad, { EBELN: '4500000011', BUKRS: 'C1' });
  await buildPeopleFromLoad(db, badLoad, scope(['C1']));
  const bad = await stagePeopleFromSource(db, badLoad, [{ company_code: 'C1', po_headers: 9, po_lines: 9 }]);
  assert.equal(bad.status, 'failed');
  assert.match(bad.problem, /Control totals differ/);
  await assert.rejects(publishPeople(db, bad.version), /Only a checked version/);
  const activeAfter = await db.run(SELECT.from('jod.mart.Active').where({ measure: 'people' }));
  assert.deepEqual(activeAfter.map((row) => [row.version, row.previous]), [[1, null]]);
});

test('source-aware staging refuses a company that has no CORE coverage row', async () => {
  const db = await database();
  const load_id = await sourceLoad(db);
  await header(db, load_id, { EBELN: '4500000001', BUKRS: 'C1' });
  await buildPeopleFromLoad(db, load_id, scope(['C1']));
  await assert.rejects(stagePeopleFromSource(db, load_id, [
    { company_code: 'C1', po_headers: 1, po_lines: 1 },
    { company_code: 'C9', po_headers: 1, po_lines: 1 },
  ]), /coverage is missing/);
  assert.equal((await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'people' }))).length, 0);
});

test('the RAW model exposes the EKKO creator fields and missingSourceFields reports the remaining gaps', async () => {
  const db = await database();
  assert.deepEqual([...availablePeopleSourceFields(db.model)].filter((field) => !field.startsWith('EBAN-')),
    ['EKKO-ERNAM', 'EKKO-EKGRP', 'EBAN', 'T024']);
  assert.deepEqual([...availablePeopleSourceFields(db.model)].filter((field) => field.startsWith('EBAN-')), ['EBAN-ERDAT']);
  assert.deepEqual(missingSourceFields(new Set()), [...PEOPLE_REQUIRED_SOURCE_FIELDS]);
  assert.deepEqual(missingSourceFields(PEOPLE_REQUIRED_SOURCE_FIELDS), []);
  // EKKO has no ERDAT column: BEDAT is its document date and the supported PO activity basis.
  assert.equal(PEOPLE_REQUIRED_SOURCE_FIELDS.includes('EKKO-ERDAT'), false);
  assert.ok(Object.prototype.hasOwnProperty.call(db.model.definitions['jod.raw.EKKO'].elements, 'BEDAT'));
  assert.ok(Object.prototype.hasOwnProperty.call(db.model.definitions['jod.raw.EKKO'].elements, 'EKGRP'));
  assert.ok(Object.prototype.hasOwnProperty.call(db.model.definitions['jod.raw.EKKO'].elements, 'ERNAM'));
  assert.deepEqual(missingSourceFields(new Set(['EKKO-ERDAT', 'EBAN'])), ['EKKO-ERNAM', 'EKKO-EKGRP', 'T024']);
  assert.deepEqual(missingSourceFields(new Set(['EKKO-ERDAT', 'EKKO-ERNAM', 'EKKO-EKGRP'])), ['EBAN', 'T024']);
});

test('EKKO creator fields classify headers, and creator IDs are stored only after admin opt-in', async () => {
  const db = await database();
  const identities = { technicalUsers: new Set(['BATCH02']), requesterAliases: new Map() };
  const creatorList = { technical: new Set(['TECH01']), business: new Set() };
  const withIdentities = { ...scope(['C1']), identities, creatorList };

  const offLoad = await sourceLoad(db);
  await header(db, offLoad, { EBELN: '4500000001', ERNAM: 'TECH01', EKGRP: '001' });
  await item(db, offLoad, { EBELN: '4500000001' });
  const off = await buildPeopleFromLoad(db, offLoad, withIdentities);
  assert.equal(off.coverage[0].state, 'available');
  assert.deepEqual(off.groups.map((group) => [group.classification, group.documents]), [['TECHNICAL', 1]]);
  assert.equal((await db.run(SELECT.from('jod.core.PeopleCreatorGroups').where({ load_id: offLoad }))).length, 0,
    'creator IDs are not stored while the setting is off');

  await setSetting(db, 'root', 'people.show_creator', 'true');
  const onLoad = await sourceLoad(db);
  await header(db, onLoad, { EBELN: '4500000001', ERNAM: 'TECH01', EKGRP: '001' });
  await item(db, onLoad, { EBELN: '4500000001' });
  await buildPeopleFromLoad(db, onLoad, withIdentities);
  const details = await db.run(SELECT.from('jod.core.PeopleCreatorGroups').where({ load_id: onLoad }));
  assert.deepEqual(details.map((row) => [row.creator_id, row.classification, row.documents]), [['TECH01', 'TECHNICAL', 1]]);
});

test('a PO header with a blank EBELN is refused before CORE counts collapse onto an empty key', async () => {
  const db = await database();
  const load_id = await sourceLoad(db);
  await header(db, load_id, { EBELN: '' });
  await assert.rejects(buildPeopleFromLoad(db, load_id, scope(['C1'])), /blank document key/);
  assert.equal((await db.run(SELECT.from('jod.core.PeopleCoverage').where({ load_id }))).length, 0);
});

test('creator-ready helpers use PO header grain, skip deleted lines, split currencies and refuse incomplete requisitions', () => {
  const poRows = buildPoCreatorRows([
    { EBELN: 'PO-1', BUKRS: 'C1', BEDAT: '20250115', WAERS: 'EUR', ERNAM: 'TECH01' },
    { EBELN: 'PO-2', BUKRS: 'C1', BEDAT: '20250120', WAERS: 'EUR', ERNAM: 'TECH01' },
  ], new Map([
    ['PO-1', [
      { EBELN: 'PO-1', EBELP: '00010', NETWR: '10.00', LOEKZ: '' },
      { EBELN: 'PO-1', EBELP: '00020', NETWR: '5.50', LOEKZ: '' },
      { EBELN: 'PO-1', EBELP: '00030', NETWR: '99.00', LOEKZ: 'L' },
    ]],
    ['PO-2', [
      { EBELN: 'PO-2', EBELP: '00010', NETWR: '7.00', LOEKZ: '', WAERS: 'EUR' },
      { EBELN: 'PO-2', EBELP: '00020', NETWR: '3.00', LOEKZ: '', WAERS: 'USD' },
      { EBELN: 'PO-2', EBELP: '00030', NETWR: '50.00', LOEKZ: 'X', WAERS: 'EUR' },
    ]],
  ]));
  assert.deepEqual(poRows, [
    { company_code: 'C1', document_kind: 'PO', document_key: 'PO-1', created_on: '2025-01-15',
      currency_code: 'EUR', amount: '15.50', creator_id: 'TECH01' },
    { company_code: 'C1', document_kind: 'PO', document_key: 'PO-2', created_on: '2025-01-20',
      currency_code: 'EUR', amount: '7.00', creator_id: 'TECH01' },
    { company_code: 'C1', document_kind: 'PO', document_key: 'PO-2#USD', created_on: '2025-01-20',
      currency_code: 'USD', amount: '3.00', creator_id: 'TECH01' },
  ], 'two lines under PO-1 are one header row, deleted lines are excluded, and PO-2 keeps EUR and USD separate');

  const prRows = buildPrCreatorRows([
    { BUKRS: 'C1', BANFN: 'PR-9', ERDAT: '20250115', ERNAM: 'TECH01', WAERS: 'EUR', PREIS: '4.20' },
  ], new Set(['C1']), '2025-01-01', '2025-01-31');
  assert.deepEqual(prRows, [
    { company_code: 'C1', document_kind: 'PR', document_key: 'PR-9', created_on: '2025-01-15',
      currency_code: 'EUR', amount: '4.20', creator_id: 'TECH01' },
  ]);

  assert.throws(() => buildPrCreatorRows([
    { BUKRS: 'C1', BANFN: 'PR-1', ERDAT: '20250115', ERNAM: '', WAERS: 'EUR', PREIS: '10.00' },
    { BUKRS: 'C1', BANFN: 'PR-2', ERDAT: '20250116', ERNAM: 'TECH02', WAERS: '', PREIS: '5.00' },
    { BUKRS: 'C1', BANFN: 'PR-3', ERDAT: '00000000', ERNAM: 'TECH03', WAERS: 'EUR', PREIS: '1.00' },
  ], new Set(['C1']), '2025-01-01', '2025-01-31'), (error) => {
    assert.match(error.message, /Requisition items with blank creator, currency or creation date: 3/);
    for (const token of ['PR-1', 'PR-2', 'PR-3', 'TECH02', 'TECH03']) {
      assert.equal(error.message.includes(token), false, `error must not echo ${token}`);
    }
    return true;
  });
});

const rows = (db, entity, load_id) => db.run(SELECT.from(`jod.core.${entity}`).where({ load_id }));
const byCreator = (list) => list.map((row) => [row.creator_id, row.classification, row.currency_code, row.documents, row.amount_text])
  .sort(([left], [right]) => (left < right ? -1 : 1));

test('with creator display on and no creator list, every creator is listed as unclassified with an order count', async () => {
  const db = await database();
  const threeOrders = async () => {
    const load_id = await sourceLoad(db);
    await header(db, load_id, { EBELN: '4500000001', ERNAM: 'USER_A', EKGRP: '001' });
    await header(db, load_id, { EBELN: '4500000002', ERNAM: 'USER_A', EKGRP: '001' });
    await header(db, load_id, { EBELN: '4500000003', ERNAM: 'BATCH9', EKGRP: '001' }); // no line at all
    await item(db, load_id, { EBELN: '4500000001' });
    await item(db, load_id, { EBELN: '4500000002', NETWR: '5.50' });
    return load_id;
  };

  const off = await threeOrders();
  const hidden = await buildPeopleFromLoad(db, off, scope(['C1']));
  assert.deepEqual(hidden.coverage.map((row) => [row.state, row.documents]), [['not_available', 3]]);
  assert.deepEqual(hidden.groups, []);
  assert.equal((await rows(db, 'PeopleCreatorGroups', off)).length, 0);

  await setSetting(db, 'root', 'people.show_creator', 'true');
  const on = await threeOrders();
  const listed = await buildPeopleFromLoad(db, on, scope(['C1']));
  assert.deepEqual(listed.coverage.map((row) => [row.state, row.documents, row.unclassified_documents]), [['available', 3, 3]]);
  assert.match(listed.coverage[0].reason, /^no technical-creator list/);
  assert.ok(listed.coverage[0].reason.length <= 120, 'the reason fits its column');
  assert.deepEqual(listed.groups.map((group) => [group.classification, group.documents, group.amount_text]),
    [['UNCLASSIFIED', 3, '15.50']]);
  assert.deepEqual(byCreator(await rows(db, 'PeopleCreatorGroups', on)), [
    ['BATCH9', 'UNCLASSIFIED', 'EUR', 1, '0.00'],
    ['USER_A', 'UNCLASSIFIED', 'EUR', 2, '15.50'],
  ]);
  const staged = await stagePeopleFromSource(db, on, [{ company_code: 'C1', po_headers: 3, po_lines: 2 }]);
  assert.equal(staged.status, 'checked');

  // Without a technical-creator list nobody is called business either, whatever else names a person.
  const aliases = await threeOrders();
  const still = await buildPeopleFromLoad(db, aliases, {
    ...scope(['C1']), identities: { technicalUsers: new Set(), requesterAliases: new Map([['REQ1', 'USER_A']]) },
  });
  assert.deepEqual(still.groups.map((group) => [group.classification, group.documents]), [['UNCLASSIFIED', 3]]);
});

test('People amounts are compared with the source order lines per company and currency', async () => {
  const db = await database();
  await setSetting(db, 'root', 'people.show_creator', 'true');
  const built = async () => {
    const load_id = await sourceLoad(db);
    const orders = [['4500000001', 'EUR', '10.00', 'PO'], ['4500000002', 'EUR', '5.50', 'ASS'], ['4500000003', 'JPY', '100.00', 'C1']];
    for (const [EBELN, WAERS, NETWR, ERNAM] of orders) {
      await header(db, load_id, { EBELN, WAERS, ERNAM, EKGRP: '001' });
      await item(db, load_id, { EBELN, NETWR });
    }
    // User IDs that read like codes do not stop the build.
    await buildPeopleFromLoad(db, load_id, scope(['C1']));
    return load_id;
  };
  // The source's stored values, two decimals also for JPY, one row per company and currency.
  const source = (jpy = '100.00') => [
    { company_code: 'C1', po_headers: 2, currency: 'EUR', amount: '15.50' },
    { company_code: 'C1', po_headers: 1, currency: 'JPY', amount: jpy },
  ];

  const good = await stagePeopleFromSource(db, await built(), source());
  assert.equal(good.status, 'checked', good.problem);
  const differs = await stagePeopleFromSource(db, await built(), source('101.00'));
  assert.equal(differs.status, 'failed');
  assert.match(differs.problem, /Control totals differ/);
  await assert.rejects(stagePeopleFromSource(db, await built(), [{ company_code: 'C1', po_headers: 3, currency: 'EUR' }]),
    /currency and a total/);
});

test('an order with no currency is left out, listed, and its number matched against the control', async () => {
  const db = await database();
  const built = async () => {
    const load_id = await sourceLoad(db);
    await header(db, load_id, { EBELN: '4500000001', ERNAM: 'USER_A', EKGRP: '001' });
    await item(db, load_id, { EBELN: '4500000001' });
    await header(db, load_id, { EBELN: '4500000002', ERNAM: 'USER_B', EKGRP: '001', WAERS: '', BSART: 'ZB' });
    await item(db, load_id, { EBELN: '4500000002', NETWR: '99.00' });
    return load_id;
  };
  const source = (left = 1) => [
    { company_code: 'C1', po_headers: 1, currency: 'EUR', amount: '10.00' },
    { company_code: 'C1', po_headers: left, currency: '', amount: '99.00' },
  ];
  // With creator display off only the counts are published; the order is left out there too.
  const hidden = await buildPeopleFromLoad(db, await built(), scope(['C1']));
  assert.deepEqual(hidden.coverage.map((row) => [row.documents, row.unvalued_documents]), [[1, 1]]);

  await setSetting(db, 'root', 'people.show_creator', 'true');
  const load_id = await built();
  const listed = await buildPeopleFromLoad(db, load_id, scope(['C1']));
  assert.deepEqual(listed.coverage.map((row) => [row.documents, row.unvalued_documents]), [[1, 1]]);
  assert.deepEqual(listed.groups.map((row) => [row.currency_code, row.documents, row.amount_text]), [['EUR', 1, '10.00']]);
  assert.deepEqual(byCreator(await rows(db, 'PeopleCreatorGroups', load_id)).map((row) => row[0]), ['USER_A']);
  assert.deepEqual(listed.excluded.map((record) => [record.company_code, record.document, record.field_name]),
    [['C1', '4500000002', 'WAERS']]);
  const notes = await db.run(SELECT.from('jod.core.DataNotes').where({ load_id, measure: 'people' }));
  assert.deepEqual(notes.map((row) => [row.company_code, row.reason, row.outcome, row.items]), [['C1', 'blank_po_currency', 'LIST', 1]]);
  const good = await stagePeopleFromSource(db, load_id, source());
  assert.equal(good.status, 'checked', good.problem);

  const other = await built();
  await buildPeopleFromLoad(db, other, scope(['C1']));
  const differs = await stagePeopleFromSource(db, other, source(2));
  assert.equal(differs.status, 'failed', 'the number left out has to match exactly');
});

test('the People run lists the orders it leaves out in the exception report', async () => {
  const db = await database();
  const load_id = await sourceLoad(db);
  await header(db, load_id, { EBELN: '4500000001' });
  await header(db, load_id, { EBELN: '4500000002', WAERS: '' });
  const run_id = randomUUID();
  const control = { read: async () => [
    { company_code: 'C1', po_headers: 1, currency: 'EUR', total: '0' },
    { company_code: 'C1', po_headers: 1, currency: '', total: '0' },
  ] };
  const staged = await JOBS.find((job) => job.measure === 'people').run(db, load_id, control, { db, load_id, year: '2025', client: '300', run_id });
  assert.equal(staged.status, 'checked', staged.problem);
  const problems = await db.run(SELECT.from('jod.load.RunProblems').where({ run_id }));
  assert.deepEqual(problems.map((row) => [row.measure, row.code, row.outcome, row.company_code, row.document]),
    [['people', 'blank_po_currency', 'LIST', 'C1', '4500000002']]);
});

test('the People control has to name a currency and a total column', async () => {
  const control = configuredControls({ people_orders: { relation: 'CTL_PEOPLE', columns: { company_code: 'BUKRS', po_headers: 'H' } } });
  await assert.rejects(control.read('people_orders', { db: await database(), load_id: 'x', year: '2025', client: '300' }),
    /Control columns missing: currency, total/);
});

test('People amounts are shifted by the currency places, and a currency table that cannot tell stops the build', async () => {
  const db = await database();
  await setSetting(db, 'root', 'people.show_creator', 'true');
  const order = async (load_id, EBELN, WAERS) => {
    await header(db, load_id, { EBELN, WAERS, ERNAM: `U_${WAERS}`, EKGRP: '001' });
    await item(db, load_id, { EBELN, NETWR: '10.00' });
  };
  const load_id = await sourceLoad(db);
  await order(load_id, '4500000001', 'BHD');
  await order(load_id, '4500000002', 'EUR');
  await order(load_id, '4500000003', 'JPY');
  await buildPeopleFromLoad(db, load_id, scope(['C1']));
  assert.deepEqual(byCreator(await rows(db, 'PeopleCreatorGroups', load_id)).map((row) => [row[2], row[4]]),
    [['BHD', '1.000'], ['EUR', '10.00'], ['JPY', '1000']]);

  const cut = await sourceLoad(db);
  await order(cut, '4500000001', 'EUR');
  await db.run(cds.ql.DELETE.from('jod.load.LoadLog').where({ load_id: cut, table_name: 'TCURX' }));
  await assert.rejects(buildPeopleFromLoad(db, cut, scope(['C1'])));
  assert.equal((await rows(db, 'PeopleCoverage', cut)).length, 0);
});

test('the People run reads a display name only for each creator it lists, and only while creator display is on', async () => {
  const db = await database();
  const job = JOBS.find((each) => each.measure === 'people');
  const run = async () => {
    const load_id = await sourceLoad(db);
    await header(db, load_id, { EBELN: '4500000001', ERNAM: 'USER_A' });
    await header(db, load_id, { EBELN: '4500000002', ERNAM: 'USER_B' });
    const control = { read: async () => [{ company_code: 'C1', po_headers: 2, currency: 'EUR', total: '0' }] };
    const staged = await job.run(db, load_id, control, { db, load_id, year: '2025', client: '300' });
    assert.equal(staged.status, 'checked', staged.problem);
    return (await rows(db, 'PeopleCreatorNames', load_id)).map((row) => [row.creator_id, row.creator_name]).sort();
  };
  const messages = [];
  const log = cds.log('people-names');
  const { info, warn } = log;
  log.info = (message) => messages.push(message);
  log.warn = (message) => messages.push(message);
  try {
    // Switched off: nothing is asked of the source, so a source that is not there is never noticed.
    assert.deepEqual(await run(), []);
    assert.deepEqual(messages, []);

    // Switched on, and the names cannot be read: People still stands, and the reason is logged without any ID.
    await setSetting(db, 'root', 'people.show_creator', 'true');
    assert.deepEqual(await run(), []);
    assert.equal(messages.length, 1);
    assert.match(messages[0], /^creator names not read \(asked 2\): /);
    assert.ok(!/USER_A|USER_B/.test(messages[0]));

    await db.run('CREATE TABLE SRC_V_USR_NAME (MANDT, BNAME, NAME_TEXT)');
    for (const row of [
      "'300','USER_A','Test Person A'", "'300','USER_A','Test Person A, second entry'", "'300','USER_B','  '",
      "'300','NOT_LISTED','Test Person C'", "'100','USER_B','Test Person Other Client'",
    ]) await db.run(`INSERT INTO SRC_V_USR_NAME VALUES (${row})`);
    messages.length = 0;
    assert.deepEqual(await run(), [['USER_A', 'Test Person A']]);
    assert.deepEqual(messages, ['creator names: asked 2, found 1'], 'the log carries counts only');
  } finally {
    Object.assign(log, { info, warn });
  }
});
