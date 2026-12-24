// `history` of the drill-down (docs/drill-down-pilot-contract.md, sections 4.3, 5 and 8): the receipts and invoices of
// one line as SAP posted them, signed once, in posting order, in pages that neither repeat nor skip a record, and the
// same checks as the list. Synthetic data only.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';
import cds from '@sap/cds';
import { forgetProofs } from '../srv/open-commitment-detail-check.ts';
import { ORDERS, published } from './detail-fixture.js';
import { grant, startServer } from './server.js';

const { SELECT, INSERT, DELETE } = cds.ql;

async function server(t) {
  forgetProofs();
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001', 'S002');
  const load = await published(ORDERS, app.db);
  const version = load.clicked.open.version;
  const post = (over = {}) => app.call('viewer', 'open-commitment-detail/history', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ companies: 'all', company_code: 'S001', basis: 'DOCUMENT', currency: 'USD', category: 'PO',
      expected_version: version, expected_detail_version: version, document_key: 'A', line_key: '00010', ...over }) });
  const history = async (over) => {
    const answer = await post(over);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body;
  };
  // Records that change no open amount (nothing posted), so the line stays as proven.
  let number = 0;
  const record = (more = {}) => {
    number += 1;
    return { load_id: load.load_id, source: 'synthetic', MANDT: '300', EBELN: 'A', EBELP: '00010', ZEKKN: '00',
      VGABE: '1', GJAHR: '2025', BELNR: String(5_000_000_000 + number), BUZEI: '0001', BUDAT: '20251201', SHKZG: 'S',
      WAERS: 'USD', WRBTR: '0', DMBTR: '0', HSWAE: 'GBP', BPMNG: '0', MENGE: '0', ...more };
  };
  const posted = (rows) => app.db.run(INSERT.into('jod.raw.EKBE').entries(rows));
  return { app, load, version, post, history, record, posted };
}

test('a line with no receipt or invoice has none to show', async (t) => {
  const { history, version } = await server(t);
  const body = await history();
  assert.deepEqual([body.state, body.version, body.total_rows, body.filtered_rows, body.rows, body.next_marker,
    body.fiscal_years], ['NO_ROWS', version, 0, 0, [], null, ['2025']]);
});

test('values are as posted, at the currency\'s places, signed once, and never a zero where none is held', async (t) => {
  const { history, record, posted } = await server(t);
  await posted([
    // A receipt and its reversal: the open amount does not move, because nothing is invoiced.
    record({ BUDAT: '20251103', WRBTR: '12.5', DMBTR: '25', BPMNG: '1', MENGE: '1' }),
    record({ BUDAT: '20251104', SHKZG: 'H', WRBTR: '12.5', DMBTR: '25', BPMNG: '1', MENGE: '1' }),
    // Posted in a currency of no places, held by SAP with two.
    record({ BUDAT: '20251105', WAERS: 'JPY', WRBTR: '8' }),
    record({ BUDAT: '20251106', WRBTR: null, DMBTR: '3' }),
    record({ BUDAT: '20251107', WAERS: '', HSWAE: 'GBP', DMBTR: '4' }),
    record({ BUDAT: null }),
    // Not a receipt or an invoice.
    record({ VGABE: '3', WRBTR: '99' }),
  ]);
  const body = await history();
  assert.equal(body.state, 'READY');
  assert.deepEqual([body.total_rows, body.filtered_rows], [6, 6]);
  assert.deepEqual(body.rows.map((row) => [row.posting_date, row.value_document, row.value_local]), [
    [null, '0.00', '0.00'], ['2025-11-03', '12.50', '25.00'], ['2025-11-04', '-12.50', '-25.00'],
    ['2025-11-05', '800', '0.00'], ['2025-11-06', null, '3.00'], ['2025-11-07', null, '4.00']]);
  assert.deepEqual(Object.keys(body.rows[1]), ['type', 'posting_date', 'fiscal_year', 'document_number',
    'currency_document', 'value_document', 'currency_local', 'value_local']);
});

