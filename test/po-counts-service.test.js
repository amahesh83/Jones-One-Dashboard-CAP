import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import cds from '@sap/cds';
import { parseCsv } from '../srv/measures/csv.ts';
import { buildPoCounts, buildPoCountsFromLoad } from '../srv/core-po-counts.ts';
import { NO_SUPPLIER_LABEL } from '../srv/measures/po-counts.ts';
import { openLedgerInput } from '../srv/core-open-commitment.ts';
import { loadSynthetic } from '../load/synthetic.ts';
import { publishPoCounts, stagePoCounts } from '../srv/po-counts-publish.ts';
import { activeVersion } from '../srv/publish.ts';
import { grant, startServer } from './server.js';

const root = new URL('../parity/po-counts/', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const csv = (path) => {
  const [header, ...values] = parseCsv(read(path));
  return values.map((line) => Object.fromEntries(header.map((field, index) => [field, line[index]])));
};
const rows = csv('input/lines.csv');
const vendorRows = csv('input/vendor-lines.csv');
const expected = JSON.parse(read('expected.json'));
const options = {
  companies: ['S001', 'S002'], date_from: '2025-01-01', date_to: '2025-01-31',
  settings: { metric_revision: 'committed-v1', categories: ['PO'], included_states: ['ACTIVE'] },
};
const vendorOptions = { ...options, vendors: ['V1', 'V2'] };
const control = (company_code, row_count) => ({ company_code, date_from: options.date_from, date_to: options.date_to, complete: true, row_count });
const controls = {
  f07: [control('S001', 6), control('S002', 3)],
  vendors: [control('S001', 5), control('S002', 3)],
};

async function seedLoad(db, companies = ['S001', 'S002']) {
  const load_id = randomUUID();
  await db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({
    load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString(),
  }));
  const companyRows = companies.map((BUKRS) => ({
    load_id, source: 'synthetic', MANDT: '300', BUKRS, WAERS: 'JPY', BUTXT: `Synthetic ${BUKRS}`,
  }));
  await db.run(cds.ql.INSERT.into('jod.raw.T001').entries(companyRows));
  // V1 has a supplier name; V2 has none, so its name stays empty rather than guessed.
  await db.run(cds.ql.INSERT.into('jod.raw.LFA1').entries([
    { load_id, source: 'synthetic', MANDT: '300', LIFNR: 'V1', NAME1: 'Synthetic Supplier V1' },
  ]));
  return load_id;
}

test('PO counts publish current F07 and vendor results for scoped OData reads and CSV exports', async (t) => {
  const app = await startServer({
    viewer: { roles: ['DASH_Viewer'] }, admin: { roles: ['DASH_Viewer', 'DASH_Admin'] },
  });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001');
  await grant(app.db, 'admin', 'S001');
  const load_id = await seedLoad(app.db);
  const result = await buildPoCounts(app.db, load_id, rows, vendorRows, options, vendorOptions, controls);
  assert.deepEqual(result.groups, expected.groups);
  assert.deepEqual(result.vendor_po_counts, expected.vendor_po_counts);
  assert.deepEqual(result.coverage.map(({ company_code, f07_source_rows, vendor_source_rows }) =>
    [company_code, f07_source_rows, vendor_source_rows]), [['S001', 6, 5], ['S002', 3, 3]]);
  const staged = await stagePoCounts(app.db, load_id, result);
  assert.equal(staged.status, 'checked');
  await publishPoCounts(app.db, staged.version);

  const companyRead = await app.call('viewer', 'po-counts/Companies?companies=S001');
  assert.equal(companyRead.status, 200);
  assert.deepEqual(companyRead.body.value.map(({ company_code, date_from, date_to, po_headers, po_lines }) =>
    [company_code, date_from, date_to, po_headers, po_lines]), [['S001', '2025-01-01', '2025-01-31', 2, 4]]);
  const vendorRead = await app.call('admin', 'po-counts/Vendors?companies=S001');
  assert.equal(vendorRead.status, 200);
  assert.deepEqual(vendorRead.body.value.map(({ company_code, vendor_code, currency, po_count }) =>
    [company_code, vendor_code, currency, po_count]), expected.vendor_po_counts.filter(({ company_code }) => company_code === 'S001')
    .map(({ company_code, vendor_code, currency, po_count }) => [company_code, vendor_code, currency, po_count]));

  const companyExport = await app.call('viewer', "po-counts/exportCompanies(companies='S001',format='csv',expected_version=1)?$format=json");
  assert.equal(companyExport.status, 200, JSON.stringify(companyExport.body));
  const companyLines = companyExport.bytes.toString('utf8').replace(/^\uFEFF/, '').split('\r\n')
    .filter((line) => line && !line.startsWith('# '));
  assert.ok(companyLines.includes('S001,2025-01-01,2025-01-31,2,4'));
  const vendorExport = await app.call('admin', "po-counts/exportVendors(companies='S001',format='csv',expected_version=1)?$format=json");
  assert.equal(vendorExport.status, 200, JSON.stringify(vendorExport.body));
  const vendorLines = vendorExport.bytes.toString('utf8').replace(/^\uFEFF/, '').split('\r\n')
    .filter((line) => line && !line.startsWith('# '));
  assert.ok(vendorLines.includes('S001,Synthetic S001,2025-01-01,2025-01-31,V1,Synthetic Supplier V1,EUR,2'));
});

