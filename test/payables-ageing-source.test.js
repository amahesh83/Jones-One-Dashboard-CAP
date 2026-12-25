import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import cds from '@sap/cds';
import { buildPayablesAgeingFromLoad } from '../srv/core-payables-ageing.ts';
import { publishPayablesAgeing, stagePayablesAgeingFromSource } from '../srv/payables-ageing-publish.ts';
import { JOBS } from '../load/run-now.ts';
import { RunProblem } from '../srv/run-problems.ts';

const model = await cds.load('db');
const { SELECT, INSERT, DELETE } = cds.ql;
const YEAR = '2025';
const CLIENT = '300';
const SOURCE = 'qas-extract';
const AS_OF = '2025-06-30';

async function database() {
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  return db;
}

function itemRow(load_id, overrides = {}) {
  return {
    load_id, source: SOURCE, MANDT: CLIENT, BUKRS: 'S001', BELNR: '1900000001', GJAHR: YEAR, BUZEI: '001',
    LIFNR: 'V0001', UMSKZ: '', AUGDT: '', AUGBL: '', BSCHL: '31', SHKZG: 'H', WAERS: 'EUR',
    WRBTR: '100.00', WMWST: '0.00', DMBTR: '100.00', MWSTS: '0.00', EBELN: '', EBELP: '', MWSKZ: '',
    REBZG: '', WSKTO: '0.00', ...overrides,
  };
}

async function seedLoad(db, { headers = [], open = [], cleared = [], companies, currencies } = {}) {
  const load_id = randomUUID();
  const now = new Date().toISOString();
  const t001 = companies ?? [{ BUKRS: 'S001', WAERS: 'EUR' }];
  const tcurx = currencies ?? [{ CURRKEY: 'JPY', CURRDEC: 0 }];
  await db.run(INSERT.into('jod.raw.Loads').entries({ load_id, source: SOURCE, client: CLIENT, loaded_at: now }));
  await db.run(INSERT.into('jod.load.LoadHeader').entries({
    load_id, year: YEAR, client: CLIENT, source: SOURCE, plan: 'test', started_at: now, state: 'complete',
  }));
  await db.run(INSERT.into('jod.load.LoadLog').entries({
    load_id, table_name: 'TCURX', started_at: now, finished_at: now, seconds: 0, slices: 1, retries: 0,
    source_rows: tcurx.length, loaded_rows: tcurx.length, trimmed_rows: 0, status: 'ok', note: 'test', complete: true,
  }));
  if (t001.length) {
    await db.run(INSERT.into('jod.raw.T001').entries(t001.map((row) => ({
      load_id, source: SOURCE, MANDT: CLIENT, BUTXT: '', PERIV: '', ...row,
    }))));
  }
  if (tcurx.length) {
    await db.run(INSERT.into('jod.raw.TCURX').entries(tcurx.map((row) => ({ load_id, source: SOURCE, ...row }))));
  }
  if (headers.length) {
    await db.run(INSERT.into('jod.raw.BKPF').entries(headers.map((row) => ({
      load_id, source: SOURCE, MANDT: CLIENT, BUKRS: 'S001', BELNR: '1900000001', GJAHR: YEAR,
      BLART: 'KR', BUDAT: '20250115', WAERS: 'EUR', AWTYP: '', AWKEY: '', STBLG: '', ...row,
    }))));
  }
  if (open.length) await db.run(INSERT.into('jod.raw.BSIK').entries(open.map((row) => itemRow(load_id, row))));
  if (cleared.length) await db.run(INSERT.into('jod.raw.BSAK').entries(cleared.map((row) => itemRow(load_id, row))));
  return load_id;
}

const options = (overrides = {}) => ({
  settings: { age_basis: 'posting_date' }, as_of: AS_OF, ...overrides,
});

const build = (db, load_id, overrides = {}) => buildPayablesAgeingFromLoad(db, load_id, options(overrides));

const groupsOf = (publication, basis = 'DOCUMENT') => publication.groups
  .filter((group) => group.basis === basis)
  .map((group) => [group.company_code, group.currency, group.bucket, group.total_text, group.line_count]);

const coverageOf = (publication) => publication.coverage.map((row) => [
  row.basis, row.company_code, row.currency, row.source_rows, row.open_rows, row.cleared_rows,
  row.eligible_rows, row.zero_open_rows,
]);

async function problemOf(promise) {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof RunProblem, `expected a RunProblem, got ${error?.name}: ${error?.message}`);
    return error;
  }
  return assert.fail('expected a RunProblem');
}

