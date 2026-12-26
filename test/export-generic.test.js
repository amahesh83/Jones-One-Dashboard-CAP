// Export is driven by the annotations on a service entity, not by anything specific to Invoiced.
// A second entity, annotated differently, stands in for the next measure.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test, { after } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { exportRows } from '../srv/export.ts';
import { stageMeasure } from '../srv/publish.ts';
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
    version: element(), company_code: element(), posting_date: element({ type: 'cds.Date' }), document_key: element(),
    net_document: element({ type: 'cds.Decimal', '@jod.currency': 'currency_document' }), currency_document: element(),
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

// Another table altogether: its own date column (a period, not a posting date), an integer count that no
// annotation mentions, and an amount whose currency column has another name.
cds.model.definitions['TestService.Totals'] = {
  kind: 'entity',
  query: { SELECT: { from: { ref: ['jod.mart.ControlTotals'] } } },
  elements: {
    measure: element(), version: element({ type: 'cds.Integer' }), company_code: element(), period: element(), basis: element(), currency: element(),
    lines: element({ type: 'cds.Integer' }), total: element({ type: 'cds.Decimal', '@jod.currency': 'currency' }),
  },
  '@jod.export.measure': 'invoiced', '@jod.export.view': 'Totals', '@jod.export.definition': 'A test.',
  '@jod.export.file': 'totals',
  // Not the table's own key order (company, period, basis, currency), so removing the sort shows.
  '@jod.export.order': ['currency', 'company_code', 'period', 'basis'],
  '@jod.export.columns': ['company_code', 'period', 'basis', 'currency', 'lines', 'total'],
};
cds.model.definitions['TestService.PeriodTotals'] = {
  ...cds.model.definitions['TestService.Totals'],
  '@jod.export.period': 'period', '@jod.export.file': 'period-totals',
};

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
  DecimalWithoutCurrency: entity({ elements: { ...entity().elements, net_local: element({ type: 'cds.Decimal' }) },
    '@jod.export.columns': ['document_key', 'net_local'] }),
  NotADate: entity({ '@jod.export.date': 'company_code' }),
  NotAPeriod: { ...cds.model.definitions['TestService.Totals'],
    elements: { ...cds.model.definitions['TestService.Totals'].elements, period: element({ type: 'cds.Integer' }) },
    '@jod.export.period': 'period' },
  BothDateAndPeriod: entity({ elements: { ...entity().elements, period: element() }, '@jod.export.period': 'period' }),
  PeriodIsName: { ...cds.model.definitions['TestService.Totals'],
    elements: { ...cds.model.definitions['TestService.Totals'].elements, period: element({ '@jod.name': true }) },
    '@jod.export.period': 'period' },
  UnmarkedPeriodName: { ...cds.model.definitions['TestService.Totals'],
    elements: { ...cds.model.definitions['TestService.Totals'].elements, supplier_name: element() },
    '@jod.export.period': 'supplier_name' },
  CurrencyIsAName: entity({ elements: { ...entity().elements, currency_document: element({ '@jod.name': true }) } }),
  Restricted: entity({ '@restrict': [{ grant: 'READ', to: 'DASH_Admin' }] }),
  RequiresRole: entity({ '@requires': 'DASH_Admin' }),
  ColumnRestricted: entity({ elements: { ...entity().elements, document_key: element({ '@restrict': [{ grant: 'READ', to: 'x' }] }) } }),
  SharedWithoutMeasure: entity({ query: { SELECT: { from: { ref: ['jod.mart.ControlTotals'] } } } }),
  ForAnotherMeasure: entity({ '@jod.export.measure': 'paid' }),
  SortsByName: entity({ '@jod.export.order': ['reversal_document', 'document_key'] }),
  ListsCompanyName: entity({ '@jod.export.columns': ['document_key', 'company_code', 'company_name'],
    elements: { ...entity().elements, company_name: element({ '@jod.name': true }) } }),
  CurrencyIsTheAmount: entity({ elements: { ...entity().elements,
    net_document: element({ type: 'cds.Decimal', '@jod.currency': 'net_document' }) } }),
  CurrencyIsANumber: entity({ elements: { ...entity().elements, currency_document: element({ type: 'cds.Integer' }) } }),
  CurrencyIsAnAmount: entity({ elements: { ...entity().elements,
    currency_document: element({ '@jod.currency': 'document_key' }) } }),
  SortsByUnmarkedName: entity({ '@jod.export.order': ['supplier_name'],
    elements: { ...entity().elements, supplier_name: element() } }),
  UnmarkedName: entity({ '@jod.export.columns': ['document_key', 'supplier_name'],
    elements: { ...entity().elements, supplier_name: element() } }),
};
for (const [name, definition] of Object.entries(wrong)) cds.model.definitions[`TestService.${name}`] = definition;

