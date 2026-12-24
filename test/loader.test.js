import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import cds from '@sap/cds';
import { discardLoad, findResumable, loadFromSource, planSignature, relationFor } from '../load/loader.ts';
import { byWindows, lit, PLANS } from '../load/plan.ts';
import { hanaCase, hanaCaseOn } from './hana-case.js';

const model = await cds.load('db');
const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
db.model = cds.compile.for.nodejs(model);
if (hanaCaseOn) hanaCase(db);   // JOD_TEST_HANA_CASE=1: plain SQL answers in upper-case column names, as HANA does
const { SELECT } = cds.ql;

// A synthetic source: one SRC_<TABLE> relation per RAW table, in the same database, holding SAP-shaped rows for
// two years, two clients and POs that need the older-PO and trimming rules.
const rawTables = Object.keys(db.model.definitions).filter((n) => n.startsWith('jod.raw.') && db.model.definitions[n].kind === 'entity' && n !== 'jod.raw.Loads').map((n) => n.slice(8));
const cols = (table) => Object.keys(db.model.definitions[`jod.raw.${table}`].elements).filter((c) => c !== 'load_id' && c !== 'source');
for (const table of rawTables) {
  await db.run(`DROP TABLE IF EXISTS SRC_${table}`);
  await db.run(`CREATE TABLE SRC_${table} (${cols(table).join(', ')})`);
}
await db.run('ALTER TABLE SRC_BSEG ADD COLUMN SGTXT'); // BSEG_TEXT reads it from BSEG
const put = async (table, ...rows) => {
  for (const row of rows) {
    const names = Object.keys(row);
    await db.run(`INSERT INTO SRC_${table} (${names.join(', ')}) VALUES (${names.map((n) => `'${row[n]}'`).join(', ')})`);
  }
};
const M = '300';
await put('T001', { MANDT: M, BUKRS: 'C1', WAERS: 'EUR', KTOPL: 'P1' }, { MANDT: M, BUKRS: 'C2', WAERS: 'EUR', KTOPL: 'P1' }, { MANDT: '100', BUKRS: 'C9', WAERS: 'EUR' });
await put('TCURX', { CURRKEY: 'EUR', CURRDEC: '2' }, { CURRKEY: 'JPY', CURRDEC: '0' });
await put('TCURR', { MANDT: M, KURST: 'M', FCURR: 'USD', TCURR: 'EUR', GDATU: '79999999' });
await put('TCURF', { MANDT: M, KURST: 'M', FCURR: 'USD', TCURR: 'EUR', GDATU: '79999999' }, { MANDT: '100', KURST: 'M', FCURR: 'USD', TCURR: 'EUR', GDATU: '79999999' });
await put('CABN', { MANDT: M, ATINN: '0000000001', ADZHL: '0000', ATNAM: 'Z_INTERNAL_VENDOR' });
await put('TBSL', { MANDT: M, BSCHL: '31' }, { MANDT: '100', BSCHL: '31' });
await put('T074T', { MANDT: M, SPRAS: 'E', KOART: 'K', SHBKZ: 'F', KTEXT: 'Request F', LTEXT: 'Synthetic vendor down payment request' },
  { MANDT: M, SPRAS: 'E', KOART: 'D', SHBKZ: 'F', KTEXT: 'Request F', LTEXT: 'Synthetic customer down payment request' },
  { MANDT: '100', SPRAS: 'E', KOART: 'K', SHBKZ: 'F', KTEXT: 'Other client', LTEXT: 'Other client' });
await put('T024', { MANDT: M, EKGRP: '001', EKNAM: 'Synthetic Purchasing' }, { MANDT: M, EKGRP: '002', EKNAM: 'Other Purchasing' },
  { MANDT: '100', EKGRP: '001', EKNAM: 'Other client' });
const req = (banfn, bnfpo, erdat, extra = {}) => ({ MANDT: M, BANFN: banfn, BNFPO: bnfpo, ERDAT: erdat, EKGRP: '001',
  PREIS: '12.34', WAERS: 'EUR', BEDAT: erdat, LOEKZ: '', MENGE: '2.000', ...extra });
await put('EBAN', req('1000000001', '00010', '20250115'), req('1000000002', '00010', '20241231'),
  req('1000000003', '00010', '20260101'), req('1000000001', '00010', '20250115', { MANDT: '100' }));
const doc = (bukrs, belnr, gjahr) => ({ MANDT: M, BUKRS: bukrs, BELNR: belnr, GJAHR: gjahr });
await put('BKPF', doc('C1', '1900000001', '2025'), doc('C1', '1900000002', '2025'), doc('C1', '1900000003', '2024'), doc('C2', '1900000001', '2025'), { ...doc('C9', '1900000001', '2025'), MANDT: '100' });
await put('BSEG', { ...doc('C1', '1900000001', '2025'), BUZEI: '001' }, { ...doc('C1', '1900000001', '2025'), BUZEI: '002' }, { ...doc('C1', '1900000002', '2025'), BUZEI: '001' },
  { ...doc('C1', '1900000003', '2024'), BUZEI: '001' }, { ...doc('C2', '1900000001', '2025'), BUZEI: '001' });
