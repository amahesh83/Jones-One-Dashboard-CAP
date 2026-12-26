// What the load copies for the project margin report (planner version 6): the project and WBS element masters, the
// project totals up to the load year of the projects active in it, and the cost element groups and names.
// All values are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { loadFromSource } from '../load/loader.ts';
import { byDigits } from '../load/plan.ts';
import { hanaCase, hanaCaseOn } from './hana-case.js';

const model = await cds.load('db');
const M = '300';
const rawTables = Object.keys(model.definitions).filter((n) => n.startsWith('jod.raw.') && model.definitions[n].kind === 'entity' && n !== 'jod.raw.Loads').map((n) => n.slice(8));
const cols = (table) => Object.keys(model.definitions[`jod.raw.${table}`].elements).filter((c) => c !== 'load_id' && c !== 'source');

async function put(db, table, ...rows) {
  for (const row of rows) {
    const names = Object.keys(row);
    await db.run(`INSERT INTO SRC_${table} (${names.join(', ')}) VALUES (${names.map((n) => `'${row[n]}'`).join(', ')})`);
  }
}

// One project total. Every column that tells two SAP rows apart can be set; the amounts default to one period.
const total = (extra = {}) => ({ MANDT: M, OBJNR: 'PR00000011', LEDNR: '0001', WRTTP: '04', TRGKZ: '1', GJAHR: '2025', ACPOS: '0000100000',
  VORGA: 'AAAA', VERSN: '000', ABKAT: '', GEBER: '', TWAER: 'EUR', PERBL: '000', BELTP: '1', WLP00: '0.00', WLP01: '10.25', ...extra });

async function database() {
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  for (const table of rawTables) {
    await db.run(`DROP TABLE IF EXISTS SRC_${table}`);
    await db.run(`CREATE TABLE SRC_${table} (${cols(table).join(', ')})`);
  }
  await db.run('ALTER TABLE SRC_BSEG ADD COLUMN SGTXT'); // line text is read from BSEG itself
  await put(db, 'T001', { MANDT: M, BUKRS: 'C1', WAERS: 'EUR', KTOPL: 'P1' });
  await put(db, 'TCURR', { MANDT: M, KURST: 'M', FCURR: 'USD', TCURR: 'EUR', GDATU: '79999999', UKURS: '0.90000' });
  const project = (MANDT, PSPNR) => ({ MANDT, PSPNR, PSPID: `AA${PSPNR}`, POST1: 'Made-up project', OBJNR: `PD${PSPNR}`, VBUKR: 'C1' });
  // Project 1 is active in the year, project 2 only through a commitment, project 4 has no row in the year and
  // project 5 only rows the report does not read.
  await put(db, 'PROJ', ...['00000001', '00000002', '00000004', '00000005'].map((n) => project(M, n)), project('100', '00000003'));
  const wbs = (MANDT, PSPNR, PSPHI) => ({ MANDT, PSPNR, PSPHI, POSID: `AA${PSPHI}.${PSPNR}`, POST1: 'Made-up element', OBJNR: `PR${PSPNR}`, PBUKR: 'C1', STUFE: '1', BELKZ: 'X', FAKKZ: '', LOEVM: '' });
  await put(db, 'PRPS', wbs(M, '00000011', '00000001'), wbs(M, '00000012', '00000001'), wbs(M, '00000021', '00000002'), wbs('100', '00000031', '00000003'),
    wbs(M, '00000013', '00000001'), wbs(M, '00000041', '00000004'), { ...wbs(M, '00000051', '00000005'), PBUKR: 'C2' });
  await put(db, 'RPSCO',
    total(), total({ BELTP: '2', WLP01: '-20.50' }), total({ TRGKZ: 'P' }), total({ PERBL: '001' }), total({ OBJNR: 'PR00000021', WRTTP: '21' }), total({ OBJNR: 'PR00000021', WRTTP: '22', WLP16: '1.01', WTP16: '2.02' }),
    // Earlier fiscal years of the active projects, also on a WBS element with nothing in the year.
    total({ GJAHR: '2024' }), total({ OBJNR: 'PR00000013', GJAHR: '2011' }), total({ OBJNR: 'PR00000021', GJAHR: '2024', WRTTP: '22' }),
    // A later year is not copied, whatever the value type.
    total({ GJAHR: '2026' }), total({ OBJNR: 'PR00000021', GJAHR: '2026', WRTTP: '22' }), total({ OBJNR: 'PR00000013', GJAHR: '2027', WRTTP: '21' }),
    // Another ledger, another plan version and statistical rows are not copied and do not make a project active.
    total({ LEDNR: '0002', TWAER: 'GBP' }), total({ VERSN: '001' }), total({ OBJNR: 'PR00000012', WRTTP: '11' }),
    total({ OBJNR: 'PR00000021', GJAHR: '2024', LEDNR: '0002' }), total({ OBJNR: 'PR00000021', GJAHR: '2023', VERSN: '001' }),
    total({ OBJNR: 'PR00000051', LEDNR: '0002' }), total({ OBJNR: 'PR00000051', VERSN: '001' }),
    // Project 4 has nothing in the year, so its other years are not copied either.
    total({ OBJNR: 'PR00000051', WRTTP: '11' }), total({ OBJNR: 'PR00000051', GJAHR: '2024' }), total({ OBJNR: 'PR00000041', GJAHR: '2024' }),
    // Not copied: plan values, another client, and an object that is not a WBS element.
    total({ WRTTP: '01' }), total({ WRTTP: '01', GJAHR: '2024' }), total({ MANDT: '100' }), total({ OBJNR: 'NP00000099' }));
  const set = (extra) => ({ MANDT: M, SETCLASS: '0102', SUBCLASS: 'MADEUP', SETNAME: 'ALL_GROUPS', ...extra });
  const other = set({ SETCLASS: '0000' });
  await put(db, 'SETHEADER', set(), set({ SETNAME: 'LABOUR' }), other);
  await put(db, 'SETHEADERT', set({ LANGU: 'E', DESCRIPT: 'Made-up groups' }), set({ LANGU: 'D', DESCRIPT: 'Other language' }), { ...other, LANGU: 'E' });
  await put(db, 'SETNODE', set({ LINEID: '0000000001', SUBSETCLS: '0102', SUBSETSCLS: 'MADEUP', SUBSETNAME: 'LABOUR', SEQNR: '1' }), { ...other, LINEID: '0000000001' });
  await put(db, 'SETLEAF', set({ SETNAME: 'LABOUR', LINEID: '0000000001', VALSIGN: 'I', VALOPTION: 'BT', VALFROM: '0000100000', VALTO: '0000199999' }),
    { ...other, LINEID: '0000000001' });
  const element = (extra) => ({ MANDT: M, SPRAS: 'E', KTOPL: 'P1', KSTAR: '0000100000', KTEXT: 'Made-up cost', ...extra });
  await put(db, 'CSKU', element(), element({ KSTAR: 'LABOUR', KTEXT: 'Made-up labour' }), element({ SPRAS: 'D' }), element({ KTOPL: 'P9' }));
  if (hanaCaseOn) hanaCase(db);
  return db;
}