const run = async (user, name, data = {}) => {
  const out = await exportRows(db, user, {
    companies: 'all', format: 'csv', expected_version: 1, ...data,
  }, name, { name: 'TestService' });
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

test("the date range filters on the entity's date column, and an entity without one refuses it", async () => {
  const keys = async (data) => (await run(viewer, 'TestService.Rows', data)).text.replace(/^\uFEFF/, '').split('\r\n')
    .filter((line) => line && !line.startsWith('# ')).slice(1).map((line) => line.split(',').slice(0, 2).join(' '));
  // In the entity's order (document key first), not the table's (company first).
  assert.deepEqual(await keys({}), [
    'FI-2026-1700000001 S001', 'FI-2026-1900000001 S001', 'FI-2026-1900000002 S002',
    'MM-2026-5100000001 S001', 'MM-2026-5100000002 S001',
  ]);
  assert.deepEqual(await keys({ date_from: '2026-01-02', date_to: '2026-01-03' }), ['FI-2026-1900000001 S001', 'MM-2026-5100000002 S001']);
  await assert.rejects(run(viewer, 'TestService.NoDate', { date_from: '2026-01-01', date_to: '2026-01-31' }), /no date to filter/);
});
test('scope, version and the export audit do not depend on the entity', async () => {
  await assert.rejects(run(viewer, 'TestService.Rows', { companies: 'S003' }), /No access to a chosen company/);
  await assert.rejects(run(viewer, 'TestService.Rows', { expected_version: 2 }), /changed since this view was loaded/);
  const rows = await db.run(cds.ql.SELECT.from('jod.audit.Events').where({ action: 'export', subject: 'TestService.Rows' }));
  assert.ok(rows.length >= 4 && rows.every((r) => r.row_count > 0 && r.version === 1));
});

test('an entity that would export something other than its screen shows, or is set up wrongly, is refused first', async () => {
  const before = (await db.run(cds.ql.SELECT.from('jod.audit.Events'))).length;
  for (const name of Object.keys(wrong)) {
    // Refused before the database is touched at all: not for the companies, the version, the rows or the audit.
    const calls = [];
    const watched = Object.assign(Object.create(db), { run: (...args) => { calls.push(args[0]); return db.run(...args); } });
    await assert.rejects(exportRows(watched, admin, { companies: 'all', format: 'csv', expected_version: 1 }, `TestService.${name}`, { name: 'TestService' }),
      /cannot be exported|not set up for export/, name);
    assert.equal(calls.length, 0, `${name}: ${calls.length} database calls`);
  }
  assert.equal((await db.run(cds.ql.SELECT.from('jod.audit.Events'))).length, before, 'nothing was recorded');
});

test('an entity that is not set up for export is refused', async () => {
  await assert.rejects(run(viewer, 'TestService.Bare'), /not set up for export/);
  await assert.rejects(run(viewer, 'TestService.Missing'), /not set up for export/);
});

test("rows come out in the entity's own order, with an unannotated integer and no date range", async () => {
  const expected = [
    'company_code,period,basis,currency,lines,total',
    'S001,2026-01,DOCUMENT,BHD,4,80.000',
    'S002,2026-01,LOCAL,BHD,1,0.250',
    'S001,2026-01,LOCAL,JPY,4,800',
    'S002,2026-01,DOCUMENT,JPY,1,100',
  ];
  const body = (result) => result.text.replace(/^\uFEFF/, '').split('\r\n').filter((line) => line && !line.startsWith('# '));
  const { header, ...all } = await run(viewer, 'TestService.Totals');
  assert.deepEqual(body(all), expected);
  assert.equal(header, expected[0]);
  // It has no date column, so a range is refused rather than ignored.
  await assert.rejects(run(viewer, 'TestService.Totals', { date_from: '2026-01-01', date_to: '2026-01-31' }), /no date to filter/);
  // The same through the Excel writer, where an integer is not a string.
  const sheet = await run(viewer, 'TestService.Totals', { format: 'xlsx' });
  assert.equal(sheet.out.$mediaContentDispositionFilename, 'jod_totals_v1.xlsx');
});

test('YYYY-MM period columns filter inclusive months and label the selected range', async () => {
  const body = (result) => result.text.replace(/^\uFEFF/, '').split('\r\n').filter((line) => line && !line.startsWith('# '));
  const january = await run(viewer, 'TestService.PeriodTotals', { date_from: '2026-01', date_to: '2026-01' });
  assert.deepEqual(body(january), [
    'company_code,period,basis,currency,lines,total',
    'S001,2026-01,DOCUMENT,BHD,4,80.000',
    'S002,2026-01,LOCAL,BHD,1,0.250',
    'S001,2026-01,LOCAL,JPY,4,800',
    'S002,2026-01,DOCUMENT,JPY,1,100',
  ]);
  assert.ok(january.notes.includes('# periods,2026-01 to 2026-01'));

  const none = await run(viewer, 'TestService.PeriodTotals', { date_from: '2026-02', date_to: '2026-02' });
  assert.deepEqual(body(none), ['company_code,period,basis,currency,lines,total']);
  await assert.rejects(run(viewer, 'TestService.PeriodTotals', { date_from: '2026-13', date_to: '2026-13' }), /Periods must use YYYY-MM/);
  await assert.rejects(run(viewer, 'TestService.PeriodTotals', { date_from: '2026-02', date_to: '2026-01' }), /periods are the wrong way round/);

  const before = await db.run(cds.ql.SELECT.from('jod.audit.Events').where({ action: 'export', subject: 'TestService.PeriodTotals' }));
  const malformed = Object.assign(Object.create(db), {
    run: async (...args) => {
      const rows = await db.run(...args);
      if (args[0]?.SELECT?.from?.ref?.[0] === 'jod.mart.ControlTotals') {
        return rows.map((row) => ({ ...row, period: '2026-13' }));
      }
      return rows;
    },
  });
  await assert.rejects(exportRows(malformed, viewer, { companies: 'all', format: 'csv', expected_version: 1 },
    'TestService.PeriodTotals', { name: 'TestService' }), /not YYYY-MM/);
  const after = await db.run(cds.ql.SELECT.from('jod.audit.Events').where({ action: 'export', subject: 'TestService.PeriodTotals' }));
  assert.equal(after.length, before.length, 'a malformed source period is not exported or audited');
});

// The same query, but with what the database returned changed, to reach rows the fixture does not have.
const changing = (change) => Object.assign(Object.create(db), {
  run: async (query) => {
    const rows = await db.run(query);
    if (query?.SELECT?.from?.ref?.[0] === 'jod.mart.InvoiceLines') change(rows);
    return rows;
  },
});
// The files of a workbook (a zip of deflated entries), as text.
function unzip(file) {
  const files = {};
  for (let at = 0; file.readUInt32LE(at) === 0x04034b50;) {
    const size = file.readUInt32LE(at + 18);
    const name = file.readUInt16LE(at + 26);
    const start = at + 30 + name;
    files[file.toString('utf8', at + 30, start)] = inflateRawSync(file.subarray(start, start + size)).toString('utf8');
    at = start + size;
  }
  return files;
}
const bytes = async (out) => {
  const chunks = [];
  for await (const chunk of out.value) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('latin1');
};

test('an amount that is not known is a blank cell, not the text "null"', async () => {
  const altered = changing((rows) => { rows[0].net_document = null; });
  const csv = await bytes(await exportRows(altered, viewer, { companies: 'all', format: 'csv', expected_version: 1 }, 'TestService.Rows', { name: 'TestService' }));
  assert.ok(!csv.includes('null'));
  assert.match(csv, /FI-2026-1700000001,S001,,BHD\r\n/);
  // In the workbook too: the first data row's net_document (third column) is an empty cell, not 0 and not text.
  const out = await exportRows(altered, viewer, { companies: 'all', format: 'xlsx', expected_version: 1 }, 'TestService.Rows', { name: 'TestService' });
  const sheet = unzip(Buffer.from(await bytes(out), 'latin1'))['xl/worksheets/sheet1.xml'];
  const [, document, company, amount, currency] = sheet.match(/<row>(?:(?!<\/row>).)*<\/row>/g)[1].match(/<c\/>|<c(?: [^>]*)?>.*?<\/c>/g)
    .reduce((cells, cell) => [...cells, cell], [null]);
  assert.match(document, /FI-2026-1700000001/);
  assert.match(company, /S001/);
  assert.equal(amount, '<c/>', 'a blank cell');
  assert.match(currency, /BHD/);
});

test('an amount with a value but no currency stops the export and records nothing', async () => {
  const before = (await db.run(cds.ql.SELECT.from('jod.audit.Events'))).length;
  const altered = changing((rows) => { rows[0].currency_document = null; });
  await assert.rejects(exportRows(altered, viewer, { companies: 'all', format: 'csv', expected_version: 1 }, 'TestService.Rows', { name: 'TestService' }),
    /no currency/);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.audit.Events'))).length, before);
});

test('a value that is not a currency code stops the export before a file is written', async () => {
  for (const value of ['80.000', '80', 'bhd', 'B']) {
    const altered = changing((rows) => { rows[0].currency_document = value; });
    await assert.rejects(exportRows(altered, viewer, { companies: 'all', format: 'csv', expected_version: 1 }, 'TestService.Rows', { name: 'TestService' }),
      /no currency code/, value);
  }
});

test("a service cannot export another service's entity, and nothing is read", async () => {
  const calls = [];
  const watched = Object.assign(Object.create(db), { run: (...args) => { calls.push(args[0]); return db.run(...args); } });
  await assert.rejects(exportRows(watched, viewer, { companies: 'all', format: 'csv', expected_version: 1 }, 'TestService.Rows', { name: 'OtherService' }),
    /not an entity of OtherService/);
  assert.equal(calls.length, 0);
});

test('a decimal marked as a plain number is exported as a number, exact, with a blank when unknown', async () => {
  cds.model.definitions['TestService.Quantities'] = entity({
    elements: { ...entity().elements, net_local: element({ type: 'cds.Decimal', precision: 28, scale: 1, '@jod.number': true }) },
    '@jod.export.columns': ['document_key', 'net_local'],
  });
  const source = await db.run(cds.ql.SELECT.from('jod.mart.InvoiceLines').orderBy('document_key', 'company_code'));
  const altered = changing((rows) => { rows[1].net_local = null; });
  const out = await exportRows(altered, viewer, { companies: 'all', format: 'csv', expected_version: 1 }, 'TestService.Quantities', { name: 'TestService' });
  const lines = (await bytes(out)).split('\r\n').filter((line) => line && !line.includes('# '));
  assert.equal(lines[1], `${source[0].document_key},${source[0].net_local}`, 'the stored value, not rounded to a currency');
  assert.equal(lines[2], `${source[1].document_key},`);
  // A database that gives a plain decimal with fewer places than its column scale is padded, never rounded or cut.
  const shortened = changing((rows) => { rows[0].net_local = '25'; rows[1].net_local = '25.25'; });
  const padded = (await bytes(await exportRows(shortened, viewer, { companies: 'all', format: 'csv', expected_version: 1 },
    'TestService.Quantities', { name: 'TestService' }))).split('\r\n').filter((line) => line && !line.includes('# '));
  assert.equal(padded[1], `${source[0].document_key},25.0`);
  assert.equal(padded[2], `${source[1].document_key},25.25`);
  // Marked as both is a setting nobody can honour.
  cds.model.definitions['TestService.Quantities'].elements.net_local['@jod.currency'] = 'currency_document';
  await assert.rejects(exportRows(db, viewer, { companies: 'all', format: 'csv', expected_version: 1 }, 'TestService.Quantities', { name: 'TestService' }),
    /both @jod.number and @jod.currency/);
});

test('the audit record names the entity with its service', async () => {
  await run(viewer, 'TestService.Totals');
  const rows = await db.run(cds.ql.SELECT.from('jod.audit.Events').where({ action: 'export', subject: 'TestService.Totals' }));
  assert.ok(rows.length >= 1);
});

test('the date range is applied to the column the annotation names, whichever column that is', async () => {
  // A Date-typed column other than Invoiced's posting_date (declared so here; the table holds text in it).
  cds.model.definitions['TestService.OtherDate'] = entity({
    elements: { ...entity().elements, document_key: element({ type: 'cds.Date' }), posting_date: element() },
    '@jod.export.date': 'document_key',
  });
  const queries = [];
  const watching = Object.assign(Object.create(db), {
    run: async (query) => {
      if (query?.SELECT?.from?.ref?.[0] === 'jod.mart.InvoiceLines') queries.push(JSON.stringify(query.SELECT.where));
      return db.run(query);
    },
  });
  await exportRows(watching, viewer, { companies: 'all', format: 'csv', expected_version: 1, date_from: '1700-01-01', date_to: '1999-12-31' },
    'TestService.OtherDate', { name: 'TestService' });
  assert.equal(queries.length, 1);
  assert.match(queries[0], /document_key/);
  assert.doesNotMatch(queries[0], /posting_date/);
  // And it really is the filter: document keys FI-... fall outside a range of dates after them.
  const none = await exportRows(watching, viewer, { companies: 'all', format: 'csv', expected_version: 1, date_from: '2030-01-01', date_to: '2030-12-31' },
    'TestService.OtherDate', { name: 'TestService' });
  let text = '';
  for await (const chunk of none.value) text += chunk;
  assert.match(text, /# row_count,0/);
});

test('the 409 keeps its wording', async () => {
  await assert.rejects(run(viewer, 'TestService.Rows', { expected_version: 2 }), /refresh and export again/);
});

test('expected_version must be a positive integer before any live version comparison', async () => {
  for (const expected_version of [-1, 0, 1.5, '1', null, undefined]) {
    await assert.rejects(run(viewer, 'TestService.Rows', { expected_version }),
      (error) => error.status === 400, `expected_version ${String(expected_version)}`);
  }
});

test('a table that holds several measures exports only the measure asked for', async () => {
  // Another measure with the same company and the same version number, its rows different and never published.
  const other = { company_code: 'S001', period: '2026-01', basis: 'DOCUMENT', currency: 'BHD', lines: 7, total: '999.000' };
  const staged = await stageMeasure(db, 'paid', await loadSynthetic(db, 'invoiced'), [other], async () => [other]);
  assert.equal(staged.version, 1, 'the same version number as Invoiced\'s live version');
  const { text } = await run(viewer, 'TestService.Totals');
  assert.ok(!text.includes('999'), 'no row of the other measure');
  assert.ok(text.includes('# row_count,4'));
});