await put('RBKP', { MANDT: M, BELNR: '5100000001', GJAHR: '2025', BUKRS: 'C1', LIFNR: 'V1' }, { MANDT: M, BELNR: '5100000002', GJAHR: '2024', BUKRS: 'C1', LIFNR: 'V3' });
await put('RSEG', { MANDT: M, BELNR: '5100000001', GJAHR: '2025', BUZEI: '000001' }, { MANDT: M, BELNR: '5100000002', GJAHR: '2024', BUZEI: '000001' });
await put('RBCO', { MANDT: M, BELNR: '5100000001', GJAHR: '2025', BUZEI: '000001', COBL_NR: '0001' });
await put('BSIK', { ...doc('C1', '1900000001', '2025'), BUZEI: '001', LIFNR: 'V1' });
await put('BSAK', { ...doc('C2', '1900000001', '2025'), BUZEI: '001', LIFNR: 'V2' }, { ...doc('C2', '1900000009', '2024'), BUZEI: '001', LIFNR: 'V4' });
await put('BSID', { ...doc('C1', '1900000001', '2025'), BUZEI: '001', KUNNR: 'CUST1', UMSKZ: 'F' }, { ...doc('C1', '1900000002', '2025'), BUZEI: '001', KUNNR: 'CUST2', UMSKZ: 'M' });
await put('BSAD', { ...doc('C2', '1900000001', '2025'), BUZEI: '001', KUNNR: 'CUST1', UMSKZ: '' }, { ...doc('C1', '1900000002', '2025'), BUZEI: '001', KUNNR: 'CUST3', UMSKZ: 'F' },
  { ...doc('C2', '1900000009', '2024'), BUZEI: '001', KUNNR: 'CUST4', UMSKZ: 'M' });
const move = (mblnr, mjahr, zeile, extra = {}) => ({ MANDT: M, MBLNR: mblnr, MJAHR: mjahr, ZEILE: zeile, EBELN: '4500000001', EBELP: '00010', ZEKKN: '00',
  BWART: '101', SHKZG: 'S', MENGE: '1.000', WAERS: 'EUR', DMBTR: '10.00', SMBLN: '0000000000', SJAHR: '0000', SMBLP: '0000', ...extra });
await put('MSEG', move('4900000001', '2025', '0001'), move('4900000002', '2025', '0001', { EBELN: '4500000004', BWART: '102', SHKZG: 'H' }),
  move('4900000003', '2024', '0001'), move('4900000004', '2026', '0001'),
  move('4900000005', '2025', '0001'), move('4900000006', '2024', '0001'),
  { ...move('4900000001', '2025', '0001'), MANDT: '100' });
const chain = (bukrs, dpcnr, date) => ({ MANDT: M, BUKRS: bukrs, DPCNR: dpcnr, DCPNR: '1', DPNRB: '1', PSTNG_DATE: date });
await put('SAPPCE_TDPC20', chain('C1', 'D1', '20250601'), chain('C1', 'D2', '20241201'));
await put('SAPPCE_TDPC21', { MANDT: M, BUKRS: 'C1', DPCNR: 'D1', DCPNR: '1', DPNRB: '1', DPNRS: '1', AMT_DOCCUR_GROSS: '123.45' },
  { MANDT: M, BUKRS: 'C1', DPCNR: 'D2', DCPNR: '1', DPNRB: '1', DPNRS: '1' });
await put('SAPPCE_TDPC01', { MANDT: M, BUKRS: 'C1', DPCNR: 'D1' }, { MANDT: M, BUKRS: 'C1', DPCNR: 'D2' });
// POs: A (dated 2025), B (older, invoiced in 2025), C (older, only 2024 history), D (2025, other company), E (2023, shares A's number prefix).
const po = (n, bukrs, bedat, lifnr) => ({ MANDT: M, EBELN: n, BUKRS: bukrs, BEDAT: bedat, LIFNR: lifnr });
await put('EKKO', po('4500000001', 'C1', '20250310', 'V1'), po('4500000002', 'C1', '20240910', 'V2'), po('4500000003', 'C1', '20240101', 'V5'),
  po('4500000004', 'C2', '20250505', 'V1'), po('4500000005', 'C1', '20230101', 'V6'));
for (const n of ['4500000001', '4500000002', '4500000003', '4500000004', '4500000005']) {
  await put('EKPO', { MANDT: M, EBELN: n, EBELP: '00010' });
  await put('EKKN', { MANDT: M, EBELN: n, EBELP: '00010', ZEKKN: '01' });
  await put('EKET', { MANDT: M, EBELN: n, EBELP: '00010', ETENR: '0001' });
}
const hist = (n, gjahr, belnr, budat) => ({ MANDT: M, EBELN: n, EBELP: '00010', ZEKKN: '00', VGABE: '1', GJAHR: gjahr, BELNR: belnr, BUZEI: '0001', BUDAT: budat });
await put('EKBE', hist('4500000001', '2025', '5000000001', '20250401'), hist('4500000001', '2025', '5000000002', '20250105'),
  hist('4500000002', '2025', '5000000003', '20250201'), hist('4500000001', '2026', '5000000004', '20260105'), hist('4500000003', '2024', '5000000005', '20240301'),
  hist('4500000004', '2025', '5000000006', '20241231'), hist('4500000004', '2025', '5000000007', '20260105'), hist('4500000004', '2025', '5000000008', '20251231'));