const read = (db, table, load_id) => db.run(cds.ql.SELECT.from(`jod.raw.${table}`).where({ load_id }));
const column = async (db, table, load_id, ...names) => (await read(db, table, load_id)).map((row) => names.map((n) => row[n]).join('/')).sort();
const YEAR = ['PR00000011/2025/0001/04/1/000/1', 'PR00000011/2025/0001/04/1/000/2', 'PR00000011/2025/0001/04/1/001/1', 'PR00000011/2025/0001/04/P/000/1',
  'PR00000021/2025/0001/21/1/000/1', 'PR00000021/2025/0001/22/1/000/1'];
const OTHER_YEARS = ['PR00000011/2024/0001/04/1/000/1', 'PR00000013/2011/0001/04/1/000/1', 'PR00000021/2024/0001/22/1/000/1'];
const EXPECTED = [...YEAR, ...OTHER_YEARS].sort();
const KEYS = ['OBJNR', 'GJAHR', 'LEDNR', 'WRTTP', 'TRGKZ', 'PERBL', 'BELTP'];

test('the project masters are copied whole, and the project totals up to the load year of the projects active in it', async () => {
  const db = await database();
  const result = await loadFromSource(db);
  assert.equal(result.status, 'complete', result.problem);
  const load = result.load_id;
  assert.deepEqual(await column(db, 'PROJ', load, 'PSPNR'), ['00000001', '00000002', '00000004', '00000005']);
  assert.deepEqual(await column(db, 'PRPS', load, 'PSPNR', 'PSPHI', 'PBUKR'), ['00000011/00000001/C1', '00000012/00000001/C1', '00000013/00000001/C1',
    '00000021/00000002/C1', '00000041/00000004/C1', '00000051/00000005/C2']);
  assert.deepEqual(await column(db, 'RPSCO', load, ...KEYS), EXPECTED);
  const [order] = (await read(db, 'RPSCO', load)).filter((row) => row.WRTTP === '22' && row.GJAHR === '2025');
  assert.deepEqual([Number(order.WLP16), Number(order.WTP16)], [1.01, 2.02], 'the last period is copied in both currencies');
  // One slice for each value type of the load year, so each has its own count against the source; then the earlier years.
  const slices = await db.run(cds.ql.SELECT.from('jod.load.LoadProgress').where({ load_id: load, table_name: 'RPSCO' }));
  assert.deepEqual(slices.map((row) => `${row.slice_label} ${row.loaded_rows}`).sort(), ['OBJNR PR00000011..PR00000021 3', 'WRTTP 04 4', 'WRTTP 21 1', 'WRTTP 22 1']);
  assert.deepEqual([...new Set(await column(db, 'RPSCO', load, 'LEDNR', 'VERSN'))], ['0001/000']);
  assert.deepEqual(await column(db, 'SETHEADER', load, 'SETNAME'), ['ALL_GROUPS', 'LABOUR']);
  assert.deepEqual(await column(db, 'SETHEADERT', load, 'LANGU', 'DESCRIPT'), ['E/Made-up groups']);
  assert.deepEqual(await column(db, 'SETNODE', load, 'SETNAME', 'SUBSETNAME'), ['ALL_GROUPS/LABOUR']);
  assert.deepEqual(await column(db, 'SETLEAF', load, 'SETNAME', 'VALOPTION', 'VALFROM', 'VALTO'), ['LABOUR/BT/0000100000/0000199999']);
  assert.deepEqual(await column(db, 'CSKU', load, 'KTOPL', 'KSTAR', 'KTEXT'), ['P1/0000100000/Made-up cost', 'P1/LABOUR/Made-up labour']);
});