test('the vendor MART shows the NO_SUPPLIER bucket under its ruled label, never the sentinel', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db);
  // S002's second PO has a blank vendor: it is the NO_SUPPLIER bucket, still one of the source's vendor rows.
  const blankVendor = vendorRows.map((row) => (row.company_code === 'S002' && row.document_key === '2025/D2'
    ? { ...row, vendor_code: '' } : row));
  const result = await buildPoCounts(app.db, load_id, rows, blankVendor, options, { ...vendorOptions, vendors: ['V1', 'V2', 'NO_SUPPLIER'] }, controls);
  assert.deepEqual(result.vendor_po_counts.filter((row) => row.company_code === 'S002').map((row) => [row.vendor_code, row.po_count]),
    [['NO_SUPPLIER', 1], ['V1', 1]]);
  const staged = await stagePoCounts(app.db, load_id, result);
  assert.equal(staged.status, 'checked');
  await publishPoCounts(app.db, staged.version);

  const read = await app.db.run(cds.ql.SELECT.from('jod.mart.VendorPoCountGroups').where({ company_code: 'S002' }).orderBy('vendor_code'));
  assert.deepEqual(read.map((row) => [row.vendor_code, row.vendor_name]),
    [['NO_SUPPLIER', 'No supplier (internal transfer or blank)'], ['V1', 'Synthetic Supplier V1']],
    'the bucket keeps its ruled label; a real vendor keeps its supplier master name');
});

test('the ruled vendor label fits the MART column, and the view cannot drift from the one constant', () => {
  // The ruled label is 40 characters: a String(35) cast truncates it on HANA (SQLite does not enforce the length).
  assert.equal(NO_SUPPLIER_LABEL, 'No supplier (internal transfer or blank)');
  assert.ok(NO_SUPPLIER_LABEL.length > 35 && NO_SUPPLIER_LABEL.length <= 64);
  const source = readFileSync(new URL('../db/mart-po-counts.cds', import.meta.url), 'utf8');
  assert.match(source, /as String\(64\)\) as vendor_name/);
  assert.doesNotMatch(source, /String\(35\)/);
  assert.ok(source.includes(`'${NO_SUPPLIER_LABEL}'`), 'the view carries the same text as the constant');
});

test('PO counts preserve the selected company/date coverage while leaving empty groups absent', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S009');
  const load_id = await seedLoad(app.db, ['S009', 'S001', 'S002']);
  const emptyScope = { ...options, companies: ['S009'] };
  const emptyVendorScope = { ...vendorOptions, companies: ['S009'] };
  const emptyControls = {
    f07: [control('S009', 0)], vendors: [control('S009', 0)],
  };
  const result = await buildPoCounts(app.db, load_id, rows, vendorRows, emptyScope, emptyVendorScope, emptyControls);
  assert.deepEqual(result.groups, []);
  assert.deepEqual(result.vendor_po_counts, []);
  const staged = await stagePoCounts(app.db, load_id, result);
  assert.equal(staged.status, 'checked');
  await publishPoCounts(app.db, staged.version);
  const read = await app.call('viewer', 'po-counts/Companies?companies=S009');
  assert.equal(read.status, 200);
  assert.deepEqual(read.body.value, []);
});

test('the drop guard refuses a version that loses a company whose only control is its COVERAGE row', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const firstLoad = await seedLoad(app.db);
  const first = await buildPoCounts(app.db, firstLoad, rows, vendorRows, options, vendorOptions, controls);
  const staged = await stagePoCounts(app.db, firstLoad, first);
  assert.equal(staged.status, 'checked');
  await publishPoCounts(app.db, staged.version);
  assert.equal(await activeVersion(app.db, 'po-counts'), staged.version);

  // The second load covers S001 only. Its COVERAGE marker is the company's only ControlTotals row, and
  // dropping S002's is exactly what the guard must refuse (ignoring COVERAGE as a "marker" would not).
  const secondLoad = await seedLoad(app.db);
  const one = ['S001'];
  const second = await buildPoCounts(app.db, secondLoad, rows.filter((row) => row.company_code === 'S001'),
    vendorRows.filter((row) => row.company_code === 'S001'), { ...options, companies: one },
    { ...vendorOptions, companies: one }, { f07: [control('S001', 6)], vendors: [control('S001', 5)] });
  const next = await stagePoCounts(app.db, secondLoad, second);
  assert.equal(next.status, 'checked');
  await assert.rejects(publishPoCounts(app.db, next.version),
    /Version drops published company and month groups: S002 ALL/);
  assert.equal(await activeVersion(app.db, 'po-counts'), staged.version, 'the last good version stays live');
});

