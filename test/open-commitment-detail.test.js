// `explore` of the drill-down through OData, totals only (docs/drill-down-pilot-contract.md, sections 4 and 5): access,
// input, both versions, the three states, the second check before answering and the audit row. Synthetic data only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import cds from '@sap/cds';
import { forgetProofs, proofFor } from '../srv/open-commitment-detail-check.ts';
import { ORDERS, published } from './detail-fixture.js';
import { grant, startServer } from './server.js';

const { SELECT, DELETE, UPDATE } = cds.ql;

async function server(t, { before } = {}) {
  forgetProofs();
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] }, stranger: { roles: [] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001', 'S002', 'S003');
  const earlier = before && await published(before, app.db);
  const load = await published(ORDERS, app.db);
  const version = load.clicked.open.version;
  const explore = (over = {}, user = 'viewer') => app.call(user, 'open-commitment-detail/explore', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ companies: 'all', company_code: 'S001', basis: 'DOCUMENT', currency: 'USD', category: 'PO',
      expected_version: version, ...over }) });
  return { app, load, earlier, version, explore };
}
const totals = (body) => [body.state, body.parent_total, body.population_total, body.population_rows,
  body.filtered_total, body.filtered_rows, body.ties];

test('a proven group answers its published total beside that of its order lines, on either basis', async (t) => {
  const { explore, version } = await server(t);
  const answer = await explore();
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.deepEqual(totals(answer.body), ['READY', '270.00', '270.00', 5, '270.00', 5, true]);
  assert.deepEqual([answer.body.version, answer.body.detail_version, Date.parse(answer.body.published_at)],
    [version, version, Date.parse('2026-01-02T03:04:05Z')]);
  assert.match(answer.headers.get('cache-control'), /no-store/);
  const local = await explore({ basis: 'LOCAL', currency: 'GBP', expected_detail_version: version });
  assert.deepEqual(totals(local.body), ['READY', '740.00', '740.00', 6, '740.00', 6, true]);
  const none = await explore({ currency: 'JPY' });
  assert.deepEqual(totals(none.body), ['NO_ROWS', '0', '0', 0, '0', 0, true]);
});

test('a group that is not proven waits, with its published total and nothing from the lines', async (t) => {
  const { explore, load, app } = await server(t);
  await load.line('A', { open_document: '70', open_local: '140' });
  await load.line('F', { open_document: '100', open_local: '200' });
  const swapped = await explore();
  assert.deepEqual(totals(swapped.body), ['WAITING', '270.00', null, null, null, null, false], 'P8');

  await load.line('A', { bucket: '31-60' });
  assert.equal((await explore()).body.state, 'WAITING', 'P4 is checked on every request');

  await app.db.run(DELETE.from('jod.mart.Active').where({ measure: 'commitment-ageing' }));
  const unpublished = await explore();
  assert.deepEqual([unpublished.body.state, unpublished.body.detail_version, unpublished.body.parent_total],
    ['WAITING', null, '270.00']);
});

test('while the proof runs or waits its turn the answer is WAITING, and a later request has it', async (t) => {
  const many = Array.from({ length: 5000 }, (_, i) => ({ ...ORDERS[0], document_key: String(1_000_000 + i) }));
  const { explore, earlier, app } = await server(t, { before: many });
  // Another proof, of many batches and each slow to read, so that it is still running: proofs run one at a time.
  app.db.before('READ', 'jod.raw.EKPO', () => delay(100));
  const long = await proofFor(app.db, earlier.clicked);
  t.after(() => { delete cds.env.jod.proof_wait_ms; });
  cds.env.jod.proof_wait_ms = 10;
  const waiting = await explore();
  assert.deepEqual(totals(waiting.body), ['WAITING', '270.00', null, null, null, null, false]);
  assert.equal(long.outcome(), 'RUNNING');
  await long.done;
  delete cds.env.jod.proof_wait_ms;
  assert.equal((await explore()).body.state, 'READY');
});

