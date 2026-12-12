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
async function read(measure, choice, { roles = ['DASH_Viewer'], elements, select } = {}) {
  let handler;
  scopeReads({ before: (_event, _entity, fn) => { handler = fn; } }, measure, 'Rows');
  const user = { id: 'bob', is: (role) => roles.includes(role) };
  const query = select ? select(cds.ql.SELECT.from('jod.mart.InvoiceLines')) : cds.ql.SELECT.from('jod.mart.InvoiceLines');
  const req = { user, query, target: elements && { elements }, req: { query: { companies: choice }, url: '/rows' } };
  await handler(req);
  return req;
}
const limited = async (measure, choice) => JSON.stringify((await read(measure, choice)).query.SELECT.where);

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

test('a table that holds several measures is read for this measure only', async () => {
  // Version numbers are counted per measure, so another measure's version 1 must not be read as this one's.
  const where = JSON.stringify((await read('paid', 'all', { elements: { measure: {}, company_code: {}, version: {} } })).query.SELECT.where);
  assert.match(where, /"measure"/);
  assert.match(where, /"val":"paid"/);
  assert.doesNotMatch(JSON.stringify((await read('paid', 'all')).query.SELECT.where), /"measure"/, 'a view specific to the measure needs none');
});

// A read of an entity with a name column: a viewer does not get the names, an admin does.
const elements = { company_code: {}, version: {}, document_key: {}, supplier_name: { '@jod.name': true } };
const columnsOf = (req) => req.query.SELECT.columns?.map((column) => column.ref[0]);

test('names are left out of a read for a viewer and kept for an admin', async () => {
  const viewer = await read('paid', 'all', { elements });
  assert.deepEqual(columnsOf(viewer), ['company_code', 'version', 'document_key']);
  const admin = await read('paid', 'all', { elements, roles: ['DASH_Viewer', 'DASH_Admin'] });
  assert.equal(columnsOf(admin), undefined, 'an admin reads the entity as it is');
});

test('a viewer who selects, filters or sorts by a name is refused', async () => {
  const tries = {
    selects: (query) => query.columns('document_key', 'supplier_name'),
    filters: (query) => query.where({ supplier_name: 'x' }),
    sorts: (query) => query.orderBy('supplier_name'),
  };
  for (const [name, select] of Object.entries(tries)) {
    await assert.rejects(read('paid', 'all', { elements, select }), /Names are not available/, name);
  }
  // An admin may.
  const admin = await read('paid', 'all', { elements, roles: ['DASH_Admin'], select: tries.filters });
  assert.match(JSON.stringify(admin.query.SELECT.where), /supplier_name/);
});
