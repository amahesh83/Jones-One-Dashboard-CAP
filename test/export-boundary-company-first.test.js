// Company First export boundary, version-pin and Allocation export contracts.
// Synthetic rows only, in-memory SQLite, through the real annotated export service.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import test, { after } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import cds from '@sap/cds';
import { buildAllocation } from '../srv/core-allocation.ts';
import { publishAllocation as publishAllocationVersion, stageAllocation } from '../srv/allocation-publish.ts';
import { exportLimits, exportRows } from '../srv/export.ts';
import { addUser, grant, startServer } from './server.js';

const { SELECT, INSERT, UPDATE, DELETE } = cds.ql;

function parseCsv(text) {
  assert.ok(text.startsWith('\uFEFF'), 'UTF-8 BOM');
  const records = [];
  let field = '';
  let record = [];
  let quoted = false;
  const body = text.slice(1);
  for (let index = 0; index < body.length;) {
    const char = body[index];
    if (quoted) {
      if (char === '"' && body[index + 1] === '"') { field += '"'; index += 2; continue; }
      if (char === '"') { quoted = false; index += 1; continue; }
      field += char; index += 1; continue;
    }
    if (char === '"') { quoted = true; index += 1; continue; }
    if (char === ',') { record.push(field); field = ''; index += 1; continue; }
    if (char === '\r' && body[index + 1] === '\n') {
      record.push(field); records.push(record); record = []; field = ''; index += 2; continue;
    }
    assert.notEqual(char, '\n', 'bare LF outside quotes');
    field += char; index += 1;
  }
  assert.equal(quoted, false, 'quotes closed');
  assert.equal(field, '');
  const nonBlank = records.filter((entry) => !(entry.length === 1 && entry[0] === ''));
  const notes = new Map(nonBlank.filter((entry) => entry[0].startsWith('# ')).map((entry) => [entry[0].slice(2), entry[1] ?? '']));
  const [header, ...rows] = nonBlank.filter((entry) => !entry[0].startsWith('# '));
  return { notes, header, rows };
}

function unzip(bytes) {
  const files = new Map();
  let at = 0;
  while (at + 4 <= bytes.length && bytes.readUInt32LE(at) === 0x04034b50) {
    assert.equal(bytes.readUInt16LE(at + 8), 8, 'deflate method');
    const compressed = bytes.readUInt32LE(at + 18);
    const nameLen = bytes.readUInt16LE(at + 26);
    const extraLen = bytes.readUInt16LE(at + 28);
    const name = bytes.toString('utf8', at + 30, at + 30 + nameLen);
    const start = at + 30 + nameLen + extraLen;
    files.set(name, inflateRawSync(bytes.subarray(start, start + compressed)).toString('utf8'));
    at = start + compressed;
  }
  return files;
}

function decodeXml(text) {
  return text.replaceAll('&quot;', '"').replaceAll('&gt;', '>').replaceAll('&lt;', '<')
    .replaceAll('&#13;', '\r').replaceAll('&amp;', '&');
}

function sheetRows(xml) {
  return [...xml.matchAll(/<row>(.*?)<\/row>/g)].map(([, inner]) =>
    [...inner.matchAll(/<c\/>|<c(?: [^>]*)?>[\s\S]*?<\/c>/g)].map(([cell]) => {
      if (cell === '<c/>') return { type: 'empty', value: '' };
      const inline = /^<c t="inlineStr"><is><t xml:space="preserve">([\s\S]*?)<\/t><\/is><\/c>$/.exec(cell);
      if (inline) return { type: 'text', value: decodeXml(inline[1]) };
      const numeric = /^<c><v>(-?\d+(?:\.\d+)?)<\/v><\/c>$/.exec(cell);
      assert.ok(numeric, `unexpected cell ${cell}`);
      return { type: 'number', value: numeric[1] };
    }));
}

const exportEvents = (db) => db.run(SELECT.from('jod.audit.Events').where({ action: 'export' }).orderBy('at'));
const clearExportEvents = (db) => db.run(DELETE.from('jod.audit.Events').where({ action: 'export' }));

const currencies = { EUR: 2, BHD: 3, JPY: 0 };
const options = { currency_decimals: currencies, rounding: 'HALF_EVEN' };

async function seedLoad(db) {
  const load_id = randomUUID();
  await db.run(INSERT.into('jod.raw.Loads').entries({
    load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString(),
  }));
  await db.run(INSERT.into('jod.raw.TCURX').entries(Object.entries(currencies).map(([CURRKEY, CURRDEC]) => ({
    load_id, source: 'synthetic', CURRKEY, CURRDEC,
  }))));
  return load_id;
}

