// What the load copies for the intercompany report and group currency (planner version 5), and the e-mail addresses of
// the listed order creators. All values are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { checkNewTables } from '../load/check-new-tables.ts';
import { loadCreatorEmails } from '../load/creator-names.ts';
import { loadFromSource, relationFor } from '../load/loader.ts';
import { PLANNER_VERSION } from '../load/plan.ts';
import { hanaCase, hanaCaseOn } from './hana-case.js';

const model = await cds.load('db');
const M = '300';
const rawTables = Object.keys(model.definitions).filter((n) => n.startsWith('jod.raw.') && model.definitions[n].kind === 'entity' && n !== 'jod.raw.Loads').map((n) => n.slice(8));
const cols = (table) => Object.keys(model.definitions[`jod.raw.${table}`].elements).filter((c) => c !== 'load_id' && c !== 'source');

async function put(db, relation, ...rows) {
  for (const row of rows) {
    const names = Object.keys(row);
    await db.run(`INSERT INTO ${relation} (${names.join(', ')}) VALUES (${names.map((n) => `'${row[n]}'`).join(', ')})`);
  }
}

// One made-up company with group suppliers (by number, trading partner and flag), ordinary ones, and four customers.
async function database() {
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  for (const table of rawTables) {
    await db.run(`DROP TABLE IF EXISTS SRC_${table}`);
    await db.run(`CREATE TABLE SRC_${table} (${cols(table).join(', ')})`);
  }
  await db.run('ALTER TABLE SRC_BSEG ADD COLUMN SGTXT'); // line text is read from BSEG itself
  const src = (table, ...rows) => put(db, `SRC_${table}`, ...rows.map((row) => ({ MANDT: M, ...row })));
  await src('T001', { BUKRS: 'C1', WAERS: 'EUR', KTOPL: 'P1', RCOMP: 'R1' });
  await src('TCURR', { KURST: 'M', FCURR: 'USD', TCURR: 'EUR', GDATU: '79999999', UKURS: '0.90000' },
    { KURST: 'EURX', FCURR: 'EUR', TCURR: 'GBP', GDATU: '89999999', UKURS: '-0.80000' }, { MANDT: '100', KURST: 'M', FCURR: 'USD', TCURR: 'EUR', GDATU: '79999999' });
  await src('TCURV', { KURST: 'M', XINVR: 'X' });
  await src('CABN', { ATINN: '0000000001', ADZHL: '0000', ATNAM: 'Z_INTERNAL_VENDOR' }, { ATINN: '0000000002', ADZHL: '0000', ATNAM: 'Z_OTHER' },
    { MANDT: '100', ATINN: '0000000003', ADZHL: '0000', ATNAM: 'Z_INTERNAL_VENDOR' });
  const value = (OBJEK, extra = {}) => ({ OBJEK, ATINN: '0000000001', ATZHL: '001', MAFID: 'O', KLART: '010', ADZHL: '0000', ATWRT: 'Y', LKENZ: '', ...extra });
  await src('AUSP', value('VFLAG'), value('VGONE', { LKENZ: 'X' }), value('VPLAIN', { ATINN: '0000000002' }), value('VPLAIN', { KLART: '001' }), value('VPLAIN', { MAFID: 'K' }));
  const suppliers = ['000000ICC1', 'VTP', 'VFLAG', 'VGONE', 'VPLAIN'];
  await src('LFA1', ...suppliers.map((LIFNR) => ({ LIFNR, NAME1: LIFNR, VBUND: LIFNR === 'VTP' ? 'R1' : '', KTOKK: 'G1' })), { LIFNR: 'VUNUSED', NAME1: 'not in the year' });
  await src('KNA1', { KUNNR: 'KTP', VBUND: 'R1', LIFNR: '' }, { KUNNR: 'KLINK', VBUND: '', LIFNR: 'VFLAG' }, { KUNNR: 'KPLAIN', VBUND: '', LIFNR: 'VPLAIN' },
    { KUNNR: '000000ICC9', VBUND: '', LIFNR: '' }, { KUNNR: 'KUNUSED', VBUND: 'R1', LIFNR: '' });
  await src('SKAT', { SPRAS: 'E', KTOPL: 'P1', SAKNR: '0000400000', TXT50: 'Made-up services' }, { SPRAS: 'D', KTOPL: 'P1', SAKNR: '0000400000', TXT50: 'Other language' },
    { SPRAS: 'E', KTOPL: 'P9', SAKNR: '0000400000', TXT50: 'Other chart' });
  // One document for each partner line: number, partner, table. A time-sheet document of a group supplier is left out.
  const lines = [
    ['1000000001', 'BSIK', { LIFNR: '000000ICC1' }], ['1000000002', 'BSAK', { LIFNR: 'VTP' }], ['1000000003', 'BSIK', { LIFNR: 'VFLAG' }],
    ['1000000004', 'BSIK', { LIFNR: 'VGONE' }], ['1000000005', 'BSAK', { LIFNR: 'VPLAIN' }], ['1000000006', 'BSIK', { LIFNR: 'VFLAG' }, 'CATS'],
    ['1400000001', 'BSID', { KUNNR: 'KTP' }], ['1400000002', 'BSAD', { KUNNR: 'KLINK' }], ['1400000003', 'BSID', { KUNNR: 'KPLAIN' }],
    ['1400000004', 'BSAD', { KUNNR: '000000ICC9' }], ['1400000005', 'BSID', { KUNNR: 'KTP' }, 'COBK'],
  ];
  for (const [BELNR, table, partner, AWTYP = 'BKPF'] of lines) {
    const document = { BUKRS: 'C1', BELNR, GJAHR: '2025' };
    await src('BKPF', { ...document, AWTYP, WWERT: '20250131' });
    await src(table, { ...document, BUZEI: '001', ...partner });
    await src('BSEG', { ...document, BUZEI: '001', HKONT: '0000400000', SGTXT: `text ${BELNR} one` }, { ...document, BUZEI: '002', SGTXT: `text ${BELNR} two` });
  }
  if (hanaCaseOn) hanaCase(db);
  return db;
}