await put('LFA1', ...['V1', 'V2', 'V3', 'V4', 'V5', 'V6'].map((v) => ({ MANDT: M, LIFNR: v, NAME1: v, VBUND: v === 'V1' ? 'R1' : '' })), { MANDT: '100', LIFNR: 'V1', NAME1: 'other client' });

const read = (table, load_id) => db.run(SELECT.from(`jod.raw.${table}`).where({ load_id }));
const keys = async (table, load_id, ...names) => (await read(table, load_id)).map((r) => names.map((n) => r[n]).join('/')).sort();

// A copy of the database handle whose statements can be intercepted, to play out failures the source can cause.
const meddle = (hook) => ({
  model: db.model, run: (...a) => db.run(...a),
  tx: (fn) => db.tx((tx) => fn({ run: (sql, ...rest) => (typeof sql === 'string' && hook(sql)) || tx.run(sql, ...rest) })),
});

test('loads only the year and client, every table, with source and provenance', async () => {
  const result = await loadFromSource(db, { source: 'qas-extract' });
  assert.equal(result.status, 'complete', result.problem);
  const id = result.load_id;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id: id }));
  assert.deepEqual([load.source, load.client], ['qas-extract', '300']);
  assert.deepEqual(await keys('T001', id, 'BUKRS'), ['C1', 'C2']);
  assert.deepEqual(await keys('TCURX', id, 'CURRKEY'), ['EUR', 'JPY']);
  assert.equal((await read('TCURF', id)).length, 1);
  assert.equal((await read('TBSL', id)).length, 1);
  assert.deepEqual(await keys('T074T', id, 'SPRAS', 'KOART', 'SHBKZ'), ['E/D/F', 'E/K/F']);
  assert.deepEqual(await keys('T024', id, 'EKGRP'), ['001', '002']);
  assert.deepEqual(await keys('EBAN', id, 'BANFN', 'BNFPO'), ['1000000001/00010']);
  assert.deepEqual(await keys('BKPF', id, 'BUKRS', 'BELNR'), ['C1/1900000001', 'C1/1900000002', 'C2/1900000001']);
  assert.equal((await read('BSEG', id)).length, 4);
  assert.deepEqual(await keys('RBKP', id, 'BELNR'), ['5100000001']);
  assert.equal((await read('RSEG', id)).length, 1);
  assert.equal((await read('RBCO', id)).length, 1);
  assert.deepEqual(await keys('BSIK', id, 'LIFNR'), ['V1']);
  assert.deepEqual(await keys('BSAK', id, 'LIFNR'), ['V2']);
  assert.deepEqual(await keys('BSID', id, 'KUNNR', 'UMSKZ'), ['CUST1/F', 'CUST2/M']);
  assert.deepEqual(await keys('BSAD', id, 'KUNNR', 'UMSKZ'), ['CUST1/', 'CUST3/F']);
  assert.deepEqual(await keys('MSEG', id, 'MBLNR', 'ZEILE', 'SHKZG'), ['4900000001/0001/S', '4900000002/0001/H', '4900000005/0001/S']);
  // Down-payment chains: only the chain posted in the year, and its follow-on rows by exact key.
  assert.deepEqual(await keys('SAPPCE_TDPC20', id, 'DPCNR'), ['D1']);
  assert.deepEqual(await keys('SAPPCE_TDPC21', id, 'DPCNR'), ['D1']);
  assert.deepEqual(await keys('SAPPCE_TDPC01', id, 'DPCNR'), ['D1']);
  const [segment] = await read('SAPPCE_TDPC21', id);
  assert.equal(segment.AMT_DOCCUR_GROSS, '123.45', 'the loader projects the TDPC21 gross column');
  assert.equal(segment.AMT_DOCCUR_NET, null, 'a missing net stays missing, never 0');
  for (const table of rawTables) assert.ok((await read(table, id)).every((r) => r.source === 'qas-extract'), table);
});

test('EKBE is loaded by its own posting year, and the POs it names come with their items', async () => {
  const id = (await loadFromSource(db)).load_id;
  // Both edges of the year and the middle are covered; 2026 and 2024 history are not.
  assert.deepEqual(await keys('EKBE', id, 'BELNR'), ['5000000001', '5000000002', '5000000003', '5000000006', '5000000007', '5000000008']);
  // A and D are dated in the year, B only appears through its 2025 history; C and E are not part of the year.
  assert.deepEqual(await keys('EKKO', id, 'EBELN'), ['4500000001', '4500000002', '4500000004']);
  for (const table of ['EKPO', 'EKKN', 'EKET']) assert.deepEqual(await keys(table, id, 'EBELN'), ['4500000001', '4500000002', '4500000004'], table);
  assert.deepEqual(await keys('LFA1', id, 'LIFNR'), ['V1', 'V2']);
});

test('the log has one row per table and shows slices, trimmed rows and the source count', async () => {
  const result = await loadFromSource(db);
  const log = await db.run(SELECT.from('jod.load.LoadLog').where({ load_id: result.load_id }));
  assert.equal(log.length, new Set(PLANS.map((p) => p.table)).size);
  const ekpo = log.find((r) => r.table_name === 'EKPO');
  // The prefix slice fetched all five POs' items (one number prefix) and kept the two dated in the year; B is then
  // fetched again by exact key, C and E are never kept.
  assert.deepEqual([ekpo.status, ekpo.trimmed_rows, ekpo.loaded_rows, ekpo.slices], ['ok', 3, 3, 2]);
  assert.ok(log.every((r) => r.status === 'ok' && r.slices >= 1 && r.source_rows >= r.loaded_rows && r.finished_at));
  assert.equal(log.find((r) => r.table_name === 'EKKO').loaded_rows, 3);
});