test('a canary copies the earlier years only for its own company', async () => {
  const db = await database();
  // Project 5 belongs to another company; give it a row that makes it active.
  await put(db, 'RPSCO', total({ OBJNR: 'PR00000051' }));
  const result = await loadFromSource(db, { canaryCompany: 'C1' });
  assert.equal(result.status, 'complete', result.problem);
  const rows = result.tables.find((t) => t.table === 'RPSCO');
  assert.equal(rows.loaded_rows, YEAR.length + 1 + OTHER_YEARS.length, 'project 5 has its year row but not its earlier year');
});

test('a slice the agent cannot hold is cut by the next digit, and no row is lost or copied twice', async () => {
  const db = await database();
  // A WBS number that is not all digits still arrives, through the part for every other value.
  await put(db, 'RPSCO', total({ OBJNR: 'PRX0000001' }));
  let refused = 0;
  const meddled = {
    model: db.model, run: (...a) => db.run(...a),
    tx: (fn) => db.tx((tx) => fn({ run: (sql, ...rest) => {
      // Value type 04 does not fit until it is cut three digits deep.
      if (typeof sql === 'string' && sql.startsWith('INSERT INTO jod_raw_RPSCO') && sql.includes("WRTTP = '04'") && !/NOT \(OBJNR LIKE|LIKE 'PR\d{3}%'/.test(sql)) {
        refused += 1;
        return Promise.reject(new Error('made-up: out of memory'));
      }
      return tx.run(sql, ...rest);
    } })),
  };
  const result = await loadFromSource(meddled);
  assert.equal(result.status, 'complete', result.problem);
  assert.ok(refused >= 2, 'the slice was cut more than once');
  assert.deepEqual(await column(db, 'RPSCO', result.load_id, ...KEYS), [...EXPECTED, 'PRX0000001/2025/0001/04/1/000/1'].sort());
});

test('the parts of a cut slice are together exactly the whole', async () => {
  const slice = byDigits('whole table', "MANDT = '300'", 'PSPNR', '', 2);
  const parts = await slice.split();
  assert.equal(parts.length, 11);
  assert.equal(parts[0].where, "MANDT = '300' AND PSPNR LIKE '0%'");
  assert.equal(parts[10].where, `MANDT = '300' AND ${[...'0123456789'].map((d) => `NOT (PSPNR LIKE '${d}%')`).join(' AND ')}`);
  const deeper = await parts[3].split();
  assert.equal(deeper[10].where, `MANDT = '300' AND PSPNR LIKE '3%' AND ${[...'0123456789'].map((d) => `NOT (PSPNR LIKE '3${d}%')`).join(' AND ')}`);
  assert.equal(deeper[7].split, undefined, 'no cut beyond the digits there are');
});

test('WBS elements without their project totals fail the load', async () => {
  const db = await database();
  await db.run('DELETE FROM SRC_RPSCO');
  const result = await loadFromSource(db);
  assert.equal(result.status, 'failed');
  assert.match(result.problem, /^RPSCO: loaded no rows although PRPS has rows/);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.raw.Loads'))).length, 0);
});

test('projects without their WBS elements fail the load', async () => {
  const db = await database();
  await db.run('DELETE FROM SRC_PRPS');
  const result = await loadFromSource(db);
  assert.equal(result.status, 'failed');
  assert.match(result.problem, /^PRPS: loaded no rows although PROJ has rows/);
});

test('a source without one amount period stops before anything is copied', async () => {
  const db = await database();
  await db.run('ALTER TABLE SRC_RPSCO DROP COLUMN WLP09');
  const result = await loadFromSource(db);
  assert.equal(result.status, 'failed');
  assert.match(result.problem, /RPSCO: WLP09/);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.load.LoadProgress').where({ load_id: result.load_id }))).length, 0);
});

test('a WBS element indicator the source does not have loads empty and is named in the load log', async () => {
  const db = await database();
  for (const name of ['BELKZ', 'FAKKZ', 'LOEVM']) await db.run(`ALTER TABLE SRC_PRPS DROP COLUMN ${name}`);
  const result = await loadFromSource(db);
  assert.equal(result.status, 'complete', result.problem);
  assert.equal(result.tables.find((t) => t.table === 'PRPS').note, 'not on the source, loaded empty: BELKZ, FAKKZ, LOEVM');
  assert.equal((await read(db, 'PRPS', result.load_id)).length, 6);
});