const column = async (db, table, load_id, ...names) =>
  (await db.run(cds.ql.SELECT.from(`jod.raw.${table}`).where({ load_id }))).map((row) => names.map((n) => row[n]).join('/')).sort();

test('the load copies the new tables, and line text only for documents of group companies', async () => {
  const db = await database();
  const result = await loadFromSource(db, { listSize: 2 });
  assert.equal(result.status, 'complete', result.problem);
  const load = result.load_id;
  assert.equal(PLANNER_VERSION, 5);
  assert.deepEqual(await column(db, 'BSEG_TEXT', load, 'BELNR', 'BUZEI'), ['1000000001', '1000000002', '1000000003', '1400000001', '1400000002', '1400000004']
    .flatMap((belnr) => [`${belnr}/001`, `${belnr}/002`]));
  assert.deepEqual(await column(db, 'BSEG_TEXT', load, 'SGTXT'), (await column(db, 'BSEG_TEXT', load, 'BELNR', 'BUZEI'))
    .map((key) => `text ${key.slice(0, 10)} ${key.endsWith('1') ? 'one' : 'two'}`).sort());
  assert.deepEqual(await column(db, 'CABN', load, 'ATINN', 'ATNAM'), ['0000000001/Z_INTERNAL_VENDOR']);
  assert.deepEqual(await column(db, 'AUSP', load, 'OBJEK', 'ATWRT'), ['VFLAG/Y', 'VGONE/Y']);
  assert.deepEqual(await column(db, 'KNA1', load, 'KUNNR'), ['000000ICC9', 'KLINK', 'KPLAIN', 'KTP']);
  assert.deepEqual(await column(db, 'SKAT', load, 'SPRAS', 'KTOPL', 'TXT50'), ['E/P1/Made-up services']);
  assert.deepEqual(await column(db, 'TCURR', load, 'KURST', 'FCURR', 'TCURR'), ['EURX/EUR/GBP', 'M/USD/EUR']);
  assert.deepEqual(await column(db, 'TCURV', load, 'KURST', 'XINVR'), ['M/X']);
  assert.deepEqual((await column(db, 'BKPF', load, 'WWERT')).filter((v) => v !== '20250131'), []);
});

test('a load with no exchange rates fails', async () => {
  const db = await database();
  await db.run('DELETE FROM SRC_TCURR');
  const result = await loadFromSource(db);
  assert.equal(result.status, 'failed');
  assert.match(result.problem, /^TCURR: loaded no rows/);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.raw.Loads'))).length, 0);
});