async function publishFixture(db, { lines, accounts, companies, totals }) {
  const load_id = await seedLoad(db);
  const built = await buildAllocation(db, load_id, lines, accounts, options, { companies, source_totals: totals });
  const staged = await stageAllocation(db, load_id, built);
  assert.equal(staged.status, 'checked', staged.problem);
  await publishAllocationVersion(db, staged.version);
  return { version: staged.version, load_id };
}

const account = (line, extra = {}) => ({
  company_code: line.company_code, document_key: line.document_key, line_key: line.line_key,
  account_line: '001', distribution: 'SINGLE', share: '1', cost_center: 'CC10', wbs_element: '', gl_account: '600000', ...extra,
});

const richLines = [
  { company_code: 'C001', document_key: 'PO-EUR', line_key: '10', basis: 'DOCUMENT', currency: 'EUR', amount: '12.34', category: 'PO' },
  { company_code: 'C001', document_key: 'PO-BHD', line_key: '10', basis: 'DOCUMENT', currency: 'BHD', amount: '2.345', category: 'PO' },
  { company_code: 'C001', document_key: 'PO-JPY', line_key: '10', basis: 'DOCUMENT', currency: 'JPY', amount: '1500', category: 'CONTRACT' },
  { company_code: 'C001', document_key: '=1+1', line_key: '10', basis: 'DOCUMENT', currency: 'EUR', amount: '0.05', category: 'PO' },
  { company_code: 'C001', document_key: 'PO-NOACC', line_key: '10', basis: 'DOCUMENT', currency: 'EUR', amount: '3.00', category: 'PO' },
  { company_code: 'C002', document_key: 'PO-C002', line_key: '10', basis: 'DOCUMENT', currency: 'EUR', amount: '5.00', category: 'PO' },
];
const richAccounts = richLines.filter((line) => line.document_key !== 'PO-NOACC')
  .map((line) => account(line, line.document_key === '=1+1' ? { cost_center: '=2+2' } : {}));
const richControls = {
  companies: [
    { company_code: 'C001', source_line_count: 5, account_row_count: 4 },
    { company_code: 'C002', source_line_count: 1, account_row_count: 1 },
  ],
  source_totals: [
    { company_code: 'C001', period: 'ALL', basis: 'DOCUMENT', currency: 'BHD', lines: 1, total: '2.345' },
    { company_code: 'C001', period: 'ALL', basis: 'DOCUMENT', currency: 'EUR', lines: 3, total: '15.39' },
    { company_code: 'C001', period: 'ALL', basis: 'DOCUMENT', currency: 'JPY', lines: 1, total: '1500' },
    { company_code: 'C002', period: 'ALL', basis: 'DOCUMENT', currency: 'EUR', lines: 1, total: '5.00' },
  ],
};

const richApp = await startServer({
  viewer: { roles: ['DASH_Viewer'] },
  limited: { roles: ['DASH_Viewer'] },
  outsider: { roles: ['DASH_Viewer'] },
  revoked: { roles: ['DASH_Viewer'] },
});
after(richApp.stop);
await grant(richApp.db, 'viewer', 'C001', 'C002');
await grant(richApp.db, 'limited', 'C001');
await grant(richApp.db, 'outsider', 'C003');
await grant(richApp.db, 'revoked', 'C001', 'C002');
const richVersion = (await publishFixture(richApp.db, {
  lines: richLines, accounts: richAccounts, companies: richControls.companies, totals: richControls.source_totals,
})).version;