test('a count that differs from the source fails the load and leaves nothing behind', async () => {
  const lying = meddle((sql) => (sql.startsWith('SELECT COUNT(*) AS n FROM SRC_BSEG') ? Promise.resolve([{ n: 99 }]) : undefined));
  const result = await loadFromSource(lying);
  assert.equal(result.status, 'failed');
  assert.match(result.problem, /^BSEG: Count differs for BSEG .*source 99, loaded \d/);
  assert.equal((await db.run(SELECT.from('jod.raw.Loads').where({ load_id: result.load_id }))).length, 0);
  for (const table of rawTables) assert.equal((await read(table, result.load_id)).length, 0, table);
  const log = await db.run(SELECT.from('jod.load.LoadLog').where({ load_id: result.load_id }));
  assert.equal(log.find((r) => r.table_name === 'BSEG').status, 'failed');
  assert.ok(!log.some((r) => r.table_name === 'EKBE'), 'later tables are not started');
});

test('a slice the agent cannot hold is cut smaller and the result is the same', async () => {
  const plain = await loadFromSource(db);
  let refused = 0;
  const oom = () => { refused += 1; return Promise.reject(new Error('No more memory available to add rows to an internal table')); };
  const tight = meddle((sql) => {
    if (sql.startsWith('INSERT INTO jod_raw_EKPO') && sql.includes("LIKE '4500000%'")) return oom();
    if (sql.startsWith('INSERT INTO jod_raw_EKBE') && sql.includes("BETWEEN '20250101' AND '20250107'")) return oom();
    return undefined;
  });
  const result = await loadFromSource(tight, { windowDays: 7 });
  assert.equal(result.status, 'complete', result.problem);
  assert.equal(refused, 2);
  for (const table of ['EKPO', 'EKBE']) assert.deepEqual(await keys(table, result.load_id, 'EBELN', 'BELNR'), await keys(table, plain.load_id, 'EBELN', 'BELNR'), table);
  const log = await db.run(SELECT.from('jod.load.LoadLog').where({ load_id: result.load_id, table_name: 'EKPO' }));
  assert.match(log[0].note, /^cut EBELN 4500000 into/);
});

test('another kind of failure is tried once more, then the load is removed', async () => {
  let tries = 0;
  const flaky = meddle((sql) => (sql.startsWith('INSERT INTO jod_raw_T001') && tries++ < 1 ? Promise.reject(new Error('connection lost')) : undefined));
  assert.equal((await loadFromSource(flaky)).status, 'complete');
  const down = meddle((sql) => (sql.startsWith('INSERT INTO jod_raw_RSEG') ? Promise.reject(new Error('connection lost')) : undefined));
  const result = await loadFromSource(down, { attempts: 3 });
  assert.equal(result.status, 'failed');
  assert.equal(result.tables.find((t) => t.table === 'RSEG').retries, 3);
  for (const table of rawTables) assert.equal((await read(table, result.load_id)).length, 0, table);
});

test('the loader refuses what it must never do', async () => {
  await assert.rejects(loadFromSource(db, { source: 'synthetic' }), /never synthetic/);
  await assert.rejects(loadFromSource(db, { countCheck: false }), /cannot be switched off/);
  await assert.rejects(loadFromSource(db, { year: '25' }), /four digits/);
  assert.throws(() => relationFor('EKPO', { EKPO: 'X; DROP TABLE Y' }), /plain name/);
  assert.equal(relationFor('SAPPCE_TDPC20'), 'SRC_SAPPCE_TDPC20');
  assert.equal(relationFor('EKPO', { EKPO: '"JOD_PILOT"."EKPO"' }), '"JOD_PILOT"."EKPO"');
  assert.equal(relationFor('EKPO', {}, 'JOD_PILOT'), '"JOD_PILOT"."EKPO"');
  assert.throws(() => relationFor('EKPO', {}, 'X"; DROP'), /plain name/);
  assert.throws(() => lit("1' OR '1'='1"), /plain letters and digits/);
  await assert.rejects(discardLoad(db, "x' OR 1=1 --"), /Not a load id/);
});

test('every table in RAW has a plan, and the windows cover each day of the year once', async () => {
  const planned = new Set(PLANS.map((p) => p.table));
  assert.deepEqual([...planned].sort(), [...rawTables].sort());
  const slices = await byWindows('BUDAT', () => 'MANDT = 300')({ year: '2024', windowDays: 7 });
  assert.equal(slices.length, 2 + 53);
  const covered = slices.filter((s) => s.where.includes('BETWEEN'));
  assert.match(covered[0].where, /BETWEEN '20240101' AND '20240107'/);
  assert.match(covered.at(-1).where, /BETWEEN '20241230' AND '20241231'/);
  const children = await covered[0].split();
  assert.deepEqual(children.map((s) => s.where.slice(-31)), ["'20240101' AND '20240104'", "'20240105' AND '20240107'"].map((t) => `BETWEEN ${t}`.slice(-31)));
  const eban = await PLANS.find((p) => p.table === 'EBAN').slices({ year: '2025', client: '300', windowDays: 7 });
  assert.equal(eban.length, 53);
  assert.ok(eban.every((s) => s.where.startsWith("MANDT = '300' AND ERDAT ")));
  assert.ok(eban.every((s) => s.where.includes("ERDAT BETWEEN '20250101' AND '20251231'")));
  assert.ok(eban.find((s) => s.where.includes("ERDAT BETWEEN '20250101' AND '20250107'")));
  assert.ok(!eban.some((s) => s.label.includes('before') || s.label.includes('after')), 'no empty outside-year slices');
  const t024 = await PLANS.find((p) => p.table === 'T024').slices({ client: '300' });
  assert.deepEqual(t024.map((s) => [s.label, s.where]), [['whole table', "MANDT = '300'"]]);
});