test('an all-listed population publishes PO count coverage: the listed rows explain the empty groups', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await loadSynthetic(app.db, 'committed');
  await app.db.run(cds.ql.UPDATE('jod.raw.EKKO').set({ BSTYP: 'X' }).where({ load_id }));
  const { excluded } = await openLedgerInput(app.db, load_id, '2026');
  const sourceRows = [...new Set(excluded.map((row) => row.company_code))].map((company_code) => ({
    company_code, rows: excluded.filter((row) => row.company_code === company_code).length }));
  const result = await buildPoCountsFromLoad(app.db, load_id, '2026', sourceRows, []);
  assert.deepEqual([result.groups, result.vendor_po_counts], [[], []]);
  assert.deepEqual(result.coverage.map((row) => [row.company_code, row.f07_source_rows, row.vendor_source_rows]),
    [['S003', 2, 2], ['S004', 1, 1]]);
  const staged = await stagePoCounts(app.db, load_id, result);
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishPoCounts(app.db, staged.version);
});

test('PO counts refuse non-synthetic source loads before writing count rows', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = randomUUID();
  await app.db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({
    load_id, source: 'sap', client: '300', loaded_at: new Date().toISOString(),
  }));
  await assert.rejects(buildPoCounts(app.db, load_id, rows, vendorRows, options, vendorOptions, controls), /synthetic canonical ledgers only/);
  const stored = await app.db.run(cds.ql.SELECT.from('jod.core.PoCountGroups').where({ load_id }));
  assert.deepEqual(stored, []);
});

test('PO counts require independent source controls and refuse an incomplete vendor selection', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db);
  await assert.rejects(buildPoCounts(app.db, load_id, rows.filter(({ company_code }) => company_code !== 'S001'), vendorRows,
    options, vendorOptions, controls), /F07 source row count does not match canonical input/);
  await assert.rejects(buildPoCounts(app.db, load_id, rows, vendorRows.filter(({ company_code }) => company_code !== 'S001'),
    options, vendorOptions, controls), /Vendor source row count does not match canonical input/);
  await assert.rejects(buildPoCounts(app.db, load_id, rows, vendorRows, options,
    { ...vendorOptions, vendors: ['V1'] }, controls), /omits eligible source vendors/);
  await assert.rejects(buildPoCounts(app.db, load_id, rows, vendorRows, options, vendorOptions,
    { ...controls, f07: controls.f07.filter(({ company_code }) => company_code !== 'S001') }), /Missing F07 source control/);
  await assert.rejects(buildPoCounts(app.db, load_id, rows, vendorRows, options, vendorOptions,
    { ...controls, vendors: controls.vendors.filter(({ company_code }) => company_code !== 'S001') }), /Missing Vendor source control/);
  const stored = await app.db.run(cds.ql.SELECT.from('jod.core.PoCountCoverage').where({ load_id }));
  assert.deepEqual(stored, []);
});

// One synthetic ledger carrying the three value shapes real data mixes: the same document key in two
// companies (separate counts), a PO whose only line is deleted (in F07 headers, out of vendor counts),
// and a blank vendor (the NO_SUPPLIER bucket).
const scenarioLine = (company_code, document_key, item_state, vendor_code) => ({
  company_code, document_key, line_key: '10', document_date: '2025-01-10',
  document_category: 'PO', item_state, vendor_code, currency: 'EUR',
});
const scenarioLines = [
  scenarioLine('S001', 'DUP', 'ACTIVE', 'V1'),
  scenarioLine('S002', 'DUP', 'ACTIVE', 'V1'),
  scenarioLine('S001', 'DEL', 'DELETED', 'V2'),
  scenarioLine('S001', 'BLANK', 'ACTIVE', ''),
];
const scenarioControls = {
  f07: [control('S001', 3), control('S002', 1)], vendors: [control('S001', 3), control('S002', 1)],
};
const scenarioVendorOptions = { ...vendorOptions, vendors: ['V1', 'V2', 'NO_SUPPLIER'] };