test('Allocation exportCoverage/Groups/Lines: CSV and XLSX values, scope, exact currency strings and formula safety', async () => {
  await clearExportEvents(richApp.db);
  const { db, call } = richApp;

  for (const entity of ['Coverage', 'Groups', 'Lines']) {
    const csvResponse = await call('limited', `allocation/export${entity}(companies='C001',format='csv',expected_version=${richVersion})`);
    assert.equal(csvResponse.status, 200, `${entity} CSV: ${JSON.stringify(csvResponse.body)}`);
    assert.equal(csvResponse.headers.get('content-disposition'), `attachment; filename="jod_allocation-${entity.toLowerCase()}_v${richVersion}.csv"`);
    assert.match(csvResponse.headers.get('cache-control') ?? '', /\bno-store\b/);
    assert.equal(csvResponse.headers.get('pragma'), 'no-cache');
    const parsed = parseCsv(csvResponse.bytes.toString('utf8'));
    assert.equal(parsed.notes.get('data_version'), String(richVersion));
    assert.equal(parsed.notes.get('companies'), 'C001');
    assert.equal(parsed.notes.get('company_names'), 'withheld');
    assert.equal(parsed.notes.get('status'), 'unaudited management information');
  }

  const coverage = parseCsv((await call('limited', `allocation/exportCoverage(companies='C001',format='csv',expected_version=${richVersion})`)).bytes.toString('utf8'));
  assert.deepEqual(coverage.header, ['company_code', 'source_line_count', 'account_row_count']);
  assert.deepEqual(coverage.rows, [['C001', '5', '4']]);
  assert.equal(coverage.notes.get('row_count'), '1');

  const groups = parseCsv((await call('viewer', `allocation/exportGroups(companies='C001',format='csv',expected_version=${richVersion})`)).bytes.toString('utf8'));
  assert.deepEqual(groups.header, ['company_code', 'basis', 'currency', 'category', 'source_line_count',
    'allocated_share_count', 'unassigned_line_count', 'source_total', 'allocated_total']);
  assert.deepEqual(groups.rows, [
    ['C001', 'DOCUMENT', 'BHD', 'PO', '1', '1', '0', '2.345', '2.345'],
    ['C001', 'DOCUMENT', 'EUR', 'PO', '3', '3', '1', '15.39', '15.39'],
    ['C001', 'DOCUMENT', 'JPY', 'CONTRACT', '1', '1', '0', '1500', '1500'],
  ], 'one row per company/basis/currency/category with currency-specific exact amounts');

  const lines = parseCsv((await call('limited', `allocation/exportLines(companies='C001',format='csv',expected_version=${richVersion})`)).bytes.toString('utf8'));
  assert.equal(lines.rows.length, 5);
  assert.equal(lines.notes.get('row_count'), '5');
  const lineBy = (document) => lines.rows.find((cells) => cells[1] === document || cells[1] === `'${document}`);
  assert.ok(lineBy('PO-EUR'), 'EUR line present');
  const expectedAmounts = { 'PO-EUR': ['PO', 'EUR', '12.34'], 'PO-BHD': ['PO', 'BHD', '2.345'],
    'PO-JPY': ['CONTRACT', 'JPY', '1500'], '=1+1': ['PO', 'EUR', '0.05'], 'PO-NOACC': ['PO', 'EUR', '3.00'] };
  for (const [document, [category, currency, amount]] of Object.entries(expectedAmounts)) {
    const cells = lineBy(document);
    assert.equal(cells[5], category);
    assert.equal(cells[6], currency);
    assert.equal(cells[29], amount, document);
  }
  // Formula-looking text is prefixed in CSV; blank assignment keys stay empty cells.
  const formulaLine = lineBy('=1+1');
  assert.equal(formulaLine[1], "'=1+1");
  assert.equal(formulaLine[7], "'=2+2");
  const unassigned = lineBy('PO-NOACC');
  assert.deepEqual(unassigned.slice(4, 10), ['', 'PO', 'EUR', '', '', '']);
  for (const cells of lines.rows) {
    assert.doesNotMatch(cells[1], /^[\t\r]|^\s*[=+\-@]/);
    assert.doesNotMatch(cells[7], /^[\t\r]|^\s*[=+\-@]/);
  }
  assert.ok(lines.rows.every((cells) => !cells.includes('C002')), 'limited scope excludes other company');

  const xlsx = await call('limited', `allocation/exportLines(companies='C001',format='xlsx',expected_version=${richVersion})`);
  assert.equal(xlsx.status, 200);
  assert.equal(xlsx.headers.get('content-disposition'), `attachment; filename="jod_allocation-lines_v${richVersion}.xlsx"`);
  const files = unzip(xlsx.bytes);
  assert.deepEqual([...files.keys()], ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml',
    'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']);
  for (const xml of files.values()) assert.equal(xml.includes('<f>'), false, 'no formula cells');
  const rows = sheetRows(files.get('xl/worksheets/sheet1.xml'));
  assert.equal(rows.length, 6, 'header plus five scoped rows');
  const xlsxFormula = rows.find((cells) => cells[1]?.value === '=1+1');
  assert.deepEqual(xlsxFormula.slice(1, 2).concat(xlsxFormula.slice(7, 10)).map((cell) => [cell.type, cell.value]), [
    ['text', '=1+1'], ['text', '=2+2'], ['empty', ''], ['text', '600000'],
  ]);
  assert.deepEqual(xlsxFormula[29], { type: 'number', value: '0.05' }, 'amount is a typed numeric cell');
  const xlsxUnassigned = rows.find((cells) => cells[1]?.value === 'PO-NOACC');
  assert.equal(xlsxUnassigned[4].type, 'empty', 'blank account_line is an empty cell');
  assert.deepEqual(xlsxUnassigned[29], { type: 'number', value: '3.00' });
  const about = new Map(sheetRows(files.get('xl/worksheets/sheet2.xml')).map((cells) => [cells[0].value, cells[1]?.value]));
  assert.deepEqual([about.get('view'), about.get('data_version'), about.get('companies'), about.get('row_count')],
    ['Allocation shares with account-assignment fields', String(richVersion), 'C001', '5']);

  const groupsXlsx = unzip((await call('viewer', `allocation/exportGroups(companies='C001',format='xlsx',expected_version=${richVersion})`)).bytes);
  const groupRows = sheetRows(groupsXlsx.get('xl/worksheets/sheet1.xml'));
  assert.deepEqual(groupRows[0].map((cell) => cell.value), groups.header);
  assert.deepEqual(groupRows[1].slice(4).map((cell) => [cell.type, cell.value]), [
    ['number', '1'], ['number', '1'], ['number', '0'], ['number', '2.345'], ['number', '2.345'],
  ], 'counts and exact currency amounts are numeric cells');
  assert.deepEqual(groupRows[3].slice(7).map((cell) => [cell.type, cell.value]),
    [['number', '1500'], ['number', '1500']], 'zero-decimal JPY stays numeric without decimals');

  const events = await exportEvents(db);
  assert.ok(events.length >= 6);
  const single = events.find((entry) => entry.subject === 'AllocationService.Lines' && entry.user_id === 'limited');
  assert.deepEqual([single.row_count, single.version, single.filter], [5, richVersion, null]);
  const canonical = JSON.stringify({ companies: 'C001', date_from: '', date_to: '', format: 'csv' });
  assert.equal(events.find((entry) => entry.subject === 'AllocationService.Coverage' && entry.user_id === 'limited').filter_hash,
    createHash('sha256').update(canonical).digest('hex'));
  for (const event of events) {
    // Not the record's id and time, which are generated: a time such as 05:58:12.345 holds "12.34" by chance.
    const text = JSON.stringify({ ...event, ID: undefined, at: undefined });
    for (const secret of ['C001', 'C002', '12.34', 'PO-EUR']) assert.equal(text.includes(secret), false, `audit has ${secret}`);
  }
});

