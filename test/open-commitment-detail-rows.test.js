// The first page of order lines that `explore` of the drill-down gives (docs/drill-down-pilot-contract.md, sections 4.2
// and 5): the published open amount beside the ledger's amounts for the same line, the name rule, and no row at all
// once a line disagrees. Synthetic data only.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { forgetProofs } from '../srv/open-commitment-detail-check.ts';
import { ORDERS, published } from './detail-fixture.js';
import { grant, startServer } from './server.js';

const { INSERT, UPDATE } = cds.ql;
// Fully invoiced at a local value below its order: nothing open on the document basis, 50.00 open on the local one.
const H = { document_key: 'H', company_code: 'S001', currency: 'USD', document_date: '2025-12-20', age_days: 11,
  bucket: '0-30', open: 100, invoiced: 150 };

async function server(t, orders = ORDERS) {
  forgetProofs();
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] }, admin: { roles: ['DASH_Viewer', 'DASH_Admin'] } });
  t.after(app.stop);
  for (const user of ['viewer', 'admin']) await grant(app.db, user, 'S001', 'S002');
  const load = await published(orders, app.db);
  const explore = async (over = {}, user = 'viewer') => {
    const answer = await app.call(user, 'open-commitment-detail/explore', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ companies: 'all', company_code: 'S001', basis: 'DOCUMENT', currency: 'USD', category: 'PO',
        expected_version: load.clicked.open.version, ...over }) });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body;
  };
  return { app, load, explore };
}
const keys = (body) => body.rows.map((row) => row.document_key);

test('the rows are the group\'s open lines in order and item order, with what the ledger gives for each', async (t) => {
  const { explore } = await server(t, [...ORDERS, H]);
  const body = await explore();
  assert.equal(body.state, 'READY');
  assert.deepEqual(keys(body), ['A', 'B', 'C', 'D', 'F'], 'H has nothing open on this basis');
  const [a] = body.rows;
  assert.deepEqual({ ...a, document_date: String(a.document_date).slice(0, 10) }, {
    row_key: 'S001/A/00010', document_key: 'A', line_key: '00010', document_date: '2025-12-20', age_days: 11,
    bucket: '0-30', currency: 'USD', open: '100.00', ordered: '100.00', received: '0.00', invoiced: '0.00',
    supplier_code: '0000900001', purchasing_group: 'P01', delivery_completed: false, final_invoice: false,
    invoice_expected: true, return_item: false, row_check: true });
  const returned = body.rows[2];
  assert.deepEqual([returned.open, returned.return_item], ['-40.00', true]);

  const local = await explore({ basis: 'LOCAL', currency: 'GBP' });
  assert.deepEqual(keys(local), ['A', 'B', 'C', 'D', 'E', 'F', 'H']);
  const invoiced = local.rows[6];
  assert.deepEqual([invoiced.currency, invoiced.open, invoiced.ordered, invoiced.invoiced], ['GBP', '50.00', '200.00', '150.00']);
});

test('the supplier\'s name is there only for a role that may see names', async (t) => {
  const { explore } = await server(t);
  const viewer = await explore();
  assert.ok(viewer.rows.every((row) => !('supplier_name' in row)));
  assert.doesNotMatch(JSON.stringify(viewer), /Synthetic Supplier/);
  const admin = await explore({}, 'admin');
  assert.ok(admin.rows.every((row) => row.supplier_name === 'Synthetic Supplier One'));
});

test('one page has at most 50 rows, and the counts are of all of them', async (t) => {
  const many = Array.from({ length: 120 }, (_, i) => ({ ...ORDERS[0], document_key: String(1_000_000 + i) }));
  const { explore } = await server(t, many);
  const body = await explore();
  assert.deepEqual([body.rows.length, body.population_rows, body.population_total], [50, 120, '12000.00']);
  assert.deepEqual([body.rows[0].document_key, body.rows[49].document_key], ['1000000', '1000049']);
});

test('a line that no longer agrees sends no rows at all, and the proof is failed from then on', async (t) => {
  for (const [name, entity, set, basis] of [
    ['another amount on the chosen basis', 'jod.raw.EKPO', { NETWR: '90' }, {}],
    ['another amount on the other basis only', 'jod.raw.EKKO', { WKURS: 3 }, {}],
    ['a line the ledger refuses', 'jod.raw.EKPO', { LOEKZ: 'Z' }, {}],
    ['a line the rules now leave out', 'jod.raw.EKPO', { EREKZ: 'X' }, {}],
  ]) {
    const { explore, load } = await server(t);
    assert.equal((await explore(basis)).state, 'READY', name);
    await load.change(entity, set, { EBELN: 'A' });
    const body = await explore(basis);
    assert.deepEqual([body.state, body.rows, body.population_total, body.filtered_rows, body.ties, body.parent_total],
      ['WAITING', [], null, null, false, '270.00'], name);
    // Another group of the company, whose own lines are unchanged: the one proof covers them all.
    assert.equal((await explore({ currency: 'EUR' })).state, 'WAITING', name);
  }
});

