import assert from 'node:assert/strict';
import test from 'node:test';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildCommitted } from '../srv/core-committed.ts';
import { publishMeasure, stageCommitted } from '../srv/publish.ts';
import { grant, startServer } from './server.js';

const totals = [
  { company_code: 'S003', period: '2026-01', basis: 'DOCUMENT', currency: 'EUR', lines: 2, total: '10' },
  { company_code: 'S003', period: '2026-01', basis: 'LOCAL', currency: 'EUR', lines: 2, total: '10' },
  { company_code: 'S004', period: '2026-01', basis: 'DOCUMENT', currency: 'EUR', lines: 1, total: '27.50' },
  { company_code: 'S004', period: '2026-01', basis: 'LOCAL', currency: 'EUR', lines: 1, total: '27.50' },
];

test('Committed reads and export enforce company scope and publish through the shared seam', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S003');
  const load_id = await loadSynthetic(app.db, 'committed');
  const controls = [
    { basis: 'DOCUMENT', company_code: 'S003', currency: 'EUR', count: 2, total: '20.00' },
    { basis: 'LOCAL', company_code: 'S003', currency: 'EUR', count: 2, total: '20.00' },
    { basis: 'DOCUMENT', company_code: 'S004', currency: 'EUR', count: 1, total: '27.50' },
    { basis: 'LOCAL', company_code: 'S004', currency: 'EUR', count: 1, total: '27.50' },
  ];
  await buildCommitted(app.db, load_id, controls);
  const staged = await stageCommitted(app.db, load_id, totals);
  assert.equal(staged.status, 'checked');
  await publishMeasure(app.db, 'committed', staged.version);

  assert.equal((await app.call('viewer', 'committed/Lines?companies=S003')).status, 200);
  assert.equal((await app.call('viewer', 'committed/Lines?companies=S004')).status, 403);
  assert.equal((await app.call('viewer', "committed/exportLines(companies='S003',format='csv',expected_version=1)?$format=json")).status, 200);
  assert.equal((await app.call('viewer', "committed/exportLines(companies='S004',format='csv',expected_version=1)?$format=json")).status, 403);
});