test('Allocation export refusals: 409, 424, 403/revoked, 400 and no file or audit leak', async () => {
  await clearExportEvents(richApp.db);
  const { db, call } = richApp;
  const responseHasFile = (response) => response.headers.get('content-disposition') !== null
    || (Buffer.isBuffer(response.bytes) && (response.bytes.includes(Buffer.from('\uFEFF')) || response.bytes.length > 1000
      && response.bytes.subarray(0, 2).toString('latin1') === 'PK'));
  const refused = async (user, path, status, code) => {
    const response = await call(user, path);
    assert.equal(response.status, status, `${user} ${path}: ${JSON.stringify(response.body)}`);
    assert.equal(responseHasFile(response), false, `${user} ${path}: no file`);
    if (code) assert.equal(response.body.error?.code, code, `${user} ${path}`);
    return response;
  };
  const linesPath = (companies, extra = '', version = richVersion) =>
    `allocation/exportLines(companies='${companies}',${extra}format='csv',expected_version=${version})`;

  await refused(null, linesPath('all'), 401);
  for (const entity of ['Coverage', 'Groups', 'Lines']) {
    await refused('outsider', `allocation/export${entity}(companies='C003',format='csv',expected_version=${richVersion})`,
      424, 'SourceNotPublished');
  }
  await refused('limited', linesPath('C002'), 403);
  await refused('limited', linesPath('C001,C002'), 403, '403');
  await refused('viewer', linesPath('C999'), 403);
  await refused('viewer', `allocation/exportGroups(companies='C001',format='pdf',expected_version=${richVersion})`, 400);
  await refused('viewer', `allocation/exportGroups(companies='C001',format='csv')`, 400);
  await refused('viewer', linesPath('C001', '', 0), 400);
  await refused('viewer', linesPath('C001', '', richVersion + 1), 409, 'VersionChanged');

  // Revoking a company between requests fails closed on the next export; `all` then contains only the held company.
  await db.run(DELETE.from('jod.access.UserCompanies').where({ user_id: 'revoked', company_code: 'C002' }));
  await refused('revoked', linesPath('C002'), 403);
  await refused('revoked', linesPath('C001,C002'), 403);
  assert.equal((await exportEvents(db)).length, 0, 'refusals write no export audit row');

  const narrowed = await call('revoked', linesPath('all'));
  assert.equal(narrowed.status, 200, JSON.stringify(narrowed.body));
  const parsed = parseCsv(narrowed.bytes.toString('utf8'));
  assert.equal(parsed.notes.get('companies'), 'C001');
  assert.equal(parsed.notes.get('row_count'), '5');
  assert.ok(parsed.rows.every((cells) => cells[0] === 'C001' && !cells.includes('C002')));
  assert.equal((await exportEvents(db)).length, 1);

  await db.run(DELETE.from('jod.access.UserCompanies').where({ user_id: 'revoked', company_code: 'C001' }));
  await refused('revoked', linesPath('all'), 403);
  assert.equal((await exportEvents(db)).length, 1, 'the later refusal adds no audit row');
});

