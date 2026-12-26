// What the load copies for the intercompany report and group currency (planner version 5), and the e-mail addresses of
// the listed order creators. All values are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { checkNewTables } from '../load/check-new-tables.ts';
import { loadCreatorEmails, loadCreatorNames } from '../load/creator-names.ts';
import { loadFromSource, relationFor } from '../load/loader.ts';
import { PLANNER_VERSION } from '../load/plan.ts';
import { runConfig } from '../srv/run-service.ts';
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
  await src('TCURV', { KURST: 'M', XINVR: 'X' }, { MANDT: '100', KURST: 'M', XINVR: '' });
  await src('CABN', { ATINN: '0000000001', ADZHL: '0000', ATNAM: 'Z_INTERNAL_VENDOR' }, { ATINN: '0000000002', ADZHL: '0000', ATNAM: 'Z_OTHER' },
    { MANDT: '100', ATINN: '0000000003', ADZHL: '0000', ATNAM: 'Z_INTERNAL_VENDOR' });
  const value = (OBJEK, extra = {}) => ({ OBJEK, ATINN: '0000000001', ATZHL: '001', MAFID: 'O', KLART: '010', ADZHL: '0000', ATWRT: 'Y', LKENZ: '', ...extra });
  await src('AUSP', value('VFLAG'), value('VGONE', { LKENZ: 'X' }), value('VPLAIN', { ATINN: '0000000002' }), value('VPLAIN', { KLART: '001' }), value('VPLAIN', { MAFID: 'K' }),
    value('VNO', { ATWRT: 'N' }));
  const suppliers = ['000000ICC1', 'VTP', 'VFLAG', 'VGONE', 'VPLAIN', 'VNO'];
  await src('LFA1', ...suppliers.map((LIFNR) => ({ LIFNR, NAME1: LIFNR, VBUND: LIFNR === 'VTP' ? 'R1' : '', KTOKK: 'G1' })), { LIFNR: 'VGRP', NAME1: 'VGRP', VBUND: '', KTOKK: 'ZG' },
    { LIFNR: 'VUNUSED', NAME1: 'not in the year' });
  await src('KNA1', { KUNNR: 'KTP', VBUND: 'R1', LIFNR: '' }, { KUNNR: 'KLINK', VBUND: '', LIFNR: 'VFLAG' }, { KUNNR: 'KPLAIN', VBUND: '', LIFNR: 'VPLAIN' },
    { KUNNR: '000000ICC9', VBUND: '', LIFNR: '' }, { KUNNR: 'KGRP', VBUND: '', LIFNR: '', KTOKD: 'ZC' },
    { KUNNR: 'KUNUSED', VBUND: 'R1', LIFNR: '' });
  await src('SKAT', { SPRAS: 'E', KTOPL: 'P1', SAKNR: '0000400000', TXT50: 'Made-up services' }, { SPRAS: 'D', KTOPL: 'P1', SAKNR: '0000400000', TXT50: 'Other language' },
    { SPRAS: 'E', KTOPL: 'P9', SAKNR: '0000400000', TXT50: 'Other chart' });
  // One document for each partner line: number, partner, table. A time-sheet document of a group supplier is left out.
  const lines = [
    ['1000000001', 'BSIK', { LIFNR: '000000ICC1' }], ['1000000002', 'BSAK', { LIFNR: 'VTP' }], ['1000000003', 'BSIK', { LIFNR: 'VFLAG' }],
    ['1000000004', 'BSIK', { LIFNR: 'VGONE' }], ['1000000005', 'BSAK', { LIFNR: 'VPLAIN' }], ['1000000006', 'BSIK', { LIFNR: 'VFLAG' }, 'CATS'],
    ['1400000001', 'BSID', { KUNNR: 'KTP' }], ['1400000002', 'BSAD', { KUNNR: 'KLINK' }], ['1400000003', 'BSID', { KUNNR: 'KPLAIN' }],
    ['1400000004', 'BSAD', { KUNNR: '000000ICC9' }], ['1400000005', 'BSID', { KUNNR: 'KTP' }, 'COBK'],
    ['1000000007', 'BSIK', { LIFNR: 'VGRP' }], ['1000000008', 'BSIK', { LIFNR: 'VNO' }], ['1400000006', 'BSID', { KUNNR: 'KGRP' }],
  ];
  for (const [BELNR, table, partner, AWTYP = 'BKPF'] of lines) {
    const document = { BUKRS: 'C1', BELNR, GJAHR: '2025' };
    await src('BKPF', { ...document, AWTYP, WWERT: '20250131' });
    await src(table, { ...document, BUZEI: '001', ...partner });
    await src('BSEG', { ...document, BUZEI: '001', HKONT: '0000400000', SGTXT: `text ${BELNR} one` }, { ...document, BUZEI: '002', SGTXT: `text ${BELNR} two` });
  }
  const elsewhere = { BELNR: '1000000001', BUZEI: '001', SGTXT: 'not of this year or company' };
  await src('BSEG', { ...elsewhere, BUKRS: 'C1', GJAHR: '2024' }, { ...elsewhere, BUKRS: 'C2', GJAHR: '2025' });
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
  assert.equal(PLANNER_VERSION, 6);
  assert.deepEqual(await column(db, 'BSEG_TEXT', load, 'BELNR', 'BUZEI'), ['1000000001', '1000000002', '1000000003', '1400000001', '1400000002', '1400000004']
    .flatMap((belnr) => [`${belnr}/001`, `${belnr}/002`]));
  assert.deepEqual(await column(db, 'BSEG_TEXT', load, 'SGTXT'), (await column(db, 'BSEG_TEXT', load, 'BELNR', 'BUZEI'))
    .map((key) => `text ${key.slice(0, 10)} ${key.endsWith('1') ? 'one' : 'two'}`).sort());
  assert.deepEqual(await column(db, 'CABN', load, 'ATINN', 'ATNAM'), ['0000000001/Z_INTERNAL_VENDOR']);
  assert.deepEqual(await column(db, 'AUSP', load, 'OBJEK', 'ATWRT'), ['VFLAG/Y', 'VGONE/Y', 'VNO/N']);
  assert.deepEqual(await column(db, 'KNA1', load, 'KUNNR'), ['000000ICC9', 'KGRP', 'KLINK', 'KPLAIN', 'KTP']);
  assert.deepEqual([...new Set(await column(db, 'BSEG_TEXT', load, 'BUKRS', 'GJAHR'))], ['C1/2025']);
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
  assert.match(result.problem, /^TCURR: the source has no rows/);
  await nothingCopied(db, result, 'TCURR');
});