test('a source without the translation date stops before anything is copied', async () => {
  const db = await database();
  await db.run('ALTER TABLE SRC_BKPF DROP COLUMN WWERT');
  const result = await loadFromSource(db);
  assert.equal(result.status, 'failed');
  assert.match(result.problem, /BKPF: WWERT/);
});

test('line text comes from BSEG: there is no second source table for it', () => {
  assert.equal(relationFor('BSEG_TEXT'), 'SRC_BSEG');
  assert.equal(relationFor('BSEG_TEXT', {}, 'PILOT'), '"PILOT"."BSEG"');
});

async function personTables(db) {
  await db.run('CREATE TABLE SRC_USR21 (MANDT, BNAME, PERSNUMBER, ADDRNUMBER)');
  await db.run('CREATE TABLE SRC_ADR6 (CLIENT, ADDRNUMBER, PERSNUMBER, CONSNUMBER, SMTP_ADDR, FLGDEFAULT)');
}

test('the check before the load says yes or no for each new table, and only a needed one stops it', async () => {
  const db = await database();
  await personTables(db);
  await put(db, 'SRC_AUSP', { MANDT: '100', OBJEK: 'V' });
  await put(db, 'SRC_USR21', { MANDT: M, BNAME: 'USER_A' });
  const all = await checkNewTables(db);
  assert.deepEqual(all, { ready: true, lines: ['CABN yes', 'AUSP yes', 'KNA1 yes', 'SKAT yes', 'TCURR yes', 'TCURV yes', 'USR21 yes', 'ADR6 no'] });
  await db.run('DROP TABLE SRC_SKAT');
  const missing = await checkNewTables(db);
  assert.equal(missing.ready, false);
  assert.ok(missing.lines.includes('SKAT no'));
});

test('one e-mail address for each listed creator: the standard one, else the first; a refused read costs only the addresses', async () => {
  const db = await database();
  await db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({ load_id: 'made-up-load', source: 'qas-extract', client: M, loaded_at: new Date().toISOString() }));
  const messages = [];
  const log = cds.log('people-emails');
  const { info, warn } = log;
  log.info = (message) => messages.push(message);
  log.warn = (message) => messages.push(message);
  try {
    assert.deepEqual(await loadCreatorEmails(db, 'made-up-load', ['USER_A']), { asked: 1, found: 0 });
    assert.match(messages[0], /^creator e-mail addresses not read \(asked 1\): /);
    assert.ok(!messages[0].includes('USER_A'));

    await personTables(db);
    await put(db, 'SRC_USR21', ...['A', 'B', 'C'].map((u) => ({ MANDT: M, BNAME: `USER_${u}`, PERSNUMBER: `P${u}`, ADDRNUMBER: `D${u}` })),
      { MANDT: '100', BNAME: 'USER_C', PERSNUMBER: 'PX', ADDRNUMBER: 'DX' });
    const address = (PERSNUMBER, ADDRNUMBER, CONSNUMBER, SMTP_ADDR, FLGDEFAULT = '', CLIENT = M) => ({ CLIENT, PERSNUMBER, ADDRNUMBER, CONSNUMBER, SMTP_ADDR, FLGDEFAULT });
    await put(db, 'SRC_ADR6', address('PA', 'DA', '001', 'a.first@example.test'), address('PA', 'DA', '002', 'a.standard@example.test', 'X'),
      address('PB', 'DB', '003', 'b.later@example.test'), address('PB', 'DB', '002', 'b.first@example.test'), address('PB', 'OTHER', '001', 'b.other@example.test', 'X'),
      address('PC', 'DC', '001', 'c@example.test', 'X', '100'), address('PC', 'DC', '002', ''));
    messages.length = 0;
    assert.deepEqual(await loadCreatorEmails(db, 'made-up-load', ['USER_A', 'USER_B', 'USER_C']), { asked: 3, found: 2 });
    const stored = await db.run(cds.ql.SELECT.from('jod.core.PeopleCreatorEmails').where({ load_id: 'made-up-load' }));
    assert.deepEqual(stored.map((row) => `${row.creator_id} ${row.email}`).sort(), ['USER_A a.standard@example.test', 'USER_B b.first@example.test']);
    assert.deepEqual(messages, ['creator e-mail addresses: asked 3, found 2'], 'the log carries counts only');
  } finally {
    Object.assign(log, { info, warn });
  }
});