test('Allocation export boundaries: 4,999 and 5,000 rows succeed fully; 5,001 refuses with no file, no audit and clean narrow retry', async (t) => {
  // The limit of a CSV file is 500,000 rows (test/export-paged.test.js). The boundary is checked here at 5,000.
  const limit = exportLimits.csv;
  exportLimits.csv = 5000;
  t.after(() => { exportLimits.csv = limit; });
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const { db, call } = app;
  await grant(db, 'viewer', 'C001', 'C002');
  const boundary = async (companyCount) => {
    const lines = Array.from({ length: companyCount }, (_, index) => ({
      company_code: 'C001', document_key: `P${String(index).padStart(9, '0')}`, line_key: '10', basis: 'DOCUMENT',
      currency: 'EUR', amount: '1.00', category: `C${String(index).padStart(4, '0')}`,
    }));
    lines.push({ company_code: 'C002', document_key: 'P000000000', line_key: '10', basis: 'DOCUMENT',
      currency: 'EUR', amount: '1.00', category: 'X0001' });
    const accounts = lines.map((line) => account(line, { cost_center: 'CC01' }));
    const totals = [
      { company_code: 'C001', period: 'ALL', basis: 'DOCUMENT', currency: 'EUR', lines: companyCount, total: `${companyCount}.00` },
      { company_code: 'C002', period: 'ALL', basis: 'DOCUMENT', currency: 'EUR', lines: 1, total: '1.00' },
    ];
    const companies = [
      { company_code: 'C001', source_line_count: companyCount, account_row_count: companyCount },
      { company_code: 'C002', source_line_count: 1, account_row_count: 1 },
    ];
    return (await publishFixture(db, { lines, accounts, companies, totals })).version;
  };
  const csvExport = (entity, version, companies = 'C001') =>
    call('viewer', `allocation/export${entity}(companies='${companies}',format='csv',expected_version=${version})`);
  const xlsxExport = (entity, version, companies = 'C001') =>
    call('viewer', `allocation/export${entity}(companies='${companies}',format='xlsx',expected_version=${version})`);

  // 4,999: below the cap, both Groups and Lines export every row.
  const v4999 = await boundary(4999);
  for (const entity of ['Groups', 'Lines']) {
    const response = await csvExport(entity, v4999);
    assert.equal(response.status, 200, `${entity} 4,999: ${JSON.stringify(response.body)}`);
    const parsed = parseCsv(response.bytes.toString('utf8'));
    assert.equal(parsed.rows.length, 4999);
    assert.equal(parsed.notes.get('row_count'), '4999');
    const last = parsed.rows.at(-1);
    assert.equal(last[0], 'C001');
    assert.equal(last[entity === 'Groups' ? 3 : 1], entity === 'Groups' ? 'C4998' : 'P000004998', 'last row present');
  }

  // 5,000: exactly at the cap, CSV and XLSX succeed with all rows and an honest count.
  const v5000 = await boundary(5000);
  for (const entity of ['Groups', 'Lines']) {
    const response = await csvExport(entity, v5000);
    assert.equal(response.status, 200, `${entity} 5,000: ${JSON.stringify(response.body)}`);
    const parsed = parseCsv(response.bytes.toString('utf8'));
    assert.equal(parsed.rows.length, 5000);
    assert.equal(parsed.notes.get('row_count'), '5000');
    const last = parsed.rows.at(-1);
    assert.equal(last[0], 'C001');
    assert.equal(last[entity === 'Groups' ? 3 : 1], entity === 'Groups' ? 'C4999' : 'P000004999', 'last row present');
  }
  for (const entity of ['Groups', 'Lines']) {
    const response = await xlsxExport(entity, v5000);
    assert.equal(response.status, 200, `${entity} XLSX 5,000: ${JSON.stringify(response.body)}`);
    const files = unzip(response.bytes);
    const sheet = files.get('xl/worksheets/sheet1.xml');
    assert.equal((sheet.match(/<row>/g) ?? []).length, 5001, `${entity}: header plus 5,000 rows`);
    const about = new Map(sheetRows(files.get('xl/worksheets/sheet2.xml')).map((cells) => [cells[0].value, cells[1]?.value]));
    assert.equal(about.get('row_count'), '5000');
  }
  const beforeRefusal = (await exportEvents(db)).length;

  // 5,001: refused whole, no partial file, clear guidance, no audit row; narrow retry still works.
  const v5001 = await boundary(5001);
  for (const [entity, format, callExport] of [
    ['Groups', 'csv', csvExport], ['Lines', 'csv', csvExport], ['Groups', 'xlsx', xlsxExport], ['Lines', 'xlsx', xlsxExport],
  ]) {
    const response = await callExport(entity, v5001);
    assert.equal(response.status, 422, `${entity} ${format} 5,001: ${JSON.stringify(response.body)}`);
    assert.equal(response.body.error?.code, 'TooManyRows');
    assert.match(response.body.error?.message ?? '', /Narrow the filter/);
    assert.match(response.body.error?.message ?? '', /5,000 rows/);
    assert.equal(response.headers.get('content-disposition'), null);
    assert.equal(response.bytes.includes(Buffer.from('company_code')), false, 'no partial CSV header');
    assert.notEqual(response.bytes.subarray(0, 2).toString('latin1'), 'PK', 'no partial XLSX archive');
    assert.equal(response.body.value, undefined, 'no rows returned');
  }
  assert.equal((await exportEvents(db)).length, beforeRefusal, 'the refused 5,001 export writes no audit row');

  const narrow = await csvExport('Lines', v5001, 'C002');
  assert.equal(narrow.status, 200, JSON.stringify(narrow.body));
  const narrowCsv = parseCsv(narrow.bytes.toString('utf8'));
  assert.deepEqual([narrowCsv.rows.length, narrowCsv.notes.get('row_count'), narrowCsv.rows[0][0]], [1, '1', 'C002']);
  const after = await exportEvents(db);
  assert.equal(after.length, beforeRefusal + 1);
  assert.deepEqual([after.at(-1).subject, after.at(-1).row_count, after.at(-1).version],
    ['AllocationService.Lines', 1, v5001]);
});