test('CORE equals calculated for the sentinel, cross-company duplicate and deleted-only shapes together', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db);
  const result = await buildPoCounts(app.db, load_id, scenarioLines, scenarioLines, options, scenarioVendorOptions, scenarioControls);
  assert.deepEqual(result.groups, [
    { company_code: 'S001', po_headers: 3, po_lines: 3 },
    { company_code: 'S002', po_headers: 1, po_lines: 1 },
  ]);
  assert.deepEqual(result.vendor_po_counts.map((row) => [row.company_code, row.vendor_code, row.currency, row.po_count]), [
    ['S001', 'NO_SUPPLIER', 'EUR', 1], ['S001', 'V1', 'EUR', 1], ['S002', 'V1', 'EUR', 1],
  ]);
  const staged = await stagePoCounts(app.db, load_id, result);
  assert.equal(staged.status, 'checked');
  await publishPoCounts(app.db, staged.version);
});

// The shape a different driver answers in: counts as strings, dates as JS Dates, codes padded, fields
// reordered. The stage must still see the calculated rows — this is the read-back the live (HANA) stage
// refused, which no SQLite-shaped test could show.
function hanaShapedDb(db) {
  return {
    run: async (...args) => {
      const rows = await db.run(...args);
      if (!Array.isArray(rows) || !/PoCountCoverage|PoCountGroups|VendorPoCountGroups/.test(JSON.stringify(args[0] ?? ''))) return rows;
      return rows.map((row) => Object.fromEntries(Object.entries(row).reverse().map(([key, value]) => [key,
        typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? new Date(`${value.slice(0, 10)}T00:00:00.000Z`)
          : typeof value === 'number' ? String(value)
            : typeof value === 'string' ? `${value}  ` : value])));
    },
    tx: (...args) => db.tx(...args),
  };
}

test('the stage accepts HANA-shaped CORE read-backs (string counts, Date objects, padded codes)', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db);
  const result = await buildPoCounts(app.db, load_id, scenarioLines, scenarioLines, options, scenarioVendorOptions, scenarioControls);
  const staged = await stagePoCounts(hanaShapedDb(app.db), load_id, result);
  assert.equal(staged.status, 'checked');
});

test('the stage refuses a blank CORE coverage count even when the calculated count is zero', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db, ['S009', 'S001', 'S002']);
  const scope = { ...options, companies: ['S009'] };
  const scopeVendors = { ...vendorOptions, companies: ['S009'] };
  const scopeControls = { f07: [control('S009', 0)], vendors: [control('S009', 0)] };
  const result = await buildPoCounts(app.db, load_id, rows, vendorRows, scope, scopeVendors, scopeControls);
  const blankCoverage = {
    run: async (...args) => {
      const resultRows = await app.db.run(...args);
      if (!Array.isArray(resultRows) || !/PoCountCoverage/.test(JSON.stringify(args[0] ?? ''))) return resultRows;
      return resultRows.map((row) => ({ ...row, f07_source_rows: '' }));
    },
    tx: (...args) => app.db.tx(...args),
  };
  await assert.rejects(stagePoCounts(blankCoverage, load_id, result), (error) => {
    assert.match(error.message, /^PO count CORE rows differ from the calculated results \(/);
    assert.match(error.message, /coverage: coreRows=1 calcRows=1 onlyCore=0 onlyCalc=0 differing=1 dupCore=0 dupCalc=0/);
    return true;
  });
  assert.deepEqual(await app.db.run(cds.ql.SELECT.from('jod.mart.ControlTotals').where({ measure: 'po-counts' })), []);
});

test('a tampered CORE row still refuses the stage, with a counts-only diagnostic and no codes or values', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db);
  const result = await buildPoCounts(app.db, load_id, scenarioLines, scenarioLines, options, scenarioVendorOptions, scenarioControls);
  await app.db.run(cds.ql.UPDATE('jod.core.VendorPoCountGroups').set({ po_count: 999 })
    .where({ load_id, company_code: 'S001', vendor_code: 'V1', currency: 'EUR' }));
  await app.db.run(cds.ql.DELETE.from('jod.core.PoCountGroups').where({ load_id, company_code: 'S002' }));
  await assert.rejects(stagePoCounts(app.db, load_id, result), (error) => {
    assert.match(error.message, /^PO count CORE rows differ from the calculated results \(/);
    assert.match(error.message, /coverage: coreRows=2 calcRows=2 onlyCore=0 onlyCalc=0 differing=0 dupCore=0 dupCalc=0/);
    assert.match(error.message, /groups: coreRows=1 calcRows=2 onlyCore=0 onlyCalc=1 differing=0 dupCore=0 dupCalc=0/);
    assert.match(error.message, /vendors: coreRows=3 calcRows=3 onlyCore=0 onlyCalc=0 differing=1 dupCore=0 dupCalc=0/);
    assert.doesNotMatch(error.message, /V1|V2|NO_SUPPLIER|EUR|999|Synthetic/);
    return true;
  });
});