test('each table has its own finish time and seconds, not the end of the whole load', async () => {
  // LFA1 is the last table; hold its inserts back so the load takes a while after every other table is done.
  const slow = {
    model: db.model, run: (...a) => db.run(...a),
    tx: (fn) => db.tx((tx) => fn({ run: async (sql, ...rest) => {
      if (typeof sql === 'string' && sql.startsWith('INSERT INTO jod_raw_LFA1')) await sleep(1500);
      return tx.run(sql, ...rest);
    } })),
  };
  const result = await loadFromSource(slow);
  assert.equal(result.status, 'complete', result.problem);
  const log = Object.fromEntries((await db.run(SELECT.from('jod.load.LoadLog').where({ load_id: result.load_id }))).map((r) => [r.table_name, r]));
  assert.ok(log.LFA1.seconds >= 1.4, `LFA1 took ${log.LFA1.seconds}`);
  assert.ok(log.T001.seconds < 1, `T001 took ${log.T001.seconds}`);
  assert.ok(new Date(log.T001.finished_at) < new Date(log.LFA1.finished_at) - 1000, 'T001 finished well before LFA1');
  for (const row of Object.values(log)) assert.ok(new Date(row.started_at) <= new Date(row.finished_at), row.table_name);
  // A table with two plans (EKKO) spans both of them.
  assert.ok(new Date(log.EKKO.finished_at) >= new Date(log.EKKO.started_at));
});

test('a plan that cannot find its keys fails the load with a log row instead of losing the evidence', async () => {
  const broken = [{ table: 'T001', slices: async () => { throw new Error('keys unreadable'); } }];
  const result = await loadFromSource(db, { plans: broken });
  assert.equal(result.status, 'failed');
  assert.match(result.problem, /^T001: keys unreadable/);
  const [row] = await db.run(SELECT.from('jod.load.LoadLog').where({ load_id: result.load_id }));
  assert.deepEqual([row.table_name, row.status], ['T001', 'failed']);
});

test('a database that answers plain SQL with upper-case column names (HANA) loads exactly the same rows', async () => {
  // HANA returns K0, K, G, V for `AS k0` etc.; SQLite returns them as written. The planner must not depend on the case.
  const original = db.run.bind(db);
  const upper = (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k.toUpperCase(), v]));
  db.run = async (...args) => {
    const rows = await original(...args);
    return typeof args[0] === 'string' && /^SELECT /.test(args[0]) && Array.isArray(rows) ? rows.map(upper) : rows;
  };
  let result;
  try {
    result = await loadFromSource(db, { source: 'qas-extract' });
  } finally {
    db.run = original;
  }
  assert.equal(result.status, 'complete', result.problem);
  const id = result.load_id;
  assert.deepEqual(await keys('BKPF', id, 'BUKRS', 'BELNR'), ['C1/1900000001', 'C1/1900000002', 'C2/1900000001']);
  assert.equal((await read('BSEG', id)).length, 4);
  assert.deepEqual(await keys('BSAK', id, 'LIFNR'), ['V2']);
  assert.ok(result.tables.every((t) => t.status === 'ok'));
});

test('a read that comes back without the key column stops the load instead of slicing on the text "undefined"', async () => {
  // This is what the first HANA run did: every key-driven table was cut by `BUKRS = 'undefined'`, loaded 0 rows and still passed 0 = 0.
  const original = db.run.bind(db);
  db.run = async (...args) => {
    const rows = await original(...args);
    return typeof args[0] === 'string' && /^SELECT DISTINCT /.test(args[0]) && Array.isArray(rows)
      ? rows.map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k.toLowerCase() === 'k0' ? 'renamed' : k, v])))
      : rows;
  };
  let result;
  try {
    result = await loadFromSource(db, { source: 'qas-extract' });
  } finally {
    db.run = original;
  }
  assert.equal(result.status, 'failed');
  assert.match(result.problem, /without column k0/);
  assert.equal((await read('BKPF', result.load_id)).length, 0, 'a failed load leaves nothing behind');
});

test('a key-driven table that loads nothing although its parent has rows fails the load', async () => {
  const plans = PLANS.map((plan) => (plan.table === 'BSEG' ? { ...plan, slices: async () => [{ label: 'matches nothing', where: "MANDT = '999'" }] } : plan));
  const result = await loadFromSource(db, { source: 'qas-extract', plans });
  assert.equal(result.status, 'failed');
  assert.match(result.problem, /BSEG: loaded no rows although BKPF has rows/);
});