test('a publish during export cannot mix versions; stale failure cannot overwrite a successful new-version export', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const { db, call } = app;
  await grant(db, 'viewer', 'C001', 'C002');
  const dataset = (c001Amount, c002Amount) => {
    const lines = [
      { company_code: 'C001', document_key: 'P1', line_key: '10', basis: 'DOCUMENT', currency: 'EUR', amount: c001Amount, category: 'PO' },
      { company_code: 'C002', document_key: 'P2', line_key: '10', basis: 'DOCUMENT', currency: 'EUR', amount: c002Amount, category: 'PO' },
    ];
    const accounts = lines.map((line) => account(line));
    const companies = [
      { company_code: 'C001', source_line_count: 1, account_row_count: 1 },
      { company_code: 'C002', source_line_count: 1, account_row_count: 1 },
    ];
    const totals = [
      { company_code: 'C001', period: 'ALL', basis: 'DOCUMENT', currency: 'EUR', lines: 1, total: c001Amount },
      { company_code: 'C002', period: 'ALL', basis: 'DOCUMENT', currency: 'EUR', lines: 1, total: c002Amount },
    ];
    return { lines, accounts, companies, totals };
  };
  const v1 = (await publishFixture(db, dataset('12.34', '5.00'))).version;
  await clearExportEvents(db);
  const user = new cds.User({ id: 'viewer', roles: ['DASH_Viewer'] });
  let published = false;
  const changing = Object.assign(Object.create(db), {
    run: async (query) => {
      const rows = await db.run(query);
      if (!published && query?.SELECT?.from?.ref?.[0] === 'jod.mart.ControlTotals') {
        published = true;
        await publishFixture(db, dataset('99.99', '7.77'));
      }
      return rows;
    },
  });
  const out = await exportRows(changing, user, { companies: 'all', format: 'csv', expected_version: v1 },
    'AllocationService.Lines', { name: 'AllocationService' });
  const chunks = [];
  for await (const chunk of out.value) chunks.push(Buffer.from(chunk));
  const pinned = parseCsv(Buffer.concat(chunks).toString('utf8'));
  assert.equal(pinned.notes.get('data_version'), String(v1));
  assert.equal(pinned.notes.get('row_count'), '2');
  assert.deepEqual(pinned.rows.map((cells) => cells[29]).sort(), ['12.34', '5.00'],
    'the export holds only version 1 rows although version 2 was published mid-read');
  assert.ok(pinned.rows.every((cells) => !cells.includes('99.99') && !cells.includes('7.77')));

  const stale = await call('viewer', `allocation/exportLines(companies='all',format='csv',expected_version=${v1})`);
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error?.code, 'VersionChanged');
  assert.equal(stale.headers.get('content-disposition'), null);
  assert.equal(stale.bytes.includes(Buffer.from('company_code')), false);
  const events = await exportEvents(db);
  assert.deepEqual(events.map((entry) => [entry.row_count, entry.version]), [[2, v1]], 'only the pinned success is audited');

  const fresh = await call('viewer', `allocation/exportLines(companies='all',format='csv',expected_version=${v1 + 1})`);
  assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
  const freshCsv = parseCsv(fresh.bytes.toString('utf8'));
  assert.equal(freshCsv.notes.get('data_version'), String(v1 + 1));
  assert.deepEqual(freshCsv.rows.map((cells) => cells[29]).sort(), ['7.77', '99.99']);

  // A delayed stale request fails after the new-version export already succeeded; it changes no success or audit.
  const freshText = fresh.bytes.toString('utf8');
  const eventsAfterFresh = (await exportEvents(db)).length;
  let reached;
  let release;
  const gateReached = new Promise((resolve) => { reached = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  let held = false;
  const delayed = Object.assign(Object.create(db), {
    run: async (query) => {
      if (!held && query?.SELECT?.from?.ref?.[0] === 'jod.mart.Active') {
        held = true;
        reached();
        await gate;
      }
      return db.run(query);
    },
  });
  const stalePromise = exportRows(delayed, user, { companies: 'all', format: 'csv', expected_version: v1 },
    'AllocationService.Lines', { name: 'AllocationService' });
  await gateReached;
  const repeat = await call('viewer', `allocation/exportLines(companies='all',format='csv',expected_version=${v1 + 1})`);
  assert.equal(repeat.status, 200);
  assert.equal((await exportEvents(db)).length, eventsAfterFresh + 1);
  release();
  await assert.rejects(stalePromise, (error) => error.status === 409 && error.code === 'VersionChanged');
  assert.equal(fresh.bytes.toString('utf8'), freshText, 'the successful export is unchanged');
  assert.deepEqual((await exportEvents(db)).map((entry) => entry.version).slice(-2), [v1 + 1, v1 + 1],
    'the stale failure leaves no audit row and no overwrite');
});

