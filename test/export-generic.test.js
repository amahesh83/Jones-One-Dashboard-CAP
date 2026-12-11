// Export is driven by the annotations on a service entity, not by anything specific to Invoiced.
// A second entity, annotated differently, stands in for the next measure.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { exportRows } from '../srv/export.ts';
import { grant, publishSynthetic, startServer } from './server.js';

const { db, stop } = await startServer({});
after(stop);
await publishSynthetic(db);
await grant(db, 'bob', 'S001', 'S002');

const viewer = new cds.User({ id: 'bob', roles: ['DASH_Viewer'] });
const admin = new cds.User({ id: 'bob', roles: ['DASH_Admin', 'DASH_Viewer'] });
const element = (extra = {}) => ({ type: 'cds.String', ...extra });

// Another measure's entity: fewer columns, another order and date column, one column that is a name.
const entity = (extra = {}) => ({
  kind: 'entity',
  query: { SELECT: { from: { ref: ['jod.mart.InvoiceLines'] } } },
  elements: {
    version: element(), company_code: element(), posting_date: element(), document_key: element(),
    net_document: element({ '@jod.currency': 'currency_document' }), currency_document: element(),
    reversal_document: element({ '@jod.name': true }),
  },
  '@jod.export.measure': 'invoiced', '@jod.export.view': 'Test rows', '@jod.export.definition': 'A test.',
  '@jod.export.file': 'test', '@jod.export.date': 'posting_date',
  '@jod.export.order': ['document_key', 'company_code'],
  '@jod.export.columns': ['document_key', 'company_code', 'net_document', 'currency_document', 'reversal_document'],
  ...extra,
});
cds.model.definitions['TestService.Rows'] = entity();
cds.model.definitions['TestService.NoDate'] = entity({ '@jod.export.date': undefined });
cds.model.definitions['TestService.Bare'] = { kind: 'entity', elements: {} };

// Shapes that would make the file differ from the screen, or that are set up wrongly.
const select = (extra) => ({ SELECT: { from: { ref: ['jod.mart.InvoiceLines'] }, ...extra } });
const wrong = {
  Filtered: entity({ query: select({ where: [{ ref: ['origin'] }, '=', { val: 'PO' }] }) }),
  Renamed: entity({ query: select({ columns: [{ ref: ['document_key'], as: 'doc' }] }) }),
  Calculated: entity({ query: select({ columns: [{ func: 'upper', args: [{ ref: ['origin'] }], as: 'origin' }] }) }),
  Joined: entity({ query: { SELECT: { from: { join: 'inner', args: [{ ref: ['a'] }, { ref: ['b'] }] } } } }),
  Grouped: entity({ query: select({ groupBy: [{ ref: ['company_code'] }] }) }),
  UnknownColumn: entity({ '@jod.export.columns': ['document_key', 'nowhere'] }),
  UnknownOrder: entity({ '@jod.export.order': ['nowhere'] }),
  UnknownDate: entity({ '@jod.export.date': 'nowhere' }),
  ExportsVersion: entity({ '@jod.export.columns': ['version', 'document_key'] }),
  NoLabel: entity({ '@jod.export.view': undefined }),
  AmountWithoutCurrency: entity({ '@jod.export.columns': ['document_key', 'net_document'] }),
  UnmarkedName: entity({ '@jod.export.columns': ['document_key', 'supplier_name'],
    elements: { ...entity().elements, supplier_name: element() } }),
};
for (const [name, definition] of Object.entries(wrong)) cds.model.definitions[`TestService.${name}`] = definition;

const run = async (user, name, data = {}) => {
  const out = await exportRows(db, user, {
    companies: 'all', format: 'csv', expected_version: 1, ...data,
  }, name);
  let text = '';
  for await (const chunk of out.value) text += chunk;
  const lines = text.replace(/^\uFEFF/, '').split('\r\n').filter(Boolean);
  return { out, notes: lines.filter((l) => l.startsWith('# ')), header: lines.find((l) => !l.startsWith('# ')), text };
};

test('the columns, order, file name and labels come from the entity', async () => {
  const { out, notes, header } = await run(viewer, 'TestService.Rows');
  assert.equal(header, 'document_key,company_code,net_document,currency_document');
  assert.equal(out.$mediaContentDispositionFilename, 'jod_test_v1.csv');
  assert.ok(notes.includes('# view,Test rows') && notes.includes('# definition,A test.'));
  assert.ok(notes.includes('# posting_dates,all'));
});

test('a column marked as a name is left out, and company names too, unless the role may see names', async () => {
  const shown = await run(admin, 'TestService.Rows');
  assert.equal(shown.header, 'document_key,company_code,company_name,net_document,currency_document,reversal_document');
  assert.ok(shown.notes.includes('# company_names,shown'));
  assert.ok((await run(viewer, 'TestService.Rows')).notes.includes('# company_names,withheld'));
});

test('amounts take their currency places from the column they are marked with', async () => {
  const { text } = await run(viewer, 'TestService.Rows');
  assert.match(text, /,-?\d+\.\d{3},BHD\r\n/);
  assert.match(text, /,-?\d+,JPY\r\n/);
});

test('the date range filters on the entity\'s date column, and an entity without one refuses it', async () => {
  const all = (await run(viewer, 'TestService.Rows')).text.split('\r\n').length;
  const some = (await run(viewer, 'TestService.Rows', { date_from: '2026-01-01', date_to: '2026-01-01' })).text.split('\r\n').length;
  assert.ok(some < all);
  await assert.rejects(run(viewer, 'TestService.NoDate', { date_from: '2026-01-01', date_to: '2026-01-31' }), /no date to filter/);
});

test('scope, version and the export audit do not depend on the entity', async () => {
  await assert.rejects(run(viewer, 'TestService.Rows', { companies: 'S003' }), /No access to a chosen company/);
  await assert.rejects(run(viewer, 'TestService.Rows', { expected_version: 2 }), /changed since this view was loaded/);
  const rows = await db.run(cds.ql.SELECT.from('jod.audit.Events').where({ action: 'export', subject: 'Rows' }));
  assert.ok(rows.length >= 4 && rows.every((r) => r.row_count > 0 && r.version === 1));
});

test('an entity that would export something other than its screen shows, or is set up wrongly, is refused first', async () => {
  const before = (await db.run(cds.ql.SELECT.from('jod.audit.Events'))).length;
  for (const name of Object.keys(wrong)) {
    await assert.rejects(run(admin, `TestService.${name}`), /cannot be exported|not set up for export/, name);
  }
  assert.equal((await db.run(cds.ql.SELECT.from('jod.audit.Events'))).length, before, 'nothing was read or recorded');
});

test('an entity that is not set up for export is refused', async () => {
  await assert.rejects(run(viewer, 'TestService.Bare'), /not set up for export/);
  await assert.rejects(run(viewer, 'TestService.Missing'), /not set up for export/);
});