test('a key list of tens of thousands of values is cut into IN lists in well under a second (no quadratic copying)', async () => {
  // The first HANA run was killed out of memory (exit 137) while cutting the 60,000-odd PO numbers of EKBE into slices.
  const { byList } = await import('../load/plan.ts');
  const many = Array.from({ length: 80_000 }, (_, i) => ({ v: String(4500000000 + i) }));
  const slices = byList({ col: 'EBELN', sources: [{ table: 'EKBE' }] }, () => "MANDT = '300'");
  const started = Date.now();
  const out = await slices({ load_id: 'x', client: '300', year: '2025', listSize: 200, windowDays: 7, read: async () => many });
  assert.equal(out.length, 400);
  assert.ok(Date.now() - started < 1500, `took ${Date.now() - started} ms`);
  assert.match(out[0].where, /EBELN IN \('4500000000', '4500000001'/);
});

test('a key list drops repeated values and asks SQL for DISTINCT ones (a chain has several TDPC20 rows)', async () => {
  const { byList } = await import('../load/plan.ts');
  let sql = '';
  const rows = ['D1', 'D1', 'D1', 'D2', 'D2', 'D3'].map((v) => ({ g: 'C1', v }));
  const out = await byList({ col: 'DPCNR', by: 'BUKRS', sources: [{ table: 'SAPPCE_TDPC20' }] }, () => "MANDT = '300'")(
    { load_id: 'x', client: '300', year: '2025', listSize: 2, windowDays: 7, read: async (text) => { sql = text; return rows; } });
  assert.match(sql, /^SELECT DISTINCT /);
  assert.deepEqual(out.map((s) => s.label), ['BUKRS C1, DPCNR D1..D2', 'BUKRS C1, DPCNR D3..D3']);
});

test('chains with several TDPC20 rows load once each when the chain list is cut into small IN lists', async () => {
  // The first canary on jod-dev failed here: the list held every chain once per TDPC20 row, so a chain sat in two neighbouring lists,
  // its TDPC21 rows were inserted twice and the RAW key refused the second insert. The shared source has one row per chain, which hid it.
  const chains = ['E1', 'E2', 'E3', 'E4', 'E5'];
  for (const d of chains) {
    for (const n of ['1', '2', '3']) {
      await put('SAPPCE_TDPC20', { ...chain('C1', d, '20250701'), DCPNR: n });
      await put('SAPPCE_TDPC21', { MANDT: M, BUKRS: 'C1', DPCNR: d, DCPNR: n, DPNRB: '1', DPNRS: '1' });
    }
    await put('SAPPCE_TDPC01', { MANDT: M, BUKRS: 'C1', DPCNR: d });
  }
  let result;
  try {
    result = await loadFromSource(db, { source: 'qas-extract', listSize: 2 });
    assert.equal(result.status, 'complete', result.problem);
    assert.equal((await keys('SAPPCE_TDPC21', result.load_id, 'DPCNR')).length, 16, 'D1 plus 5 chains of 3 rows, each once');
    assert.equal((await keys('SAPPCE_TDPC01', result.load_id, 'DPCNR')).length, 6, 'D1 plus 5 chain heads, each once');
  } finally {
    for (const table of ['SAPPCE_TDPC20', 'SAPPCE_TDPC21', 'SAPPCE_TDPC01']) await db.run(`DELETE FROM SRC_${table} WHERE DPCNR IN (${chains.map((d) => `'${d}'`).join(', ')})`);
    if (result) await discardLoad(db, result.load_id);
  }
});

// A source relation without RAW columns fails before any slice of that table is loaded, naming every missing column.
test('a source missing entity columns is refused before any rows are inserted', async () => {
  await db.run('DROP TABLE SRC_T074T');
  await db.run(`CREATE TABLE SRC_T074T (${cols('T074T').filter((c) => c !== 'KTEXT' && c !== 'LTEXT').join(', ')})`);
  await put('T074T', { MANDT: M, SPRAS: 'E', KOART: 'K', SHBKZ: 'F' });
  let result;
  try {
    result = await loadFromSource(db, { source: 'qas-extract' });
  } finally {
    await db.run('DROP TABLE SRC_T074T');
    await db.run(`CREATE TABLE SRC_T074T (${cols('T074T').join(', ')})`);
    await put('T074T', { MANDT: M, SPRAS: 'E', KOART: 'K', SHBKZ: 'F', KTEXT: 'Request F', LTEXT: 'Synthetic vendor down payment request' },
      { MANDT: M, SPRAS: 'E', KOART: 'D', SHBKZ: 'F', KTEXT: 'Request F', LTEXT: 'Synthetic customer down payment request' },
      { MANDT: '100', SPRAS: 'E', KOART: 'K', SHBKZ: 'F', KTEXT: 'Other client', LTEXT: 'Other client' });
  }
  assert.equal(result.status, 'failed');
  assert.equal(result.problem, 'Column check failed - fix db/raw.cds before loading:\n  T074T: KTEXT, LTEXT');
  assert.equal((await read('T074T', result.load_id)).length, 0, 'the RAW table is empty');
  assert.equal((await db.run(SELECT.from('jod.raw.Loads').where({ load_id: result.load_id }))).length, 0, 'no load is registered');
});

// Every bad table is reported in the one up-front refusal, and no table is loaded first.
test('missing columns in two tables are reported together before any table loads', async () => {
  await db.run('DROP TABLE SRC_T074T');
  await db.run(`CREATE TABLE SRC_T074T (${cols('T074T').filter((c) => c !== 'KTEXT' && c !== 'LTEXT').join(', ')})`);
  await put('T074T', { MANDT: M, SPRAS: 'E', KOART: 'K', SHBKZ: 'F' });
  await db.run('DROP TABLE SRC_TBSL');
  await db.run(`CREATE TABLE SRC_TBSL (${cols('TBSL').filter((c) => c !== 'KOART' && c !== 'XZAHL').join(', ')})`);
  await put('TBSL', { MANDT: M, BSCHL: '31' });
  let result;
  try {
    result = await loadFromSource(db, { source: 'qas-extract' });
  } finally {
    await db.run('DROP TABLE SRC_T074T');
    await db.run(`CREATE TABLE SRC_T074T (${cols('T074T').join(', ')})`);
    await put('T074T', { MANDT: M, SPRAS: 'E', KOART: 'K', SHBKZ: 'F', KTEXT: 'Request F', LTEXT: 'Synthetic vendor down payment request' },
      { MANDT: M, SPRAS: 'E', KOART: 'D', SHBKZ: 'F', KTEXT: 'Request F', LTEXT: 'Synthetic customer down payment request' },
      { MANDT: '100', SPRAS: 'E', KOART: 'K', SHBKZ: 'F', KTEXT: 'Other client', LTEXT: 'Other client' });
    await db.run('DROP TABLE SRC_TBSL');
    await db.run(`CREATE TABLE SRC_TBSL (${cols('TBSL').join(', ')})`);
    await put('TBSL', { MANDT: M, BSCHL: '31' }, { MANDT: '100', BSCHL: '31' });
  }
  assert.equal(result.status, 'failed');
  assert.equal(result.problem, 'Column check failed - fix db/raw.cds before loading:\n  T074T: KTEXT, LTEXT\n  TBSL: KOART, XZAHL');
  for (const table of rawTables) assert.equal((await read(table, result.load_id)).length, 0, `${table} is empty`);
  assert.equal((await db.run(SELECT.from('jod.raw.Loads').where({ load_id: result.load_id }))).length, 0, 'no load is registered');
});

// A relation that cannot be probed at all is reported with the missing columns of every other table.
test('a missing relation and missing columns are both named in the one refusal', async () => {
  await db.run('DROP TABLE SRC_T074T');
  await db.run(`CREATE TABLE SRC_T074T (${cols('T074T').filter((c) => c !== 'KTEXT' && c !== 'LTEXT').join(', ')})`);
  await put('T074T', { MANDT: M, SPRAS: 'E', KOART: 'K', SHBKZ: 'F' });
  await db.run('DROP TABLE SRC_TBSL');
  let result;
  try {
    result = await loadFromSource(db, { source: 'qas-extract' });
  } finally {
    await db.run('DROP TABLE SRC_T074T');
    await db.run(`CREATE TABLE SRC_T074T (${cols('T074T').join(', ')})`);
    await put('T074T', { MANDT: M, SPRAS: 'E', KOART: 'K', SHBKZ: 'F', KTEXT: 'Request F', LTEXT: 'Synthetic vendor down payment request' },
      { MANDT: M, SPRAS: 'E', KOART: 'D', SHBKZ: 'F', KTEXT: 'Request F', LTEXT: 'Synthetic customer down payment request' },
      { MANDT: '100', SPRAS: 'E', KOART: 'K', SHBKZ: 'F', KTEXT: 'Other client', LTEXT: 'Other client' });
    await db.run('DROP TABLE IF EXISTS SRC_TBSL');
    await db.run(`CREATE TABLE SRC_TBSL (${cols('TBSL').join(', ')})`);
    await put('TBSL', { MANDT: M, BSCHL: '31' }, { MANDT: '100', BSCHL: '31' });
  }
  assert.equal(result.status, 'failed');
  assert.equal(result.problem, 'Column check failed - fix db/raw.cds before loading:\n  T074T: KTEXT, LTEXT\n  TBSL: no such table: SRC_TBSL in: SELECT * FROM SRC_TBSL LIMIT 1');
  for (const table of rawTables) assert.equal((await read(table, result.load_id)).length, 0, `${table} is empty`);
  assert.equal((await db.run(SELECT.from('jod.raw.Loads').where({ load_id: result.load_id }))).length, 0, 'no load is registered');
});

// An empty source has no row keys, so each expected column is probed and every missing one is named.
test('an empty source missing entity columns is refused naming every missing column', async () => {
  await db.run('DROP TABLE SRC_TBSL');
  await db.run(`CREATE TABLE SRC_TBSL (${cols('TBSL').filter((c) => c !== 'KOART' && c !== 'XZAHL').join(', ')})`);
  let result;
  try {
    result = await loadFromSource(db, { source: 'qas-extract' });
  } finally {
    await db.run('DROP TABLE SRC_TBSL');
    await db.run(`CREATE TABLE SRC_TBSL (${cols('TBSL').join(', ')})`);
    await put('TBSL', { MANDT: M, BSCHL: '31' }, { MANDT: '100', BSCHL: '31' });
  }
  assert.equal(result.status, 'failed');
  assert.equal(result.problem, 'Column check failed - fix db/raw.cds before loading:\n  TBSL: KOART, XZAHL');
  assert.equal((await read('TBSL', result.load_id)).length, 0, 'the RAW table is empty');
  assert.equal((await db.run(SELECT.from('jod.raw.Loads').where({ load_id: result.load_id }))).length, 0, 'no load is registered');
});

// Some drivers omit NULL-valued columns from a row's keys; the empty probe must still see the column exists.
test('a NULL-valued column in the first row is not reported missing', async () => {
  await db.run('DROP TABLE SRC_TCURX');
  await db.run(`CREATE TABLE SRC_TCURX (${cols('TCURX').join(', ')})`);
  await db.run("INSERT INTO SRC_TCURX (CURRKEY, CURRDEC) VALUES ('EUR', NULL)");
  const noNullKeys = {
    model: db.model,
    run: async (...args) => {
      const rows = await db.run(...args);
      return typeof args[0] === 'string' && args[0].startsWith('SELECT * FROM SRC_TCURX')
        ? rows.map((row) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null)))
        : rows;
    },
    tx: (fn) => db.tx((tx) => fn(tx)),
  };
  let result;
  try {
    result = await loadFromSource(noNullKeys, { source: 'qas-extract' });
  } finally {
    await db.run('DROP TABLE SRC_TCURX');
    await db.run(`CREATE TABLE SRC_TCURX (${cols('TCURX').join(', ')})`);
    await put('TCURX', { CURRKEY: 'EUR', CURRDEC: '2' }, { CURRKEY: 'JPY', CURRDEC: '0' });
  }
  assert.equal(result.status, 'complete', result.problem);
  assert.deepEqual(await keys('TCURX', result.load_id, 'CURRKEY'), ['EUR']);
  assert.equal((await read('TCURX', result.load_id))[0].CURRDEC, null);
});