test('a source without the translation date stops before anything is copied', async () => {
  const db = await database();
  await db.run('ALTER TABLE SRC_BKPF DROP COLUMN WWERT');
  const result = await loadFromSource(db);
  assert.equal(result.status, 'failed');
  assert.match(result.problem, /BKPF: WWERT/);
  await nothingCopied(db, result, 'BKPF');
});

// Not one slice ran, and the only log row is the refusal's.
async function nothingCopied(db, result, table) {
  const of = async (entity) => db.run(cds.ql.SELECT.from(entity).where({ load_id: result.load_id }));
  assert.equal((await of('jod.load.LoadProgress')).length, 0, 'no slice was copied');
  assert.deepEqual((await of('jod.load.LoadLog')).map((row) => `${row.table_name} ${row.status}`), [`${table} failed`]);
  assert.equal((await of('jod.raw.Loads')).length, 0);
}

test('an optional field the source does not have loads empty and is named in the load log', async () => {
  const db = await database();
  for (const [table, name] of [['BSAK', 'MWST2'], ['LFA1', 'KUNNR'], ['AUSP', 'DATUV'], ['BSEG', 'SGTXT']]) {
    await db.run(`ALTER TABLE SRC_${table} DROP COLUMN ${name}`);
  }
  const result = await loadFromSource(db);
  assert.equal(result.status, 'complete', result.problem);
  const notes = new Map(result.tables.map((t) => [t.table, t.note]));
  for (const [table, name] of [['BSAK', 'MWST2'], ['LFA1', 'KUNNR'], ['AUSP', 'DATUV'], ['BSEG_TEXT', 'SGTXT']]) {
    assert.equal(notes.get(table), `not on the source, loaded empty: ${name}`);
  }
  const texts = await column(db, 'BSEG_TEXT', result.load_id, 'SGTXT');
  assert.ok(texts.length > 0 && texts.every((value) => value === 'null/' || value === 'null' || value === ''), 'rows without text');
});

