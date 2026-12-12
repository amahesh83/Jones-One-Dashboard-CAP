// Which sources a measure's rows may be read from, shown on compiled CDS: the entity must keep the columns the
// company, version and measure rules filter on, as the source's own, passed through under the same name.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { exportRows } from '../srv/export.ts';
import { needsMeasureFilter } from '../srv/measure-source.ts';
import { scopeReads } from '../srv/scoped-service.ts';

const model = cds.compile.for.nodejs(cds.parse.cdl(`
  namespace t;
  entity Shared { key id : Integer; measure : String(20); version : Integer; company_code : String(4); other : String(20); note : String(20); }
  @jod.measure: 'paid' entity PaidView { key id : Integer; version : Integer; company_code : String(4); }
  entity Quiet { key id : Integer; version : Integer; company_code : String(4); }
  entity Link { key id : Integer; }
  entity Heads { key id : Integer; version : Integer; company_code : String(4); measure : String(20); link : Association to Link; }

  entity Plain as projection on Shared;
  entity Narrow as projection on Shared { id, measure, version, company_code };
  entity Dropped as projection on Shared { id, version, company_code };
  entity Derived as projection on Shared { id, version, company_code, 'paid' as measure : String(20) };
  entity Swapped as projection on Shared { id, version, company_code, other as measure };
  entity ShiftedVersion as projection on Shared { id, measure, company_code, version + 1 as version : Integer };
  entity RenamedCompany as projection on Shared { id, measure, version, note as company_code };
  entity Excluding as projection on Shared excluding { measure };
  entity Marked as projection on PaidView;
  entity MarkedDerived as projection on PaidView { id, version, 1 as company_code : Integer };
  entity Unmarked as projection on Quiet;
  entity Linked as projection on Heads;

  @jod.measure: 'paid' entity Payments { key version : Integer; key company_code : String(4); key id : String(10);
    reference : String(20); @cds.api.ignore internal_note : String(20); }
  entity Exported as projection on Payments;
`));
cds.model = model;
const entity = (name) => model.definitions[`t.${name}`];

test('a plain or narrowed projection of a shared table is filtered by measure', () => {
  assert.equal(needsMeasureFilter(entity('Plain'), 'paid'), true);
  assert.equal(needsMeasureFilter(entity('Narrow'), 'paid'), true);
  assert.equal(needsMeasureFilter(entity('Shared'), 'paid'), true, 'the table itself');
});

test('a projection that derives, renames, casts or drops a column the rules filter on is refused', () => {
  const refused = {
    Dropped: /must keep the measure column/,
    Derived: /must pass measure through/,
    Swapped: /must pass measure through/,
    ShiftedVersion: /must pass version through/,
    RenamedCompany: /must pass company_code through/,
    Excluding: /must keep the measure column/,
  };
  for (const [name, message] of Object.entries(refused)) {
    assert.throws(() => needsMeasureFilter(entity(name), 'paid'), message, name);
  }
});

test('a view marked for the measure is read as it is, unless it derives a column the rules filter on', () => {
  assert.equal(needsMeasureFilter(entity('PaidView'), 'paid'), false);
  assert.equal(needsMeasureFilter(entity('Marked'), 'paid'), false);
  assert.throws(() => needsMeasureFilter(entity('MarkedDerived'), 'paid'), /must pass company_code through/);
  assert.throws(() => needsMeasureFilter(entity('Marked'), 'invoiced'), /not marked @jod.measure: 'invoiced'/);
  assert.throws(() => needsMeasureFilter(entity('Unmarked'), 'paid'), /not marked/);
});

// A read of an entity with an association: following it would reach rows the rules were not applied to.
async function readLinked(select) {
  let handler;
  scopeReads({ before: (_event, _entity, fn) => { handler = fn; } }, 'paid', 'Rows');
  const user = { id: 'bob', is: () => false };
  const req = { user, query: select(cds.ql.SELECT.from('t.Linked')), target: entity('Linked'), req: { query: { companies: 'all' }, url: '/linked' } };
  await handler(req);
}

test('a read that expands, inlines, selects or tests an association is refused', async () => {
  const follows = {
    expand: (query) => query.columns('id', { ref: ['link'], expand: ['*'] }),
    expandKeys: (query) => query.columns({ ref: ['link'], expand: [{ ref: ['id'] }] }),
    inline: (query) => query.columns({ ref: ['link'], inline: [{ ref: ['id'] }] }),
    filters: (query) => query.where({ 'link.id': 1 }),
    sorts: (query) => query.orderBy('link.id'),
    // What OData any() and all() become: a path of one step, or a step with a filter of its own.
    exists: (query) => query.where('exists', { ref: ['link'] }),
    existsFiltered: (query) => query.where('exists', { ref: [{ id: 'link', where: [{ ref: ['id'] }, '=', { val: 1 }] }] }),
    selectsIt: (query) => query.columns('id', { ref: ['link'] }),
  };
  for (const [name, select] of Object.entries(follows)) {
    await assert.rejects(readLinked(select), (error) => error.status === 400 && /association/.test(error.message), name);
  }
});

// An export reads the table itself, so what the OData contract leaves out has to be refused by the export.
async function exportAs(settings) {
  const target = entity('Exported');
  const base = {
    '@jod.export.measure': 'paid', '@jod.export.view': 'Paid', '@jod.export.definition': 'A test.',
    '@jod.export.file': 'paid', '@jod.export.order': ['id'], '@jod.export.columns': ['id', 'company_code', 'reference'],
  };
  Object.assign(target, base, settings);
  // Any database call would mean validation let it through.
  const db = { run: async () => { throw new Error('the database was read'); } };
  await exportRows(db, { id: 'bob', is: () => false }, { companies: 'all', format: 'csv', expected_version: 1 }, 't.Exported', { name: 't' });
}

test('a column marked @cds.api.ignore cannot be exported or sorted by', async () => {
  assert.ok(entity('Exported').elements.internal_note['@cds.api.ignore'], 'the compiled projection keeps the mark');
  await assert.rejects(exportAs({ '@jod.export.columns': ['id', 'company_code', 'internal_note'] }), /internal_note is marked @cds.api.ignore/);
  await assert.rejects(exportAs({ '@jod.export.order': ['internal_note'] }), /internal_note is marked @cds.api.ignore/);
  // Without it the same entity passes validation and goes on to read.
  await assert.rejects(exportAs({}), /the database was read/);
});