test('a canary loads one company, keeps nothing and registers no load', async () => {
  const result = await loadFromSource(db, { source: 'qas-extract', canaryCompany: 'C1' });
  assert.equal(result.status, 'complete', result.problem);
  assert.equal(result.canary, true);
  const bkpf = result.tables.find((t) => t.table === 'BKPF');
  assert.equal(bkpf.loaded_rows, 2, 'only the two FY2025 documents of C1 (C2 and the 2024 document are not read)');
  assert.ok(result.tables.find((t) => t.table === 'T001').loaded_rows >= 1);
  for (const table of rawTables) assert.equal((await read(table, result.load_id)).length, 0, `${table} rows are discarded`);
  assert.equal((await db.run(SELECT.from('jod.raw.Loads').where({ load_id: result.load_id }))).length, 0, 'never registered, so no build can use it');
  const [header] = await db.run(SELECT.from('jod.load.LoadHeader').where({ load_id: result.load_id }));
  assert.equal(header.state, 'discarded');
});

test('a canary for a company that is not in T001 fails, and a bad company code is refused', async () => {
  const unknown = await loadFromSource(db, { source: 'qas-extract', canaryCompany: 'ZZ' });
  assert.equal(unknown.status, 'failed');
  assert.match(unknown.problem, /Canary company ZZ is not in T001/);
  await assert.rejects(loadFromSource(db, { source: 'qas-extract', canaryCompany: "C1' OR '1'='1" }), /canary names one company code/);
});

