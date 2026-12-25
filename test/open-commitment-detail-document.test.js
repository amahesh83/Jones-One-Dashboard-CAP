// `document` of the drill-down (docs/drill-down-pilot-contract.md, sections 4.3, 5 and 8): only a line that is part of
// the clicked figure, its amounts on both bases, delivery dates and account assignments, and the same checks as the
// list. Synthetic data only.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { forgetProofs } from '../srv/open-commitment-detail-check.ts';
import { ORDERS, published } from './detail-fixture.js';
import { grant, startServer } from './server.js';

const { SELECT, INSERT, UPDATE, DELETE } = cds.ql;
const H = { document_key: 'H', company_code: 'S001', currency: 'USD', document_date: '2025-12-20', age_days: 11,
  bucket: '0-30', open: 100, invoiced: 150 };
const FINAL = { ...ORDERS[0], document_key: 'I', open: 0, net: 80, item: { REPOS: 'X', EREKZ: 'X' } };

async function server(t) {
  forgetProofs();
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] }, admin: { roles: ['DASH_Viewer', 'DASH_Admin'] } });
  t.after(app.stop);
  for (const user of ['viewer', 'admin']) await grant(app.db, user, 'S001', 'S002');
  const load = await published([...ORDERS, H, FINAL], app.db);
  const version = load.clicked.open.version;
  const call = (action, over = {}, user = 'viewer') => app.call(user, `open-commitment-detail/${action}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ companies: 'all', company_code: 'S001', basis: 'DOCUMENT', currency: 'USD', category: 'PO',
      expected_version: version, expected_detail_version: version, ...over }) });
  const document = (over, user) => call('document', { document_key: 'A', line_key: '00010', ...over }, user);
  const raw = (EBELN, more) => ({ load_id: load.load_id, source: 'synthetic', MANDT: '300', EBELN, EBELP: '00010', ...more });
  return { app, load, version, call, document, raw };
}

test('a line shows its amounts on both bases, its supplier, delivery dates and account assignments', async (t) => {
  const { document, app, raw, version } = await server(t);
  await app.db.run(INSERT.into('jod.raw.EKET').entries([
    raw('H', { ETENR: '0002', EINDT: '00000000' }), raw('H', { ETENR: '0001', EINDT: '20260115' })]));
  await app.db.run(INSERT.into('jod.raw.EKKN').entries(raw('H', { ZEKKN: '01', KOSTL: 'CC100', SAKTO: '400000',
    PS_PSP_PNR: '', AUFNR: '', NPLNR: null })));
  const answer = await document({ basis: 'LOCAL', currency: 'GBP', document_key: 'H' });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.match(answer.headers.get('cache-control'), /no-store/);
  const body = answer.body;
  assert.deepEqual([body.state, body.version, body.detail_version, body.row_key, body.supplier_code, body.purchasing_group,
    body.return_item, 'supplier_name' in body], ['READY', version, version, 'S001/H/00010', '0000900001', 'P01', false, false]);
  assert.deepEqual(body.amounts, [
    { basis: 'DOCUMENT', currency: 'USD', open: '0.00', ordered: '100.00', received: '0.00', invoiced: '100.00', row_check: true },
    { basis: 'LOCAL', currency: 'GBP', open: '50.00', ordered: '200.00', received: '0.00', invoiced: '150.00', row_check: true },
  ]);
  assert.deepEqual([body.delivery_dates, body.delivery_date_count], [
    [{ schedule_line: '0001', delivery_date: '2026-01-15' }, { schedule_line: '0002', delivery_date: null }], 2]);
  assert.deepEqual(body.assignments[0], { sequence: '01', cost_centre: 'CC100', gl_account: '400000', wbs: '',
    internal_order: '', network: null, asset: null, asset_subnumber: null, project: null, profit_centre: null });
  assert.equal(body.assignment_count, 1);
  assert.equal((await document({}, 'admin')).body.supplier_name, 'Synthetic Supplier One');
});

test('more than 100 delivery dates or assignments are cut to the first 100, with the count of all', async (t) => {
  const { document, app, raw } = await server(t);
  const number = (i) => i.toString(36).padStart(2, '0');
  await app.db.run(INSERT.into('jod.raw.EKET').entries(Array.from({ length: 120 }, (_, i) =>
    raw('A', { ETENR: String(i + 1).padStart(4, '0'), EINDT: '20260115' }))));
  await app.db.run(INSERT.into('jod.raw.EKKN').entries(Array.from({ length: 101 }, (_, i) =>
    raw('A', { ZEKKN: number(i), KOSTL: 'CC100' }))));
  const { body } = await document();
  assert.deepEqual([body.delivery_dates.length, body.delivery_date_count, body.delivery_dates[99].schedule_line],
    [100, 120, '0100']);
  assert.deepEqual([body.assignments.length, body.assignment_count, body.assignments[99].sequence], [100, 101, number(99)]);
});

test('only a line that is part of the clicked figure is shown, and nothing is read for any other', async (t) => {
  const { document, app } = await server(t);
  assert.equal((await document()).body.state, 'READY'); // the proof has read the company by now
  const read = [];
  for (const table of ['EKKO', 'EKPO', 'EKBE', 'EKET', 'EKKN', 'LFA1']) {
    app.db.before('READ', `jod.raw.${table}`, () => { read.push(table); });
  }
  const refusals = [];
  for (const over of [{ document_key: 'Z' }, { line_key: '00020' }, { document_key: 'G' }, { document_key: 'I' },
    { document_key: 'E' }, { document_key: 'H' }]) {
    const answer = await document(over);
    assert.equal(answer.status, 404, JSON.stringify(over));
    refusals.push(answer.body.error.message);
  }
  assert.equal(new Set(refusals).size, 1);
  assert.deepEqual(read, []);
});

test('each request makes the checks itself: access, both versions, input and the state of the group', async (t) => {
  const { document, app, load, version } = await server(t);
  const status = async (over, user) => (await document(over, user)).status;
  assert.equal(await status({ company_code: 'S009' }), 403);
  assert.equal(await status({ companies: 'S002' }), 403);
  for (const over of [{ expected_version: undefined }, { expected_detail_version: undefined }, { document_key: undefined },
    { line_key: '' }, { document_key: 'M'.repeat(11) }, { top: 25 }, { category: 'CONTRACT' }]) {
    const answer = await document(over);
    assert.equal(answer.status, 400, JSON.stringify(over));
    assert.doesNotMatch(JSON.stringify(answer.body), /MMMM/);
  }
  assert.equal(await status({ expected_version: version + 1 }), 409);
  assert.equal(await status({ expected_detail_version: version + 1 }), 409);

  await load.line('A', { bucket: '31-60' });
  const waiting = await document();
  assert.deepEqual([waiting.body.state, waiting.body.row_key ?? null, waiting.body.amounts ?? []], ['WAITING', null, []]);
  await load.line('A', { bucket: '0-30' });

  let reads = 0;
  app.db.before('READ', 'jod.raw.EKKN', async () => {
    reads += 1;
    if (reads === 1) {
      await app.db.run(DELETE.from('jod.access.UserCompanies').where({ user_id: 'viewer', company_code: 'S001' }));
    }
  });
  assert.equal(await status({}), 403);
});

test('a line that no longer agrees is not shown, and the proof is failed for the list too', async (t) => {
  const { document, call, load } = await server(t);
  assert.equal((await document()).body.state, 'READY');
  await load.change('jod.raw.EKPO', { NETWR: '90' }, { EBELN: 'A' });
  const changed = await document();
  assert.deepEqual([changed.body.state, changed.body.row_key ?? null], ['WAITING', null]);
  assert.equal((await call('explore')).body.state, 'WAITING');
});

test('an order that is no longer the clicked company\'s is not shown', async (t) => {
  const { document, app, load } = await server(t);
  assert.equal((await document()).body.state, 'READY');
  await app.db.run(UPDATE('jod.raw.EKKO').set({ BUKRS: 'S002' }).where({ load_id: load.load_id, EBELN: 'A' }));
  assert.equal((await document()).body.state, 'WAITING');
});

test('each answer leaves one audit row with no order number in it, and without it no data is sent', async (t) => {
  const { document, app, version } = await server(t);
  await document();
  const rows = await app.db.run(SELECT.from('jod.audit.Events').where({ subject: 'OpenCommitmentDetailService.document' }));
  assert.equal(rows.length, 1);
  assert.deepEqual(JSON.parse(rows[0].filter), { companies: ['S001', 'S002'], company_code: 'S001', version,
    detail_version: version, filters: [] });
  app.db.before('CREATE', 'jod.audit.Events', () => { throw new Error('no audit'); });
  const unrecorded = await document();
  assert.equal(unrecorded.status, 500);
  assert.doesNotMatch(JSON.stringify(unrecorded.body), /S001\/A|100\.00/);
});

test('a proof lost while the audit row is being written leaves the line out of the answer', async (t) => {
  const { document, app } = await server(t);
  assert.equal((await document()).body.row_key, 'S001/A/00010');
  app.db.before('CREATE', 'jod.audit.Events', () => forgetProofs());
  const { body } = await document();
  assert.deepEqual([body.state, 'row_key' in body, 'amounts' in body], ['WAITING', false, false]);
});