test('partners known only by a listed account group get line text, and an empty list adds nobody', async () => {
  const db = await database();
  const groupDocuments = async (accountGroups) => {
    const result = await loadFromSource(db, { accountGroups });
    assert.equal(result.status, 'complete', result.problem);
    return [...new Set((await column(db, 'BSEG_TEXT', result.load_id, 'BELNR')))].filter((n) => ['1000000007', '1400000006'].includes(n));
  };
  assert.deepEqual(await groupDocuments(undefined), []);
  assert.deepEqual(await groupDocuments({ supplier: [], customer: [] }), []);
  assert.deepEqual(await groupDocuments({ supplier: [' zg '] }), ['1000000007']);
  assert.deepEqual(await groupDocuments({ customer: ['ZC'] }), ['1400000006']);
  await assert.rejects(loadFromSource(db, { accountGroups: { supplier: ["Z'G"] } }), /Account groups are lists of codes/);
  await assert.rejects(loadFromSource(db, { accountGroups: { customer: 'ZC' } }), /Account groups are lists of codes/);
});

test('the account groups set for the deployment reach the load', async () => {
  const db = await database();
  const env = (cds.env.jod ??= {});
  const before = env.load;
  env.load = { ...before, accountGroups: { supplier: ['ZG'], customer: ['ZC'] } };
  try {
    // As a run does it: the deployment's load settings go to the loader.
    const result = await loadFromSource(db, { ...runConfig().load });
    assert.equal(result.status, 'complete', result.problem);
    const texts = await column(db, 'BSEG_TEXT', result.load_id, 'BELNR');
    assert.ok(texts.includes('1000000007') && texts.includes('1400000006'), 'the partners known by their account group');
  } finally {
    env.load = before;
  }
});

test('a time-sheet document of one company does not take away the text of another company with the same number', async () => {
  const db = await database();
  await put(db, 'SRC_T001', { MANDT: M, BUKRS: 'C2', WAERS: 'EUR', KTOPL: 'P1', RCOMP: 'R2' });
  const same = { MANDT: M, BUKRS: 'C2', BELNR: '1000000001', GJAHR: '2025' };
  await put(db, 'SRC_BKPF', { ...same, AWTYP: 'CATS', WWERT: '20250131' });
  await put(db, 'SRC_BSIK', { ...same, BUZEI: '001', LIFNR: '000000ICC1' });
  const result = await loadFromSource(db);
  assert.equal(result.status, 'complete', result.problem);
  const texts = await column(db, 'BSEG_TEXT', result.load_id, 'BUKRS', 'BELNR', 'BUZEI');
  assert.ok(texts.includes('C1/1000000001/001'));
  assert.deepEqual(texts.filter((key) => key.startsWith('C2/')), []);
});
test('a customer number with other signs than letters and digits is copied, not a reason to stop', async () => {
  const db = await database();
  const number = "K-1/ '%_";
  await db.run('INSERT INTO SRC_KNA1 (MANDT, KUNNR, VBUND, LIFNR) VALUES (?, ?, ?, ?)', [M, number, 'R1', '']);
  await db.run('INSERT INTO SRC_BSID (MANDT, BUKRS, BELNR, GJAHR, BUZEI, KUNNR) VALUES (?, ?, ?, ?, ?, ?)', [M, 'C1', '1400000001', '2025', '009', number]);
  const result = await loadFromSource(db);
  assert.equal(result.status, 'complete', result.problem);
  assert.ok((await column(db, 'KNA1', result.load_id, 'KUNNR')).includes(number));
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
  for (const table of ['PROJ', 'PRPS', 'RPSCO', 'SETHEADER', 'SETHEADERT', 'SETNODE', 'SETLEAF', 'CSKU']) await put(db, `SRC_${table}`, { MANDT: M });
  const asked = [];
  const run = db.run.bind(db);
  db.run = (sql, ...rest) => { if (typeof sql === 'string') asked.push(sql); return run(sql, ...rest); };
  const all = await checkNewTables(db);
  db.run = run;
  assert.equal(asked.length, all.lines.length);
  assert.ok(asked.every((sql) => /^SELECT \w+ AS c FROM \S+ WHERE \w+ = \? LIMIT 1$/.test(sql)), 'one row at most from each table');
  assert.deepEqual(all, { ready: true, lines: ['CABN yes', 'AUSP yes', 'KNA1 yes', 'SKAT yes', 'TCURR yes', 'TCURV yes', 'PROJ yes', 'PRPS yes', 'RPSCO yes', 'SETHEADER yes', 'SETHEADERT yes', 'SETNODE yes', 'SETLEAF yes', 'CSKU yes', 'USR21 yes', 'ADR6 no'] });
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
      address('PC', 'DC', '001', 'c@example.test', 'X', '100'), address('PC', 'DC', '002', ''),
      address('PX', 'DX', '001', 'other.client@example.test', 'X'));
    messages.length = 0;
    assert.deepEqual(await loadCreatorEmails(db, 'made-up-load', ['USER_A', 'USER_B', 'USER_C']), { asked: 3, found: 2 });
    const stored = await db.run(cds.ql.SELECT.from('jod.core.PeopleCreatorEmails').where({ load_id: 'made-up-load' }));
    assert.deepEqual(stored.map((row) => `${row.creator_id} ${row.email}`).sort(), ['USER_A a.standard@example.test', 'USER_B b.first@example.test']);
    assert.deepEqual(messages, ['creator e-mail addresses: asked 3, found 2'], 'the log carries counts only');
  } finally {
    Object.assign(log, { info, warn });
  }
});