test('a load header with the old planner signature is not resumable', async () => {
  let slices = 0;
  const cut = await loadFromSource(db, { source: 'qas-extract', shouldStop: () => ++slices > 2 });
  assert.equal(cut.status, 'failed');
  const where = { year: '2025', client: '300', source: 'qas-extract' };
  assert.equal(await findResumable(db, where), cut.load_id, 'current signature is resumable');
  const [header] = await db.run(SELECT.from('jod.load.LoadHeader').where({ load_id: cut.load_id }));
  assert.equal(header.plan, planSignature(PLANS));
  const oldPlan = createHash('sha256').update(`planner 2: ${PLANS.map((p) => p.table).join(',')}`).digest('hex').slice(0, 16);
  assert.notEqual(oldPlan, header.plan, 'the planner version bump changed the signature');
  await db.run(cds.ql.UPDATE('jod.load.LoadHeader').set({ plan: oldPlan }).where({ load_id: cut.load_id }));
  assert.equal(await findResumable(db, where), null, 'a net-only planner 2 header is not resumed as gross-capable');
  await discardLoad(db, cut.load_id);
  await db.run(cds.ql.UPDATE('jod.load.LoadHeader').set({ state: 'discarded' }).where({ load_id: cut.load_id }));
});

test('a canary cut off part-way is never resumable and its rows are removed at start-up', async () => {
  const { findResumable } = await import('../load/loader.ts');
  const { discardOrphanLoads } = await import('../load/run-now.ts');
  let slices = 0;
  const cut = await loadFromSource(db, { source: 'qas-extract', canaryCompany: 'C1', shouldStop: () => ++slices > 6 });
  assert.equal(cut.status, 'failed');
  assert.notEqual(await findResumable(db, { year: '2025', client: '300', source: 'qas-extract' }), cut.load_id);
  // A kill leaves the header `loading` and the rows in place; the next start removes them.
  await db.run(cds.ql.UPDATE('jod.load.LoadHeader').set({ state: 'loading' }).where({ load_id: cut.load_id }));
  assert.ok((await read('T001', cut.load_id)).length > 0, 'a lock-lost load leaves its rows');
  assert.ok((await discardOrphanLoads(db)).includes(cut.load_id));
  assert.equal((await read('T001', cut.load_id)).length, 0);
});