test('the type narrows the records, and every page follows on without repeating or skipping one', async (t) => {
  const { history, record, posted } = await server(t);
  // Sixty records with many equal dates, numbers and items.
  const rows = Array.from({ length: 60 }, (_, i) => record({ VGABE: i % 3 ? '1' : '2', BUDAT: `202512${String(1 + (i % 4)).padStart(2, '0')}`,
    BELNR: String(5_000_000_000 + Math.floor(i / 5)), BUZEI: String((i % 5) + 1).padStart(4, '0') }));
  await posted(rows);
  const all = async (over = {}) => {
    const pages = [await history({ top: 25, ...over })];
    while (pages.at(-1).next_marker && pages.length < 10) {
      pages.push(await history({ top: 25, ...over, marker: pages.at(-1).next_marker }));
    }
    return pages;
  };
  const key = (row) => [row.posting_date.replaceAll('-', ''), row.type, row.fiscal_year, row.document_number];
  const sorted = (list) => [...list].sort((a, b) => [a.BUDAT, a.VGABE, a.GJAHR, a.BELNR, a.BUZEI].join()
    .localeCompare([b.BUDAT, b.VGABE, b.GJAHR, b.BELNR, b.BUZEI].join()));
  const pages = await all();
  assert.deepEqual(pages.map((page) => page.rows.length), [25, 25, 10]);
  assert.deepEqual(pages.flatMap((page) => page.rows).map(key),
    sorted(rows).map((row) => [row.BUDAT, row.VGABE, row.GJAHR, row.BELNR]));
  for (const type of ['1', '2']) {
    const typed = await all({ type });
    const expected = sorted(rows.filter((row) => row.VGABE === type));
    assert.deepEqual(typed.flatMap((page) => page.rows).map(key),
      expected.map((row) => [row.BUDAT, row.VGABE, row.GJAHR, row.BELNR]), type);
    assert.deepEqual([typed[0].total_rows, typed[0].filtered_rows], [60, expected.length], type);
  }
});

test('a history marker continues only the same line, type and page size, and is no list marker', async (t) => {
  const { post, history, record, posted, version } = await server(t);
  await posted(Array.from({ length: 30 }, () => record()));
  const marker = (await history({ top: 25 })).next_marker;
  assert.equal((await history({ top: 25, marker })).rows.length, 5);
  const status = async (over) => (await post({ top: 25, marker, ...over })).status;
  for (const over of [{ type: '1' }, { top: 50 }, { document_key: 'B' }, { basis: 'LOCAL', currency: 'GBP' },
    { companies: 'S001' }]) {
    assert.equal(await status(over), 400, JSON.stringify(over));
  }
  const read = JSON.parse(Buffer.from(marker, 'base64url').toString('utf8'));
  const written = (changed) => Buffer.from(JSON.stringify({ ...read, ...changed })).toString('base64url');
  for (const changed of [{ k: 'explore' }, { at: read.at.slice(1) }, { at: [20251201, ...read.at.slice(1)] }]) {
    assert.equal((await post({ top: 25, marker: written(changed) })).status, 400, JSON.stringify(changed));
  }
  assert.equal((await post({ top: 25, marker: written({ v: [version, version + 1] }) })).status, 409);
});

test('each request makes the checks itself, and nothing of another line is read or shown', async (t) => {
  const { post, history, app, load, version } = await server(t);
  assert.equal((await history()).state, 'NO_ROWS');
  const read = [];
  app.db.before('READ', 'jod.raw.EKBE', () => { read.push('EKBE'); });
  for (const over of [{ document_key: 'Z' }, { document_key: 'G' }, { document_key: 'E' }]) {
    assert.equal((await post(over)).status, 404, JSON.stringify(over));
  }
  assert.deepEqual(read, []);
  for (const over of [{ type: '3' }, { top: 10 }, { marker: '%' }, { document_key: undefined }, { sort: 'BUDAT' },
    { expected_detail_version: undefined }]) {
    assert.equal((await post(over)).status, 400, JSON.stringify(over));
  }
  assert.equal((await post({ company_code: 'S009' })).status, 403);
  assert.equal((await post({ expected_version: version + 1 })).status, 409);
  await load.line('A', { bucket: '31-60' });
  const waiting = await history();
  assert.deepEqual([waiting.state, waiting.rows ?? [], waiting.total_rows ?? null], ['WAITING', [], null]);
  await load.line('A', { bucket: '0-30' });
  await app.db.run(DELETE.from('jod.raw.EKKO').where({ load_id: load.load_id, EBELN: 'A' }));
  assert.equal((await history()).state, 'WAITING', 'the order is gone');
});

test('each answer leaves one audit row with names only', async (t) => {
  const { history, app, version } = await server(t);
  await history({ type: '2' });
  const rows = await app.db.run(SELECT.from('jod.audit.Events').where({ subject: 'OpenCommitmentDetailService.history' }));
  assert.equal(rows.length, 1);
  assert.deepEqual(JSON.parse(rows[0].filter), { companies: ['S001', 'S002'], company_code: 'S001', version,
    detail_version: version, filters: ['type'] });
});

test('a proof lost while the audit row is being written sends no record', async (t) => {
  const { history, record, posted, app } = await server(t);
  await posted([record(), record()]);
  assert.equal((await history()).rows.length, 2);
  app.db.before('CREATE', 'jod.audit.Events', () => forgetProofs());
  const body = await history();
  assert.deepEqual([body.state, 'rows' in body, 'total_rows' in body], ['WAITING', false, false]);
});