// A database that runs `change` once, just after the first read of `table` has answered: access changing while
// the export is under way. `jod.access.UserCompanies` is the scope read; `jod.raw.TCURX` is read after the rows.
function changingAfter(db, table, change) {
  const seen = { changed: false };
  const wrapped = Object.assign(Object.create(db), {
    run: async (query) => {
      const result = await db.run(query);
      if (!seen.changed && query?.SELECT?.from?.ref?.[0] === table) {
        seen.changed = true;
        await change();
      }
      return result;
    },
  });
  return { wrapped, seen };
}

// Runs one export over OData with that change in the middle of it.
async function exportDuring(app, user, path, table, change) {
  const { wrapped, seen } = changingAfter(app.db, table, change);
  cds.db = wrapped;
  try {
    const response = await app.call(user, path);
    assert.equal(seen.changed, true, `the change after ${table} ran`);
    return response;
  } finally {
    cds.db = app.db;
  }
}

function assertNoFile(response, label) {
  assert.equal(response.status, 403, `${label}: ${JSON.stringify(response.body)}`);
  assert.match(response.body.error?.message ?? '', /access changed/, label);
  assert.equal(response.headers.get('content-disposition'), null, `${label}: no file`);
  assert.equal(response.bytes.includes(Buffer.from('company_code')), false, `${label}: no partial CSV`);
  assert.notEqual(response.bytes.subarray(0, 2).toString('latin1'), 'PK', `${label}: no XLSX archive`);
}

const twoCompanies = () => {
  const lines = ['C001', 'C002'].map((company_code) => ({
    company_code, document_key: 'P1', line_key: '10', basis: 'DOCUMENT', currency: 'EUR', amount: '12.34', category: 'PO',
  }));
  return {
    lines,
    accounts: lines.map((line) => account(line)),
    companies: lines.map(({ company_code }) => ({ company_code, source_line_count: 1, account_row_count: 1 })),
    totals: lines.map(({ company_code }) =>
      ({ company_code, period: 'ALL', basis: 'DOCUMENT', currency: 'EUR', lines: 1, total: '12.34' })),
  };
};

test('mid-export company scope revocation after the scope read fails closed', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const { db } = app;
  const { version } = await publishFixture(db, twoCompanies());
  const path = (companies, format = 'csv') =>
    `allocation/exportLines(companies='${companies}',format='${format}',expected_version=${version})`;
  const regrant = async (...companies) => {
    await db.run(DELETE.from('jod.access.UserCompanies').where({ user_id: 'viewer' }));
    await grant(db, 'viewer', ...companies);
  };
  const revoke = (company_code) => () =>
    db.run(DELETE.from('jod.access.UserCompanies').where({ user_id: 'viewer', company_code }));
  await clearExportEvents(db);

  // Refused whole, whether the grant goes right after the scope read or after the rows have been read, and an
  // `all` request is never quietly narrowed to what is left.
  for (const table of ['jod.access.UserCompanies', 'jod.raw.TCURX']) {
    for (const [companies, format] of [['all', 'csv'], ['all', 'xlsx'], ['C001,C002', 'csv'], ['C002', 'xlsx']]) {
      await regrant('C001', 'C002');
      const response = await exportDuring(app, 'viewer', path(companies, format), table, revoke('C002'));
      assertNoFile(response, `${companies} ${format} after ${table}`);
    }
  }
  await regrant('C001', 'C002');
  const everything = await exportDuring(app, 'viewer', path('all'), 'jod.raw.TCURX',
    () => db.run(DELETE.from('jod.access.UserCompanies').where({ user_id: 'viewer' })));
  assertNoFile(everything, 'every grant removed');
  assert.equal((await exportEvents(db)).length, 0, 'a refused export writes no audit row');

  // What does not take away anything in the file does not refuse it.
  await regrant('C001', 'C002');
  const other = await exportDuring(app, 'viewer', path('C001'), 'jod.raw.TCURX', revoke('C002'));
  assert.equal(other.status, 200, JSON.stringify(other.body));
  assert.equal(parseCsv(other.bytes.toString('utf8')).notes.get('companies'), 'C001');
  await regrant('C001', 'C002');
  const added = await exportDuring(app, 'viewer', path('all'), 'jod.raw.TCURX', () => grant(db, 'viewer', 'C003'));
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.equal(parseCsv(added.bytes.toString('utf8')).notes.get('companies'), 'C001 C002');
  assert.equal((await exportEvents(db)).length, 2);
});