test('the People build reads the addresses with the names, and nothing while creator display is off', async () => {
  const db = await database();
  const load_id = 'made-up-load';
  await db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({ load_id, source: 'qas-extract', client: M, loaded_at: new Date().toISOString() }));
  await personTables(db);
  await db.run('CREATE TABLE SRC_V_USR_NAME (MANDT, BNAME, NAME_TEXT)');
  await put(db, 'SRC_USR21', { MANDT: M, BNAME: 'USER_A', PERSNUMBER: 'PA', ADDRNUMBER: 'DA' });
  await put(db, 'SRC_ADR6', { CLIENT: M, PERSNUMBER: 'PA', ADDRNUMBER: 'DA', CONSNUMBER: '001', SMTP_ADDR: 'a@example.test', FLGDEFAULT: 'X' });
  const asked = [];
  const run = db.run.bind(db);
  db.run = (sql, ...rest) => { if (typeof sql === 'string') asked.push(sql); return run(sql, ...rest); };
  const emails = () => run(cds.ql.SELECT.from('jod.core.PeopleCreatorEmails').where({ load_id }));

  // Display off: the build lists no creator.
  assert.deepEqual(await loadCreatorNames(db, load_id), { asked: 0, found: 0 });
  assert.deepEqual(asked, [], 'no SAP relation is read');
  assert.equal((await emails()).length, 0);

  await run(cds.ql.INSERT.into('jod.core.PeopleCreatorGroups').entries(
    { load_id, company_code: 'C1', document_kind: 'PO', currency_code: 'EUR', classification: 'EXTERNAL', creator_id: 'USER_A',
      amount_text: '1.00', documents: 1, basis: 'DOCUMENT', label: 'made up', ruleset: 'made-up' }));
  await loadCreatorNames(db, load_id);
  assert.deepEqual((await emails()).map((row) => row.email), ['a@example.test']);
});

test('a failed address read logs neither a user ID nor a person number', async () => {
  const db = await database();
  const load_id = 'made-up-load';
  await db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({ load_id, source: 'qas-extract', client: M, loaded_at: new Date().toISOString() }));
  await personTables(db);
  await put(db, 'SRC_USR21', { MANDT: M, BNAME: 'USER_A', PERSNUMBER: 'PERSON77', ADDRNUMBER: 'DA' });
  const run = db.run.bind(db);
  db.run = (sql, ...rest) => (String(sql).includes('SRC_ADR6')
    ? Promise.reject(new Error('not allowed for USER_A, person PERSON77')) : run(sql, ...rest));
  const messages = [];
  const log = cds.log('people-emails');
  const { warn } = log;
  log.warn = (message) => messages.push(message);
  try {
    assert.deepEqual(await loadCreatorEmails(db, load_id, ['USER_A']), { asked: 1, found: 0 });
  } finally {
    log.warn = warn;
  }
  assert.equal(messages.length, 1);
  assert.match(messages[0], /not allowed for/);
  assert.doesNotMatch(messages[0], /USER_A|PERSON77/);
});