test('a page with more receipts and invoices than the limit shows the open amounts only, never part of a sum', async (t) => {
  const { explore, load, app } = await server(t);
  const event = (EBELN, i) => ({ load_id: load.load_id, source: 'synthetic', MANDT: '300', EBELN, EBELP: '00010', ZEKKN: '00',
    VGABE: '2', GJAHR: '2025', BELNR: String(5_200_000_000 + i), BUZEI: '0001', BUDAT: '20251230', SHKZG: 'S', WAERS: 'USD',
    WRBTR: '0', DMBTR: '0', HSWAE: 'GBP', BPMNG: '0', MENGE: '0' });
  // Two lines under the limit each, over it together.
  for (const EBELN of ['A', 'B']) {
    await app.db.run(INSERT.into('jod.raw.EKBE').entries(Array.from({ length: 5001 }, (_, i) => event(EBELN, i + (EBELN === 'B' ? 6000 : 0)))));
  }
  const body = await explore();
  assert.deepEqual([body.state, body.population_total], ['READY', '270.00']);
  const [a] = body.rows;
  assert.deepEqual([a.open, a.ordered, a.received, a.invoiced, a.row_check, a.final_invoice, a.supplier_code],
    ['100.00', null, null, null, null, null, '0000900001']);
});

test('the version on screen is the one read, when a newer load is staged but not yet live', async (t) => {
  const { explore, load, app } = await server(t);
  // A newer load of the same orders with other amounts and another purchasing group.
  const newer = await published(ORDERS.map((order) => ({ ...order, open: order.open * 3 })), app.db);
  await newer.change('jod.raw.EKKO', { EKGRP: 'P09' });
  await app.db.run(UPDATE('jod.mart.Active').set({ version: load.clicked.open.version }));
  const body = await explore();
  assert.deepEqual([body.state, body.version, body.detail_version, body.parent_total],
    ['READY', load.clicked.open.version, load.clicked.ageing.version, '270.00']);
  assert.deepEqual(body.rows.map((row) => [row.open, row.purchasing_group]),
    [['100.00', 'P01'], ['100.00', 'P01'], ['-40.00', 'P01'], ['40.00', 'P01'], ['70.00', 'P01']]);
});

test('a line that the rules leave out is in no row and no count', async (t) => {
  const left = (document_key, item) => ({ ...ORDERS[0], document_key, open: 0, net: 80, item: { REPOS: 'X', ...item } });
  const { explore } = await server(t, [...ORDERS, left('I', { EREKZ: 'X' }), left('J', { ELIKZ: 'X' }), left('K', { REPOS: '' })]);
  const body = await explore();
  assert.deepEqual([body.state, body.population_rows, keys(body)], ['READY', 5, ['A', 'B', 'C', 'D', 'F']]);
});

test('an order with many items reads only the items on the page', async (t) => {
  const items = Array.from({ length: 120 }, (_, i) => ({ ...ORDERS[0], line_key: String((i + 1) * 10).padStart(5, '0') }));
  const { explore, app } = await server(t, items);
  assert.equal((await explore()).state, 'READY'); // the proof has read them all by now
  const read = [];
  app.db.after('READ', 'jod.raw.EKPO', (found) => { read.push([found].flat().length); });
  const body = await explore();
  assert.deepEqual([body.rows.length, body.population_rows], [50, 120]);
  assert.deepEqual([body.rows[0].line_key, body.rows[49].line_key], ['00010', '00500']);
  assert.deepEqual(read, [50]);
});

test('a proof lost while the audit row is being written sends no row and no marker', async (t) => {
  const { explore, app } = await server(t);
  const whole = await explore({ top: 2 });
  assert.ok(whole.state === 'READY' && whole.rows.length === 2 && whole.next_marker);
  app.db.before('CREATE', 'jod.audit.Events', () => forgetProofs());
  const lost = await explore({ top: 2 });
  assert.deepEqual([lost.state, lost.rows, lost.next_marker], ['WAITING', [], null]);
});
