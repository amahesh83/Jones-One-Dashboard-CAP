// Only the published batch is served. A batch that passed its checks but is not yet published
// must not show up, or be added to, any read.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { publishInvoiced, stageInvoiced } from '../srv/publish.ts';
import { startServer } from './server.js';

const { db, call, stop } = await startServer({ bob: { roles: ['DASH_Viewer'] } });
after(stop);
await db.run(cds.ql.INSERT.into('jod.access.UserCompanies')
  .entries(['S001', 'S002'].map((company_code) => ({ user_id: 'bob', company_code }))));

// The source system's totals for the synthetic invoiced load.
const total = (company_code, basis, currency, lines, amount) =>
  ({ company_code, period: '2026-01', basis, currency, lines, total: amount });
const controls = [
  total('S001', 'DOCUMENT', 'BHD', 4, '80.000'),
  total('S001', 'LOCAL', 'JPY', 4, '800'),
  total('S002', 'DOCUMENT', 'JPY', 1, '100'),
  total('S002', 'LOCAL', 'BHD', 1, '0.250'),
];

async function stage() {
  const load_id = await loadSynthetic(db, 'invoiced');
  await buildInvoiced(db, load_id);
  const { version, status } = await stageInvoiced(db, load_id, controls);
  assert.equal(status, 'checked');
  return version;
}

test('a checked batch that is not published is invisible to list, $count, $apply and the card', async () => {
  const published = await stage();
  await publishInvoiced(db, published);
  const candidate = await stage();
  assert.notEqual(candidate, published);

  const get = async (path) => (await call('bob', `invoiced/${path}`)).body;
  const { value } = await get('Lines?companies=all');
  assert.deepEqual(value.map((row) => row.version), Array(5).fill(published));
  assert.equal(Number(await get('Lines/$count?companies=all')), 5);
  const grouped = await get('Lines?companies=all&$apply=groupby((version),aggregate($count as n))');
  assert.deepEqual(grouped.value.map((g) => [g.version, Number(g.n)]), [[published, 5]]);
  assert.equal((await get("summary(companies='all')")).version, published);
});