test('each request checks the person, the company, the input and both versions itself', async (t) => {
  const { explore, version } = await server(t);
  const status = async (over, user) => (await explore(over, user)).status;
  assert.equal(await status({}, 'stranger'), 403, 'no role');
  assert.equal(await status({}, null), 401);
  assert.equal(await status({ company_code: 'S009' }), 403, 'a company not held');
  assert.equal(await status({ companies: 'S002' }), 403, 'held, but not among the chosen ones');
  assert.equal(await status({ companies: 'S001,S009' }), 403);
  assert.equal(await status({ companies: undefined }), 400);
  assert.equal(await status({ company_code: 'S003' }), 424, 'the live version does not hold the company');
  for (const over of [{ expected_version: undefined }, { basis: 'BOTH' }, { currency: 'usd' }, { category: 'CONTRACT' },
    { expected_detail_version: 'x' }, { search: 'A%' }, { sort: 'supplier_name asc' }, { marker: '1' }, { bucket: '0-31' },
    { supplier_name: 'A' }]) {
    assert.equal(await status(over), 400, JSON.stringify(over));
  }
  assert.equal(await status({ expected_version: version + 1 }), 409);
  assert.equal(await status({ expected_detail_version: version + 1 }), 409);
  const refused = await explore({ expected_version: version + 1 });
  assert.match(refused.headers.get('cache-control'), /no-store/);
});

// The group's published total is read once by the checks and once for the answer: the change comes with the second.
async function duringTheAnswer(app, change) {
  let reads = 0;
  app.db.before('READ', 'jod.mart.OpenCommitmentGroups', async () => {
    reads += 1;
    if (reads === 2) await change();
  });
}

test('a rollback while the answer is being made refuses it', async (t) => {
  const { explore, earlier, app } = await server(t, { before: ORDERS });
  await duringTheAnswer(app, () => app.db.run(UPDATE('jod.mart.Active').set({ version: earlier.clicked.open.version })
    .where({ measure: 'commitment-ageing' })));
  assert.equal((await explore()).status, 409);
});

test('access removed while the answer is being made refuses it', async (t) => {
  const { explore, app } = await server(t);
  await duringTheAnswer(app, () => app.db.run(DELETE.from('jod.access.UserCompanies')
    .where({ user_id: 'viewer', company_code: 'S001' })));
  assert.equal((await explore()).status, 403);
});

test('a proof lost while the answer is being made leaves it WAITING', async (t) => {
  const { explore, app } = await server(t);
  await duringTheAnswer(app, () => forgetProofs());
  const answer = await explore();
  assert.deepEqual(totals(answer.body), ['WAITING', '270.00', null, null, null, null, false]);
});

test('a proof lost while the audit row is being written leaves the answer WAITING', async (t) => {
  const { explore, app } = await server(t);
  app.db.before('CREATE', 'jod.audit.Events', () => forgetProofs());
  assert.deepEqual(totals((await explore()).body), ['WAITING', '270.00', null, null, null, null, false]);
});

test('a person without access to what is asked starts no proof', async (t) => {
  const { explore, earlier, app } = await server(t, { before: ORDERS });
  const ran = [];
  t.mock.method(cds.log('drill-down'), 'info', (line) => ran.push(line));
  for (const [over, user, status] of [[{}, 'stranger', 403], [{}, null, 401], [{ company_code: 'S009' }, 'viewer', 403],
    [{ companies: 'S002' }, 'viewer', 403], [{ companies: 'S001,S009' }, 'viewer', 403]]) {
    assert.equal((await explore(over, user)).status, status);
  }
  // Proofs run one at a time in the order they were asked for, so one of theirs would have ended before this one.
  await (await proofFor(app.db, earlier.clicked)).done;
  assert.equal(ran.length, 1);
});

test('each answer leaves one audit row with names only, and without it no data is sent', async (t) => {
  const { explore, app, version } = await server(t);
  await explore();
  const rows = await app.db.run(SELECT.from('jod.audit.Events').where({ subject: 'OpenCommitmentDetailService.explore' }));
  assert.equal(rows.length, 1);
  assert.deepEqual(JSON.parse(rows[0].filter), { companies: ['S001', 'S002', 'S003'], company_code: 'S001', version,
    detail_version: version, filters: [] });
  app.db.before('CREATE', 'jod.audit.Events', () => { throw new Error('no audit'); });
  const unrecorded = await explore();
  assert.equal(unrecorded.status, 500);
  assert.doesNotMatch(JSON.stringify(unrecorded.body), /270/);
});