test('table mode: the account or a role taken away mid-export fails closed', async (t) => {
  // The mocked sign-ins are those of this file's first server; in table mode the roles they claim are ignored.
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } }, { access: 'table' });
  t.after(app.stop);
  const { db } = app;
  const { version } = await publishFixture(db, twoCompanies());
  await grant(db, 'viewer', 'C001', 'C002');
  await addUser(db, 'viewer', 'admin');
  const path = `allocation/exportLines(companies='all',format='csv',expected_version=${version})`;
  const access = (entry) => () => db.run(UPDATE('jod.access.AppUsers').set(entry).where({ user_id: 'viewer' }));
  await clearExportEvents(db);

  for (const [label, change] of [
    ['disabled', access({ enabled: false })],
    ['removed', () => db.run(DELETE.from('jod.access.AppUsers').where({ user_id: 'viewer' }))],
    // The file was built with company names, which a viewer may not see.
    ['admin made a viewer', access({ role: 'viewer' })],
  ]) {
    await db.run(DELETE.from('jod.access.AppUsers').where({ user_id: 'viewer' }));
    await addUser(db, 'viewer', 'admin');
    assertNoFile(await exportDuring(app, 'viewer', path, 'jod.raw.TCURX', change), label);
  }
  assert.equal((await exportEvents(db)).length, 0, 'a refused export writes no audit row');

  await access({ role: 'viewer' })();
  const raised = await exportDuring(app, 'viewer', path, 'jod.raw.TCURX', access({ role: 'admin' }));
  assert.equal(raised.status, 200, JSON.stringify(raised.body));
  assert.equal(parseCsv(raised.bytes.toString('utf8')).notes.get('company_names'), 'withheld');
  assert.equal((await exportEvents(db)).length, 1);
});

test('revocation that lands while an export request is waiting before its scope read fails closed with no file or audit', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const { db, call } = app;
  await grant(db, 'viewer', 'C001', 'C002');
  const lines = [
    { company_code: 'C001', document_key: 'P1', line_key: '10', basis: 'DOCUMENT', currency: 'EUR', amount: '12.34', category: 'PO' },
  ];
  const accounts = lines.map((line) => account(line));
  const { version } = await publishFixture(db, {
    lines, accounts,
    companies: [{ company_code: 'C001', source_line_count: 1, account_row_count: 1 }],
    totals: [{ company_code: 'C001', period: 'ALL', basis: 'DOCUMENT', currency: 'EUR', lines: 1, total: '12.34' }],
  });
  await clearExportEvents(db);
  const user = new cds.User({ id: 'viewer', roles: ['DASH_Viewer'] });
  let revoked = false;
  const wrapped = Object.assign(Object.create(db), {
    run: async (query) => {
      if (!revoked && query?.SELECT?.from?.ref?.[0] === 'jod.access.UserCompanies') {
        revoked = true;
        await db.run(DELETE.from('jod.access.UserCompanies').where({ user_id: 'viewer', company_code: 'C002' }));
      }
      return db.run(query);
    },
  });
  await assert.rejects(exportRows(wrapped, user, { companies: 'C002', format: 'csv', expected_version: version },
    'AllocationService.Lines', { name: 'AllocationService' }), (error) => error.status === 403);
  assert.equal((await exportEvents(db)).length, 0);
  const next = await call('viewer', `allocation/exportLines(companies='all',format='csv',expected_version=${version})`);
  assert.equal(next.status, 200);
  const parsed = parseCsv(next.bytes.toString('utf8'));
  assert.equal(parsed.notes.get('companies'), 'C001');
  assert.ok(parsed.rows.every((cells) => cells[0] === 'C001'));
});
