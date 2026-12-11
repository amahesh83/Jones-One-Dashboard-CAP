// The shared read rule for a measure's service: a read is on the measure's live version and inside the
// companies that version holds, not merely the ones the caller may choose.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { publishMeasure, stageMeasure } from '../srv/publish.ts';
import { scopeReads } from '../srv/scoped-service.ts';

const model = await cds.load('db');
const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
db.model = cds.compile.for.nodejs(model);
cds.db = db;

const group = { company_code: 'S001', period: '2026-01', basis: 'DOCUMENT', currency: 'BHD', lines: 2, total: '10.000' };
await db.run(cds.ql.INSERT.into('jod.access.UserCompanies').entries(
  ['S001', 'S002'].map((company_code) => ({ user_id: 'bob', company_code }))));

// What the rule registers, called as the framework would with a read of the version's rows.
async function limited(measure, choice) {
  let handler;
  scopeReads({ before: (_event, _entity, fn) => { handler = fn; } }, measure, 'Rows');
  const req = { user: { id: 'bob' }, query: cds.ql.SELECT.from('jod.mart.InvoiceLines'), req: { query: { companies: choice }, url: '/rows' } };
  await handler(req);
  return JSON.stringify(req.query.SELECT.where);
}

test('an authorised company the live version does not hold is not read', async () => {
  const load_id = await loadSynthetic(db, 'invoiced');
  // The second measure's totals cover S001 only, though bob may choose S001 and S002.
  await stageMeasure(db, 'paid', load_id, [group], async () => [group]);
  await publishMeasure(db, 'paid', 1);
  const where = await limited('paid', 'all');
  assert.match(where, /S001/);
  assert.doesNotMatch(where, /S002/);
  assert.match(where, /"val":1/, 'and the version is the live one');
});

test('a measure with nothing published is refused, not read as empty', async () => {
  await assert.rejects(limited('never', 'all'), /has not been published/);
});