const dayAtAge = (days) => new Date(Date.parse(`${AS_OF}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
const sapDay = (iso) => iso.replaceAll('-', '');

test('an invoice posted before the key date and unpaid is included; one posted after is excluded and counted', async () => {
  const db = await database();
  const load_id = await seedLoad(db, {
    headers: [
      { BELNR: 'INV1', BUDAT: '20250601' },
      { BELNR: 'FUT1', BUDAT: '20250705' },
    ],
    open: [
      { BELNR: 'INV1', WRBTR: '100.00', DMBTR: '100.00' },
      { BELNR: 'FUT1', WRBTR: '50.00', DMBTR: '50.00' },
    ],
  });
  const publication = await build(db, load_id);
  assert.deepEqual(groupsOf(publication), [['S001', 'EUR', '0-30', '100.00', 1]]);
  assert.deepEqual(groupsOf(publication, 'LOCAL'), [['S001', 'EUR', '0-30', '100.00', 1]]);
  assert.deepEqual(coverageOf(publication).sort(), [
    ['DOCUMENT', 'S001', 'EUR', 1, 1, 0, 1, 0],
    ['LOCAL', 'S001', 'EUR', 1, 1, 0, 1, 0],
  ]);
  const notes = await db.run(SELECT.from('jod.core.DataNotes').where({ load_id, measure: 'payables-ageing', reason: 'posted_after_as_of' }));
  assert.deepEqual(notes.map((row) => [row.company_code, row.outcome, row.items]), [['S001', 'LIST', 1]]);
});

test('cleared before or on the key date is excluded; cleared after it is still open at the key date', async () => {
  const db = await database();
  const load_id = await seedLoad(db, {
    headers: [
      { BELNR: 'C1', BUDAT: '20250110' },
      { BELNR: 'C2', BUDAT: '20250115' },
      { BELNR: 'C3', BUDAT: '20250601' },
    ],
    open: [
      { BELNR: 'C2', AUGDT: '20250630', WRBTR: '20.00', DMBTR: '20.00' },
      { BELNR: 'C3', AUGDT: '20250701', WRBTR: '30.00', DMBTR: '30.00' },
    ],
    cleared: [
      { BELNR: 'C1', AUGDT: '20250301', WRBTR: '10.00', DMBTR: '10.00' },
    ],
  });
  const publication = await build(db, load_id);
  assert.deepEqual(groupsOf(publication), [['S001', 'EUR', '0-30', '30.00', 1]]);
  assert.deepEqual(coverageOf(publication).filter((row) => row[0] === 'DOCUMENT'),
    [['DOCUMENT', 'S001', 'EUR', 3, 1, 2, 1, 0]]);
});

const notesOf = async (db, load_id, reason) => (await db.run(SELECT.from('jod.core.DataNotes').where({ load_id, reason })))
  .map((row) => [row.company_code, row.table_name, row.field_name, row.outcome, row.items]);

test('a reversal that cleared both documents by the key date leaves neither open; a later one keeps the original', async () => {
  const db = await database();
  const load_id = await seedLoad(db, {
    headers: [
      { BELNR: 'ORIG1', BUDAT: '20250110' },
      { BELNR: 'REV1', BUDAT: '20250210', STBLG: 'ORIG1' },
      // Mutual links are one reversal, not a contradiction.
      { BELNR: 'ORIG2', BUDAT: '20250120', STBLG: 'REV2' },
      { BELNR: 'REV2', BUDAT: '20250810', STBLG: 'ORIG2' },
    ],
    cleared: [
      { BELNR: 'ORIG1', AUGDT: '20250210', WRBTR: '100.00', DMBTR: '100.00' },
      { BELNR: 'REV1', AUGDT: '20250210', SHKZG: 'S', WRBTR: '100.00', DMBTR: '100.00' },
      { BELNR: 'ORIG2', AUGDT: '20250810', WRBTR: '40.00', DMBTR: '40.00' },
      { BELNR: 'REV2', AUGDT: '20250810', SHKZG: 'S', WRBTR: '40.00', DMBTR: '40.00' },
    ],
  });
  const publication = await build(db, load_id);
  assert.deepEqual(groupsOf(publication), [['S001', 'EUR', '91+', '40.00', 1]]);
  assert.deepEqual(coverageOf(publication).filter((row) => row[0] === 'DOCUMENT'),
    [['DOCUMENT', 'S001', 'EUR', 3, 1, 2, 1, 0]]);
  assert.deepEqual(await notesOf(db, load_id, 'posted_after_as_of'), [['S001', 'BKPF', 'BUDAT', 'LIST', 1]]);
  // ORIG2 is open at the key date and its document carries a link, to a reversal that had not happened yet.
  assert.deepEqual(await notesOf(db, load_id, 'open_with_reversal_link'), [['S001', 'BKPF', 'STBLG', 'BUCKET', 1]]);
});

test('a reversed document that SAP still holds open stays open, as FBL1N shows it, and is recorded', async () => {
  const db = await database();
  const load_id = await seedLoad(db, {
    headers: [
      { BELNR: 'PAID', BUDAT: '20250110' },
      { BELNR: 'BACK', BUDAT: '20250210', STBLG: 'PAID' },
    ],
    // The invoice was paid before it was reversed: the supplier owes the money back, and that item is open.
    cleared: [{ BELNR: 'PAID', AUGDT: '20250131', WRBTR: '100.00', DMBTR: '100.00' }],
    open: [{ BELNR: 'BACK', SHKZG: 'S', WRBTR: '100.00', DMBTR: '100.00' }],
  });
  const publication = await build(db, load_id);
  assert.deepEqual(groupsOf(publication), [['S001', 'EUR', '91+', '-100.00', 1]]);
  assert.deepEqual(await notesOf(db, load_id, 'open_with_reversal_link'), [['S001', 'BKPF', 'STBLG', 'BUCKET', 1]]);
});

test('a link to a document outside the load changes no figure: the clearing date decides, and open items are recorded', async () => {
  const db = await database();
  const load_id = await seedLoad(db, {
    headers: [
      { BELNR: 'OPEN', BUDAT: '20250515', STBLG: 'NEXTYEAR1' },
      { BELNR: 'LATER', BUDAT: '20250515', STBLG: 'NEXTYEAR2' },
      { BELNR: 'DONE', BUDAT: '20250515', STBLG: 'LASTYEAR' },
    ],
    open: [{ BELNR: 'OPEN', WRBTR: '7.00', DMBTR: '7.00' }],
    cleared: [
      // Cleared after the key date, so open at it.
      { BELNR: 'LATER', AUGDT: '20250701', WRBTR: '5.00', DMBTR: '5.00' },
      { BELNR: 'DONE', AUGDT: '20250515', SHKZG: 'S', WRBTR: '3.00', DMBTR: '3.00' },
    ],
  });
  const publication = await build(db, load_id);
  assert.deepEqual(groupsOf(publication), [['S001', 'EUR', '31-60', '12.00', 2]]);
  assert.equal(JSON.stringify(publication).includes('NEXTYEAR'), false);
  assert.deepEqual(coverageOf(publication), [
    ['DOCUMENT', 'S001', 'EUR', 3, 2, 1, 2, 0],
    ['LOCAL', 'S001', 'EUR', 3, 2, 1, 2, 0],
  ]);
  assert.deepEqual(await notesOf(db, load_id, 'reversal_target_missing'), [['S001', 'BKPF', 'STBLG', 'BUCKET', 2]]);
});

test('contradicting links among documents with no supplier item are listed and stop nothing', async () => {
  const db = await database();
  const load_id = await seedLoad(db, {
    headers: [
      // A chain, one document reversed by two, a document naming itself, and one ordinary reversal.
      { BELNR: 'A1' }, { BELNR: 'A2', STBLG: 'A1' }, { BELNR: 'A3', STBLG: 'A2' },
      { BELNR: 'B1' }, { BELNR: 'B2', STBLG: 'B1' }, { BELNR: 'B3', STBLG: 'B1' },
      { BELNR: 'C1', STBLG: 'C1', BUKRS: 'S002' },
      { BELNR: 'D1' }, { BELNR: 'D2', STBLG: 'D1' },
      { BELNR: 'ITEM', BUDAT: '20250601' },
    ],
    open: [{ BELNR: 'ITEM', WRBTR: '10.00', DMBTR: '10.00' }],
  });
  const publication = await build(db, load_id);
  assert.deepEqual(groupsOf(publication), [['S001', 'EUR', '0-30', '10.00', 1]]);
  assert.deepEqual((await notesOf(db, load_id, 'reversal_links_conflicting')).sort(),
    [['S001', 'BKPF', 'STBLG', 'LIST', 6], ['S002', 'BKPF', 'STBLG', 'LIST', 1]]);
});

test('a supplier item anywhere along contradicting links still stops the build', async () => {
  const db = await database();
  const headers = [{ BELNR: 'A1' }, { BELNR: 'A2', STBLG: 'A1' }, { BELNR: 'A3', STBLG: 'A2' }, { BELNR: 'A4', STBLG: 'A3' }];
  for (const BELNR of ['A1', 'A4']) {
    // An item that was cleared long ago counts as much as an open one.
    const load_id = await seedLoad(db, { headers, cleared: [{ BELNR, AUGDT: '20250120' }] });
    await assert.rejects(build(db, load_id), /reversal links are chained or conflicting/, BELNR);
  }
});

test('chained or conflicting reversal links refuse before CORE writes', async () => {
  const db = await database();
  const chainLoad = await seedLoad(db, {
    headers: [
      { BELNR: 'ORIG', BUDAT: '20250110' },
      { BELNR: 'REV1', BUDAT: '20250210', STBLG: 'ORIG' },
      { BELNR: 'REV2', BUDAT: '20250310', STBLG: 'REV1' },
    ],
    open: [
      { BELNR: 'ORIG', WRBTR: '10.00', DMBTR: '10.00' },
      { BELNR: 'REV1', SHKZG: 'S', WRBTR: '10.00', DMBTR: '10.00' },
      { BELNR: 'REV2', WRBTR: '10.00', DMBTR: '10.00' },
    ],
  });
  await assert.rejects(build(db, chainLoad), /reversal links are chained or conflicting/);
  assert.equal((await db.run(SELECT.from('jod.core.PayablesAgeGroups').where({ load_id: chainLoad }))).length, 0);

  const conflictLoad = await seedLoad(db, {
    headers: [
      { BELNR: 'ORIG', BUDAT: '20250110' },
      { BELNR: 'REV1', BUDAT: '20250210', STBLG: 'ORIG' },
      { BELNR: 'REV2', BUDAT: '20250310', STBLG: 'ORIG' },
    ],
    open: [
      { BELNR: 'ORIG', WRBTR: '10.00', DMBTR: '10.00' },
      { BELNR: 'REV1', SHKZG: 'S', WRBTR: '10.00', DMBTR: '10.00' },
      { BELNR: 'REV2', SHKZG: 'S', WRBTR: '10.00', DMBTR: '10.00' },
    ],
  });
  await assert.rejects(build(db, conflictLoad), /reversal links are chained or conflicting/);
  assert.equal((await db.run(SELECT.from('jod.core.PayablesAgeCoverage').where({ load_id: conflictLoad }))).length, 0);
});

test('credit items keep their negative sign in their own bucket', async () => {
  const db = await database();
  const load_id = await seedLoad(db, {
    headers: [
      { BELNR: 'H1', BUDAT: '20250601' },
      { BELNR: 'S1', BUDAT: '20250501' },
    ],
    open: [
      { BELNR: 'H1', SHKZG: 'H', WRBTR: '100.00', DMBTR: '100.00' },
      { BELNR: 'S1', SHKZG: 'S', WRBTR: '25.00', DMBTR: '25.00' },
    ],
  });
  const publication = await build(db, load_id);
  assert.deepEqual(groupsOf(publication), [
    ['S001', 'EUR', '0-30', '100.00', 1],
    ['S001', 'EUR', '31-60', '-25.00', 1],
  ]);
  assert.deepEqual(groupsOf(publication, 'LOCAL'), [
    ['S001', 'EUR', '0-30', '100.00', 1],
    ['S001', 'EUR', '31-60', '-25.00', 1],
  ]);
});

test('partial payment: the cleared part is excluded and the residual open item is included', async () => {
  const db = await database();
  const load_id = await seedLoad(db, {
    headers: [{ BELNR: '1900000001', BUDAT: '20250501' }],
    open: [{ BELNR: '1900000001', BUZEI: '002', WRBTR: '60.00', DMBTR: '60.00' }],
    cleared: [{ BELNR: '1900000001', BUZEI: '001', AUGDT: '20250515', WRBTR: '40.00', DMBTR: '40.00' }],
  });
  const publication = await build(db, load_id);
  assert.deepEqual(groupsOf(publication), [['S001', 'EUR', '31-60', '60.00', 1]]);
  assert.deepEqual(coverageOf(publication).filter((row) => row[0] === 'DOCUMENT'),
    [['DOCUMENT', 'S001', 'EUR', 2, 1, 1, 1, 0]]);
});

test('standard SAP special G/L items are excluded from normal payable ageing and counted in DataNotes', async () => {
  const db = await database();
  const load_id = await seedLoad(db, {
    companies: [{ BUKRS: 'S001', WAERS: 'EUR' }, { BUKRS: 'S002', WAERS: 'EUR' }],
    headers: [
      { BUKRS: 'S001', BELNR: 'NORM1', BUDAT: '20250601' },
      { BUKRS: 'S002', BELNR: 'SP1', BUDAT: '20250610' },
    ],
    open: [
      { BUKRS: 'S001', BELNR: 'NORM1', WRBTR: '100.00', DMBTR: '100.00' },
      { BUKRS: 'S002', BELNR: 'SP1', UMSKZ: 'A', SHKZG: 'H', WRBTR: '50.00', DMBTR: '50.00' },
    ],
  });
  const publication = await build(db, load_id);
  assert.deepEqual(publication.groups.map((group) => [
    group.basis, group.company_code, group.currency, group.bucket, group.total_text, group.line_count,
  ]), [
    ['DOCUMENT', 'S001', 'EUR', '0-30', '100.00', 1],
    ['LOCAL', 'S001', 'EUR', '0-30', '100.00', 1],
  ]);
  assert.deepEqual(coverageOf(publication), [
    ['DOCUMENT', 'S001', 'EUR', 1, 1, 0, 1, 0],
    ['LOCAL', 'S001', 'EUR', 1, 1, 0, 1, 0],
  ]);
  assert.equal(JSON.stringify(publication).includes('S002'), false, 'a company with only a special G/L item has no payable group or coverage');
  const notes = await db.run(SELECT.from('jod.core.DataNotes').where({
    load_id, measure: 'payables-ageing', reason: 'special_gl_item',
  }));
  assert.equal(notes.length, 1);
  const [note] = notes;
  assert.deepEqual([note.company_code, note.table_name, note.field_name, note.outcome, note.items, note.currency_document],
    ['S002', 'BSIK/BSAK', 'UMSKZ', 'BUCKET', 1, 'EUR']);
  assert.equal(Number(note.amount_document), 50);
});

test('every bucket boundary ages from posting date using whole days', async () => {
  const db = await database();
  const ages = [0, 30, 31, 60, 61, 90, 91];
  const headers = ages.map((days, index) => ({
    BELNR: `B${String(index).padStart(9, '0')}`, BUDAT: sapDay(dayAtAge(days)),
  }));
  const open = ages.map((_, index) => ({
    BELNR: `B${String(index).padStart(9, '0')}`, WRBTR: '1.00', DMBTR: '1.00',
  }));
  const load_id = await seedLoad(db, { headers, open });
  const publication = await build(db, load_id);
  assert.deepEqual(groupsOf(publication), [
    ['S001', 'EUR', '0-30', '2.00', 2],
    ['S001', 'EUR', '31-60', '2.00', 2],
    ['S001', 'EUR', '61-90', '2.00', 2],
    ['S001', 'EUR', '91+', '1.00', 1],
  ]);
  assert.deepEqual(groupsOf(publication, 'LOCAL'), groupsOf(publication));
  assert.deepEqual(coverageOf(publication).filter((row) => row[0] === 'DOCUMENT'),
    [['DOCUMENT', 'S001', 'EUR', 7, 7, 0, 7, 0]]);
});

test('companies and currencies stay separate, including the local currency of each company', async () => {
  const db = await database();
  const load_id = await seedLoad(db, {
    companies: [{ BUKRS: 'S001', WAERS: 'EUR' }, { BUKRS: 'S002', WAERS: 'JPY' }],
    currencies: [{ CURRKEY: 'JPY', CURRDEC: 0 }],
    headers: [
      { BUKRS: 'S001', BELNR: '1900000001', BUDAT: '20250601', WAERS: 'EUR' },
      { BUKRS: 'S002', BELNR: '1900000002', BUDAT: '20250605', WAERS: 'USD' },
    ],
    open: [
      { BUKRS: 'S001', BELNR: '1900000001', WAERS: 'EUR', WRBTR: '100.00', DMBTR: '100.00' },
      { BUKRS: 'S002', BELNR: '1900000002', WAERS: 'USD', WRBTR: '12.00', DMBTR: '15.00' },
    ],
  });
  const publication = await build(db, load_id);
  assert.deepEqual(publication.groups.map((group) => [
    group.basis, group.company_code, group.currency, group.bucket, group.total_text, group.line_count,
  ]), [
    ['DOCUMENT', 'S001', 'EUR', '0-30', '100.00', 1],
    ['DOCUMENT', 'S002', 'USD', '0-30', '12.00', 1],
    ['LOCAL', 'S001', 'EUR', '0-30', '100.00', 1],
    ['LOCAL', 'S002', 'JPY', '0-30', '1500', 1],
  ]);
  assert.deepEqual(coverageOf(publication), [
    ['DOCUMENT', 'S001', 'EUR', 1, 1, 0, 1, 0],
    ['DOCUMENT', 'S002', 'USD', 1, 1, 0, 1, 0],
    ['LOCAL', 'S001', 'EUR', 1, 1, 0, 1, 0],
    ['LOCAL', 'S002', 'JPY', 1, 1, 0, 1, 0],
  ]);
});

test('a duplicate vendor item in BSIK and BSAK and a vendor item without a header both refuse', async () => {
  const db = await database();
  const duplicateLoad = await seedLoad(db, {
    headers: [{ BELNR: 'DUP1', BUDAT: '20250115' }],
    open: [{ BELNR: 'DUP1' }],
    cleared: [{ BELNR: 'DUP1', AUGDT: '20250201' }],
  });
  await assert.rejects(build(db, duplicateLoad), /both open and cleared/);
  assert.equal((await db.run(SELECT.from('jod.core.PayablesAgeCoverage').where({ load_id: duplicateLoad }))).length, 0);

  const orphanLoad = await seedLoad(db, {
    headers: [],
    open: [{ BELNR: 'NOHDR', WRBTR: '10.00', DMBTR: '10.00' }],
  });
  const problem = await problemOf(build(db, orphanLoad));
  assert.equal(problem.code, 'orphan_item');
  assert.equal(problem.outcome, 'STOP');
  assert.equal((await db.run(SELECT.from('jod.core.PayablesAgeGroups').where({ load_id: orphanLoad }))).length, 0);
});

test('missing age_basis, an unsupported basis and a key date outside the load year refuse before writes', async () => {
  const db = await database();
  const load_id = await seedLoad(db, {
    headers: [{ BELNR: 'INV1', BUDAT: '20250115' }],
    open: [{ BELNR: 'INV1' }],
  });
  await assert.rejects(build(db, load_id, { settings: {} }), /Finance decision 0\.9 must set/);
  await assert.rejects(build(db, load_id, { settings: { age_basis: 'due_date' } }), /unsupported age basis/);
  await assert.rejects(build(db, load_id, { as_of: '2026-01-01' }), /load fiscal year 2025/);
  await assert.rejects(build(db, load_id, { as_of: '2024-12-31' }), /load fiscal year 2025/);
  await assert.rejects(build(db, load_id, { as_of: '2025-02-30' }), /valid YYYY-MM-DD/);
  assert.equal((await db.run(SELECT.from('jod.core.PayablesAgeCoverage').where({ load_id }))).length, 0);
});

test('source controls stage exact open counts and totals; a mismatch fails staging and keeps the live version', async () => {
  const db = await database();
  const goodLoad = await seedLoad(db, {
    headers: [{ BELNR: 'GOOD', BUDAT: '20250601' }],
    open: [{ BELNR: 'GOOD', WRBTR: '100.00', DMBTR: '100.00' }],
  });
  await build(db, goodLoad);
  await assert.rejects(build(db, goodLoad), /already been built/);
  const expected = [
    { company_code: 'S001', period: 'ALL', basis: 'DOCUMENT', currency: 'EUR', lines: 1, total: '100.00' },
    { company_code: 'S001', period: 'ALL', basis: 'LOCAL', currency: 'EUR', lines: 1, total: '100.00' },
  ];
  const checked = await stagePayablesAgeingFromSource(db, goodLoad, expected);
  assert.deepEqual([checked.status, checked.version], ['checked', 1]);
  await publishPayablesAgeing(db, checked.version);
  let [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure: 'payables-ageing' }));
  assert.equal(active.version, 1);

  const badLoad = await seedLoad(db, {
    headers: [{ BELNR: 'BAD', BUDAT: '20250601' }],
    open: [{ BELNR: 'BAD', WRBTR: '100.00', DMBTR: '100.00' }],
  });
  await build(db, badLoad);
  const badExpected = expected.map((row) => row.basis === 'DOCUMENT' ? { ...row, total: '99.00' } : row);
  const failed = await stagePayablesAgeingFromSource(db, badLoad, badExpected);
  assert.equal(failed.status, 'failed');
  assert.match(failed.problem, /Control totals differ/);
  [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure: 'payables-ageing' }));
  assert.equal(active.version, 1, 'the previously published version stays active');
  const versions = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'payables-ageing' }));
  assert.deepEqual(versions.map((row) => [row.version, row.status]).sort(), [[1, 'checked'], [2, 'failed']]);
});

test('an explicitly controlled zero group matches an absent CORE group, while a non-zero one still fails', async () => {
  const db = await database();
  const load = () => seedLoad(db, {
    headers: [{ BELNR: 'ZERO1', BUDAT: '20250601' }],
    open: [{ BELNR: 'ZERO1', WRBTR: '100.00', DMBTR: '100.00' }],
  });
  const expected = [
    { company_code: 'S001', period: 'ALL', basis: 'DOCUMENT', currency: 'EUR', lines: 1, total: '100.00' },
    { company_code: 'S001', period: 'ALL', basis: 'LOCAL', currency: 'EUR', lines: 1, total: '100.00' },
    { company_code: 'S002', period: 'ALL', basis: 'DOCUMENT', currency: 'EUR', lines: 0, total: '0' },
    { company_code: 'S002', period: 'ALL', basis: 'LOCAL', currency: 'EUR', lines: 0, total: '0' },
  ];
  const goodLoad = await load();
  await build(db, goodLoad);
  const checked = await stagePayablesAgeingFromSource(db, goodLoad, expected);
  assert.deepEqual([checked.status, checked.version], ['checked', 1]);
  await publishPayablesAgeing(db, checked.version);
  let [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure: 'payables-ageing' }));
  assert.equal(active.version, 1);

  const badLoad = await load();
  await build(db, badLoad);
  const badExpected = expected.map((row) => row.company_code === 'S002' && row.basis === 'DOCUMENT'
    ? { ...row, lines: 1, total: '1.00' } : row);
  const failed = await stagePayablesAgeingFromSource(db, badLoad, badExpected);
  assert.equal(failed.status, 'failed');
  assert.match(failed.problem, /Control totals differ/);
  [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure: 'payables-ageing' }));
  assert.equal(active.version, 1, 'the previously published version stays active');
});

test('staging refuses a group without coverage and empty CORE with non-empty expected controls', async () => {
  const db = await database();
  const orphanGroupLoad = await seedLoad(db, {
    headers: [{ BELNR: 'G1', BUDAT: '20250601' }],
    open: [{ BELNR: 'G1' }],
  });
  await build(db, orphanGroupLoad);
  await db.run(DELETE.from('jod.core.PayablesAgeCoverage').where({
    load_id: orphanGroupLoad, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR',
  }));
  await assert.rejects(stagePayablesAgeingFromSource(db, orphanGroupLoad, [
    { company_code: 'S001', period: 'ALL', basis: 'DOCUMENT', currency: 'EUR', lines: 1, total: '100.00' },
  ]), /no matching coverage row/);

  const emptyLoad = await seedLoad(db, { headers: [], open: [], cleared: [] });
  const emptyPublication = await build(db, emptyLoad);
  assert.deepEqual(emptyPublication, { groups: [], coverage: [] });
  await assert.rejects(stagePayablesAgeingFromSource(db, emptyLoad, [
    { company_code: 'S001', period: 'ALL', basis: 'DOCUMENT', currency: 'EUR', lines: 1, total: '100.00' },
  ]), /CORE is empty while source control totals are present/);
  assert.equal((await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'payables-ageing' }))).length, 0);
});

test('an explicitly controlled empty population stages checked only when every expected group is zero', async () => {
  const db = await database();
  const emptyLoad = await seedLoad(db, { headers: [], open: [], cleared: [] });
  await build(db, emptyLoad);
  const zeroExpected = [
    { company_code: 'S001', period: 'ALL', basis: 'DOCUMENT', currency: 'EUR', lines: 0, total: '0' },
    { company_code: 'S001', period: 'ALL', basis: 'LOCAL', currency: 'EUR', lines: 0, total: '0.00' },
    { company_code: 'S002', period: 'ALL', basis: 'DOCUMENT', currency: 'EUR', lines: 0, total: '-0.0' },
  ];
  const staged = await stagePayablesAgeingFromSource(db, emptyLoad, zeroExpected);
  assert.deepEqual([staged.status, staged.version], ['checked', 1]);
  const markers = await db.run(SELECT.from('jod.mart.ControlTotals').where({ measure: 'payables-ageing', version: staged.version }));
  assert.deepEqual(markers.map((row) => [row.company_code, row.basis, row.currency, Number(row.lines), Number(row.total)])
    .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))), [
    ['S001', 'DOCUMENT', 'EUR', 0, 0],
    ['S001', 'LOCAL', 'EUR', 0, 0],
    ['S002', 'DOCUMENT', 'EUR', 0, 0],
  ]);

  const badLoad = await seedLoad(db, { headers: [], open: [], cleared: [] });
  await build(db, badLoad);
  await assert.rejects(stagePayablesAgeingFromSource(db, badLoad, [
    { company_code: 'S001', period: 'ALL', basis: 'DOCUMENT', currency: 'EUR', lines: 0, total: '0.01' },
  ]), /CORE is empty while source control totals are present/);
  assert.equal((await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'payables-ageing' }))).length, 1);
});

test('blank currency, blank amount and unknown SHKZG stop with named RunProblems; zero open rows stay in coverage', async () => {
  const db = await database();
  const blankCurrency = await seedLoad(db, {
    headers: [{ BELNR: 'BC1', BUDAT: '20250115' }],
    open: [{ BELNR: 'BC1', WAERS: '' }],
  });
  const currencyProblem = await problemOf(build(db, blankCurrency));
  assert.equal(currencyProblem.code, 'blank_document_currency');

  const blankAmount = await seedLoad(db, {
    headers: [{ BELNR: 'BA1', BUDAT: '20250115' }],
    open: [{ BELNR: 'BA1', WRBTR: null }],
  });
  const amountProblem = await problemOf(build(db, blankAmount));
  assert.equal(amountProblem.code, 'blank_amount_text');

  const unknownSign = await seedLoad(db, {
    headers: [{ BELNR: 'US1', BUDAT: '20250115' }],
    open: [{ BELNR: 'US1', SHKZG: 'X' }],
  });
  const signProblem = await problemOf(build(db, unknownSign));
  assert.equal(signProblem.code, 'unknown_code');

  const zeroLoad = await seedLoad(db, {
    headers: [{ BELNR: 'Z1', BUDAT: '20250115' }],
    open: [{ BELNR: 'Z1', WRBTR: '0.00', DMBTR: '0.00' }],
  });
  const zeroPublication = await build(db, zeroLoad);
  assert.deepEqual(zeroPublication.groups, []);
  assert.deepEqual(coverageOf(zeroPublication), [
    ['DOCUMENT', 'S001', 'EUR', 1, 1, 0, 0, 1],
    ['LOCAL', 'S001', 'EUR', 1, 1, 0, 0, 1],
  ]);
});

test('the payables-ageing run-now job requires an explicit 0.9 basis and source controls, then stages from RAW', async () => {
  const db = await database();
  const load_id = await seedLoad(db, {
    headers: [{ BELNR: 'JOB1', BUDAT: '20250601' }],
    open: [{ BELNR: 'JOB1', WRBTR: '100.00', DMBTR: '100.00' }],
  });
  const job = JOBS.find((candidate) => candidate.measure === 'payables-ageing');
  assert.ok(job, 'the payables-ageing job is wired in run-now');
  const context = { db, load_id, year: YEAR, client: CLIENT, run_id: randomUUID() };
  const expected = [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', lines: 1, total: '100.00' },
    { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', lines: 1, total: '100.00' },
  ];
  const controls = (rows) => ({ read: async (name) => (name === 'payables_ageing' ? rows : []) });
  await assert.rejects(job.run(db, load_id, controls(expected), context, {}), /Finance decision 0\.9 must set/);
  await assert.rejects(
    job.run(db, load_id, controls([]), context, { payables: { age_basis: 'posting_date', as_of: AS_OF } }),
    /No Payables Ageing control totals from the source/,
  );
  const staged = await job.run(db, load_id, controls(expected), context, {
    payables: { age_basis: 'posting_date', as_of: AS_OF },
  });
  assert.equal(staged.status, 'checked');
  const groups = await db.run(SELECT.from('jod.core.PayablesAgeGroups').where({
    load_id, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', bucket: '0-30',
  }));
  assert.deepEqual(groups.map((row) => [row.total_text, Number(row.line_count), row.as_of]),
    [['100.00', 1, AS_OF]]);
});

test('migration items stay in the payable, in a group of their own, and the source control still ties', async () => {
  const db = await database();
  const load_id = await seedLoad(db, {
    headers: [{ BELNR: 'OLD1', BUDAT: '20250101', BLART: 'ZZ' }, { BELNR: 'INV1', BUDAT: '20250601' }],
    open: [
      { BELNR: 'OLD1', WRBTR: '40.00', DMBTR: '40.00' },
      { BELNR: 'INV1', WRBTR: '100.00', DMBTR: '100.00' },
    ],
  });
  const publication = await build(db, load_id);
  assert.deepEqual(groupsOf(publication), [['S001', 'EUR', '0-30', '100.00', 1], ['S001', 'EUR', 'MIGRATED', '40.00', 1]]);
  assert.deepEqual(groupsOf(publication, 'LOCAL'), groupsOf(publication));
  const controls = ['DOCUMENT', 'LOCAL'].map((basis) => ({
    company_code: 'S001', basis, currency: 'EUR', lines: 2, total: '140.00',
  }));
  const staged = await stagePayablesAgeingFromSource(db, load_id, controls);
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await db.disconnect();
});
