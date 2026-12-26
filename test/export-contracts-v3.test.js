// Export/download contracts that the V3 pass pinned end-to-end on synthetic data:
// - every exported measure endpoint is annotated and wired (no export on on-screen-only services);
// - XLSX is a real two-sheet OOXML package (ZIP headers/central directory/CRC, workbook, sheets, cells);
// - CSV is UTF-8 BOM RFC 4180 with formula-safe text and exact decimal/currency values;
// - empty, refusal, row-cap, version-change, retry and audit-privacy rules hold with no file on failure.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import test, { after } from 'node:test';
import { crc32, inflateRawSync } from 'node:zlib';
import cds from '@sap/cds';
import { exportLimits, exportRows } from '../srv/export.ts';
import { grant, publishSynthetic, startServer } from './server.js';

const { db, call, stop } = await startServer({
  viewer: { roles: ['DASH_Viewer'] },
  full: { roles: ['DASH_Viewer'] },
  admin: { roles: ['DASH_Admin', 'DASH_Viewer'] },
  none: { roles: ['DASH_Viewer'] },
  outsider: { roles: ['DASH_Viewer'] },
});
after(stop);
await publishSynthetic(db);
await grant(db, 'viewer', 'S001', 'S002');
await grant(db, 'full', 'S001', 'S002', 'S003');
await grant(db, 'admin', 'S001', 'S002');
await grant(db, 'outsider', 'S003'); // held, but not published in the live version

const { SELECT, INSERT, DELETE } = cds.ql;
const invoiced = (user, { companies = 'all', format = 'csv', version = 1, extra = '' } = {}) =>
  call(user, `invoiced/exportLines(companies='${companies}',${extra}format='${format}',expected_version=${version})`);
const exportEvents = () => db.run(SELECT.from('jod.audit.Events').where({ action: 'export' }).orderBy('at'));
const clearExportEvents = () => db.run(DELETE.from('jod.audit.Events').where({ action: 'export' }));

// A strict ZIP reader: checks local and central headers, CRC-32, sizes, offsets and the end record.
function readZip(bytes) {
  assert.equal(bytes.readUInt32LE(0), 0x04034b50, 'local header at byte 0');
  const files = new Map();
  const local = new Map();
  let at = 0;
  while (at + 4 <= bytes.length && bytes.readUInt32LE(at) === 0x04034b50) {
    const flags = bytes.readUInt16LE(at + 6);
    assert.equal(flags & 0x0001, 0, 'not encrypted');
    assert.equal(flags & 0x0008, 0, 'no data descriptor');
    assert.equal(bytes.readUInt16LE(at + 4), 20, 'version needed');
    assert.equal(bytes.readUInt16LE(at + 8), 8, 'deflate method');
    const crc = bytes.readUInt32LE(at + 14);
    const compressed = bytes.readUInt32LE(at + 18);
    const size = bytes.readUInt32LE(at + 22);
    const nameLen = bytes.readUInt16LE(at + 26);
    const extraLen = bytes.readUInt16LE(at + 28);
    const name = bytes.toString('utf8', at + 30, at + 30 + nameLen);
    const start = at + 30 + nameLen + extraLen;
    assert.ok(start + compressed <= bytes.length, `${name}: fits inside archive`);
    const raw = inflateRawSync(bytes.subarray(start, start + compressed));
    assert.equal(crc32(raw) >>> 0, crc, `${name}: CRC-32`);
    assert.equal(raw.length, size, `${name}: uncompressed size`);
    assert.equal(files.has(name), false, `${name}: unique entry`);
    files.set(name, raw.toString('utf8'));
    local.set(name, { crc, compressed, size, offset: at });
    at = start + compressed;
  }
  const centralStart = at;
  const central = [];
  let centralSize = 0;
  while (at + 4 <= bytes.length && bytes.readUInt32LE(at) === 0x02014b50) {
    const method = bytes.readUInt16LE(at + 10);
    const crc = bytes.readUInt32LE(at + 16);
    const compressed = bytes.readUInt32LE(at + 20);
    const size = bytes.readUInt32LE(at + 24);
    const nameLen = bytes.readUInt16LE(at + 28);
    const extraLen = bytes.readUInt16LE(at + 30);
    const commentLen = bytes.readUInt16LE(at + 32);
    const offset = bytes.readUInt32LE(at + 42);
    const name = bytes.toString('utf8', at + 46, at + 46 + nameLen);
    assert.equal(method, 8);
    const entry = local.get(name);
    assert.ok(entry, `${name}: listed in central directory`);
    assert.deepEqual([crc, compressed, size, offset], [entry.crc, entry.compressed, entry.size, entry.offset], name);
    central.push(name);
    const step = 46 + nameLen + extraLen + commentLen;
    centralSize += step;
    at += step;
  }
  assert.equal(bytes.readUInt32LE(at), 0x06054b50, 'end of central directory');
  assert.deepEqual([bytes.readUInt16LE(at + 4), bytes.readUInt16LE(at + 6)], [0, 0], 'single disk');
  assert.equal(bytes.readUInt16LE(at + 8), files.size, 'entries on this disk');
  assert.equal(bytes.readUInt16LE(at + 10), files.size, 'total entries');
  assert.equal(bytes.readUInt32LE(at + 12), centralSize, 'central directory size');
  assert.equal(bytes.readUInt32LE(at + 16), centralStart, 'central directory offset');
  assert.equal(bytes.readUInt16LE(at + 20), 0, 'no archive comment');
  assert.equal(at + 22, bytes.length, 'no trailing bytes');
  assert.deepEqual(central, [...files.keys()], 'central directory order');
  return files;
}
function decodeXml(text) {
  return text.replaceAll('&quot;', '"').replaceAll('&gt;', '>').replaceAll('&lt;', '<')
    .replaceAll('&#13;', '\r').replaceAll('&amp;', '&');
}

function assertWellFormedXml(text, label) {
  const stack = [];
  const tags = /<(\/?)([A-Za-z_][\w:.-]*)([^>]*)>/g;
  let last = 0;
  for (const match of text.matchAll(tags)) {
    const textBefore = text.slice(last, match.index);
    assert.doesNotMatch(textBefore, /[<>]/, `${label}: raw markup outside tags`);
    assert.doesNotMatch(textBefore, /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/, `${label}: unescaped &`);
    const [, closing, name, attrs] = match;
    const selfClosing = attrs.endsWith('/');
    if (closing) assert.equal(stack.pop(), name, `${label}: closing ${name}`);
    else if (!selfClosing) stack.push(name);
    last = match.index + match[0].length;
  }
  const tail = text.slice(last);
  assert.doesNotMatch(tail, /[<>]/, `${label}: raw markup after last tag`);
  assert.deepEqual(stack, [], `${label}: balanced tags`);
}

function sheetRows(xml) {
  return [...xml.matchAll(/<row>(.*?)<\/row>/g)].map(([, inner]) => {
    return [...inner.matchAll(/<c\/>|<c(?: [^>]*)?>[\s\S]*?<\/c>/g)].map(([cell]) => {
      if (cell === '<c/>') return { type: 'empty', value: '' };
      const inline = /^<c t="inlineStr"><is><t xml:space="preserve">([\s\S]*?)<\/t><\/is><\/c>$/.exec(cell);
      if (inline) return { type: 'text', value: decodeXml(inline[1]) };
      const numeric = /^<c><v>(-?\d+(?:\.\d+)?)<\/v><\/c>$/.exec(cell);
      assert.ok(numeric, `unexpected cell ${cell}`);
      return { type: 'number', value: numeric[1] };
    });
  });
}

// A strict RFC 4180 parser: quoted fields may hold commas, quotes and line breaks; records end CRLF.
function parseCsv(text) {
  assert.ok(text.startsWith('\uFEFF'), 'UTF-8 BOM');
  const body = text.slice(1);
  assert.ok(body.endsWith('\r\n'), 'final CRLF');
  const records = [];
  let field = '';
  let record = [];
  let quoted = false;
  for (let index = 0; index < body.length;) {
    const char = body[index];
    if (quoted) {
      if (char === '"' && body[index + 1] === '"') { field += '"'; index += 2; continue; }
      if (char === '"') { quoted = false; index += 1; continue; }
      field += char; index += 1; continue;
    }
    if (char === '"') { assert.equal(field, '', 'quote starts a field'); quoted = true; index += 1; continue; }
    if (char === ',') { record.push(field); field = ''; index += 1; continue; }
    if (char === '\r' && body[index + 1] === '\n') {
      record.push(field); records.push(record); record = []; field = ''; index += 2; continue;
    }
    assert.notEqual(char, '\n', 'bare LF outside quotes');
    assert.notEqual(char, '\r', 'bare CR outside quotes');
    field += char; index += 1;
  }
  assert.equal(quoted, false, 'all quotes closed');
  assert.equal(field, '');
  assert.equal(record.length, 0);
  const nonBlank = records.filter((entry) => !(entry.length === 1 && entry[0] === ''));
  const notes = new Map(nonBlank.filter((entry) => entry[0].startsWith('# ')).map((entry) => [entry[0].slice(2), entry[1] ?? '']));
  const [header, ...rows] = nonBlank.filter((entry) => !entry[0].startsWith('# '));
  return { notes, header, rows };
}

async function liveLoadId() {
  const [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure: 'invoiced' }));
  const [batch] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'invoiced', version: active.version }));
  return batch.load_id;
}

async function insertInvoiceLines(rows) {
  const load_id = await liveLoadId();
  await db.run(INSERT.into('jod.core.InvoiceLines').entries(rows.map((row) => ({
    load_id, company_code: 'S001', posting_date: '2026-01-02', origin: 'PO', event_kind: 'INVOICE',
    net_document: '1.000', currency_document: 'BHD', net_local: '1', currency_local: 'JPY',
    reversal_document: '', reversal_line: '', ...row,
  }))));
  const keys = [...new Set(rows.map((row) => row.document_key))];
  return () => db.run(DELETE.from('jod.core.InvoiceLines').where({ load_id, document_key: { in: keys } }));
}

test('every measure export endpoint is annotated and wired; on-screen-only services declare none', () => {
  const exportInventory = {};
  for (const [name, def] of Object.entries(cds.model.definitions)) {
    if (def.kind !== 'service' || name.startsWith('cds.') || name.startsWith('sap.')) continue;
    const actions = Object.keys(def.actions ?? {}).filter((action) => /^export|Csv$/.test(action)).sort();
    if (actions.length) exportInventory[name] = actions;
  }
  assert.deepEqual(exportInventory, {
    AllocationService: ['exportCoverage', 'exportGroups', 'exportGroupsEur', 'exportLines', 'exportLinesEur'],
    CommitmentAgeingService: ['exportCoverage', 'exportGroups', 'exportGroupsEur', 'exportLines', 'exportLinesEur'],
    CommittedService: ['exportLines', 'exportLinesEur'],
    DiagnosticsService: ['exceptionReportCsv', 'runLogCsv'],
    DpcService: ['exportChains', 'exportChainsEur', 'exportCoverage', 'exportGroups', 'exportGroupsEur'],
    FiscalPeriodService: ['exportPeriods', 'exportPeriodsEur'],
    IntercompanyService: ['exportPairs'],
    InvoicedService: ['exportLines', 'exportLinesEur'],
    LifecycleService: ['exportDownPayments', 'exportStatuses', 'exportStatusesEur'],
    OpenCommitmentService: ['exportGroups', 'exportGroupsEur'],
    PaidService: ['exportLines', 'exportLinesEur'],
    PoCountsService: ['exportCompanies', 'exportVendors'],
    ProjectCostsService: ['exportLineFile', 'exportProjectFile'],
    ReceivedService: ['exportEvents', 'exportLinesEur'],
    TimingService: ['exportCoverage', 'exportGroups'],
  });
  for (const name of ['PayablesAgeingService', 'PeopleService', 'IncompleteOriginService', 'PoAgeingService']) {
    const def = cds.model.definitions[name];
    assert.ok(def, name);
    assert.deepEqual(Object.keys(def.actions ?? {}).filter((action) => /^export|Csv$/.test(action)), [], name);
  }
  const annotated = Object.entries(cds.model.definitions).filter(([, def]) => def['@jod.export.measure']);
  // One name on each line, in order: two branches that add exports then conflict or both stay listed. A count
  // did neither: two equal edits of the number merged cleanly and left it too low.
  assert.deepEqual(annotated.map(([name]) => name).sort(), [
    'AllocationService.Coverage',
    'AllocationService.Groups',
    'AllocationService.GroupsEur',
    'AllocationService.Lines',
    'AllocationService.LinesEur',
    'CommitmentAgeingService.Coverage',
    'CommitmentAgeingService.Groups',
    'CommitmentAgeingService.GroupsEur',
    'CommitmentAgeingService.Lines',
    'CommitmentAgeingService.LinesEur',
    'CommittedService.Lines',
    'CommittedService.LinesEur',
    'DpcService.Chains',
    'DpcService.ChainsEur',
    'DpcService.Coverage',
    'DpcService.Groups',
    'DpcService.GroupsEur',
    'FiscalPeriodService.Periods',
    'FiscalPeriodService.PeriodsEur',
    'InvoicedService.Lines',
    'InvoicedService.LinesEur',
    'LifecycleService.DownPayments',
    'LifecycleService.Statuses',
    'LifecycleService.StatusesEur',
    'OpenCommitmentService.Groups',
    'OpenCommitmentService.GroupsEur',
    'PaidService.Lines',
    'PaidService.LinesEur',
    'PoCountsService.Companies',
    'PoCountsService.Vendors',
    'ProjectCostsService.LineFile',
    'ProjectCostsService.ProjectFile',
    'ReceivedService.Events',
    'ReceivedService.LinesEur',
    'TimingService.Coverage',
    'TimingService.Groups',
  ], 'every measure export function has one annotated entity');
  for (const [name, def] of annotated) {
    const service = name.slice(0, name.lastIndexOf('.'));
    const entity = name.slice(name.lastIndexOf('.') + 1);
    const serviceDef = cds.model.definitions[service];
    assert.ok(serviceDef, `${name}: service exists`);
    assert.ok(String(serviceDef['@requires'] ?? '').split(',').includes('DASH_Viewer'), `${service}: viewer floor`);
    assert.ok(exportInventory[service]?.includes(`export${entity}`), `${name}: export${entity} is declared`);
    assert.ok(/^[a-z0-9-]+$/.test(def['@jod.export.file']), `${name}: safe file name`);
    assert.ok(def['@jod.export.view'] && def['@jod.export.definition'], `${name}: view and definition`);
    const columns = def['@jod.export.columns'];
    const order = def['@jod.export.order'];
    assert.ok(Array.isArray(columns) && columns.length && Array.isArray(order) && order.length, `${name}: columns and order`);
    for (const column of [...columns, ...order, ...(def['@jod.export.date'] ? [def['@jod.export.date']] : []),
      ...(def['@jod.export.period'] ? [def['@jod.export.period']] : [])]) {
      assert.ok(def.elements?.[column], `${name}: unknown column ${column}`);
      assert.ok(!def.elements[column]['@cds.api.ignore'], `${name}: ignored column ${column} exported`);
    }
    assert.ok(!columns.includes('version') && !columns.includes('company_name'), `${name}: version/company_name excluded`);
    assert.ok(!(def['@jod.export.date'] && def['@jod.export.period']), `${name}: one date or period filter`);
    for (const column of columns) {
      const element = def.elements[column];
      if (['cds.Decimal', 'cds.DecimalFloat', 'cds.Double'].includes(element.type)) {
        assert.ok(element['@jod.currency'] || element['@jod.number'], `${name}.${column}: decimal marked`);
      }
      if (element['@jod.currency']) assert.ok(columns.includes(element['@jod.currency']), `${name}.${column}: currency exported`);
    }
  }
});

test('XLSX is a genuine two-sheet OOXML workbook with valid ZIP, cells and exact values', async () => {
  const { status, headers, bytes } = await invoiced('viewer', { format: 'xlsx' });
  assert.equal(status, 200);
  assert.equal(headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(headers.get('content-disposition'), 'attachment; filename="jod_invoiced_v1.xlsx"');
  const files = readZip(bytes);
  assert.deepEqual([...files.keys()], [
    '[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels',
    'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml',
  ]);
  for (const [name, xml] of files) {
    assertWellFormedXml(xml, name);
    assert.equal(xml.includes('<f>'), false, `${name}: no formula cells`);
  }
  assert.match(files.get('[Content_Types].xml'), /PartName="\/xl\/workbook\.xml" ContentType="[^"]*sheet\.main\+xml"/);
  assert.match(files.get('[Content_Types].xml'), /PartName="\/xl\/worksheets\/sheet1\.xml" ContentType="[^"]*worksheet\+xml"/);
  assert.match(files.get('[Content_Types].xml'), /PartName="\/xl\/worksheets\/sheet2\.xml" ContentType="[^"]*worksheet\+xml"/);
  assert.match(files.get('_rels/.rels'), /Target="xl\/workbook\.xml"/);
  assert.match(files.get('xl/workbook.xml'), /<sheet name="Rows" sheetId="1" r:id="rId1"\/>/);
  assert.match(files.get('xl/workbook.xml'), /<sheet name="About this export" sheetId="2" r:id="rId2"\/>/);
  assert.match(files.get('xl/_rels/workbook.xml.rels'), /Id="rId1"[^>]*Target="worksheets\/sheet1\.xml"/);
  assert.match(files.get('xl/_rels/workbook.xml.rels'), /Id="rId2"[^>]*Target="worksheets\/sheet2\.xml"/);
  const rows = sheetRows(files.get('xl/worksheets/sheet1.xml'));
  assert.equal(rows.length, 6, 'header and five published rows');
  assert.equal(rows[0].map((cell) => cell.value).join(','),
    'company_code,posting_date,document_key,line_key,origin,event_kind,net_document,currency_document,net_local,currency_local,reversal_document,reversal_line');
  const row = (document) => rows.find((cells) => cells[2].value === document);
  assert.deepEqual(row('MM-2026-5100000001').slice(0, 10).map((cell) => [cell.type, cell.value]), [
    ['text', 'S001'], ['text', '2026-01-01'], ['text', 'MM-2026-5100000001'],
    ['text', '4500000001-00010-00-2-000001'], ['text', 'PO'], ['text', 'INVOICE'],
    ['number', '100.125'], ['text', 'BHD'], ['number', '1000'], ['text', 'JPY'],
  ]);
  assert.deepEqual(row('MM-2026-5100000002').slice(6, 8).map((cell) => [cell.type, cell.value]),
    [['number', '-20.125'], ['text', 'BHD']], 'negative reversal sign stays a number');
  assert.equal(row('FI-2026-1900000001')[10].type, 'empty', 'blank reversal document is an empty cell, not text');
  const about = sheetRows(files.get('xl/worksheets/sheet2.xml'));
  const notes = new Map(about.map((cells) => [cells[0].value, cells[1]?.value]));
  assert.equal(notes.get('product'), 'Jones One Dashboard');
  assert.equal(notes.get('view'), 'Invoiced rows');
  assert.equal(notes.get('data_version'), '1');
  assert.equal(notes.get('companies'), 'S001 S002');
  assert.equal(notes.get('company_names'), 'withheld');
  assert.equal(notes.get('row_count'), '5');
  assert.equal(notes.get('status'), 'unaudited management information');
});

test('CSV quoting/formula safety and XLSX text/amount precision hold for tricky rows', async () => {
  const remove = await insertInvoiceLines([
    { document_key: '=HYPERLINK("a,b")', line_key: 'L"1', origin: 'NON_PO', net_document: '0.125', net_local: '15' },
  ]);
  try {
    const csvResponse = await invoiced('viewer', { format: 'csv' });
    assert.equal(csvResponse.status, 200);
    const { notes, header, rows } = parseCsv(csvResponse.body);
    assert.equal(notes.get('row_count'), '6');
    assert.equal(notes.get('data_version'), '1');
    assert.equal(header.join(','),
      'company_code,posting_date,document_key,line_key,origin,event_kind,net_document,currency_document,net_local,currency_local,reversal_document,reversal_line');
    const tricky = rows.find((cells) => cells[1] === '2026-01-02' && cells[3] === 'L"1');
    assert.ok(tricky, 'quoted row parsed');
    assert.equal(tricky[2], '\'=HYPERLINK("a,b")', 'formula stays text and embedded quotes/commas survive');
    assert.equal(tricky[6], '0.125');
    assert.deepEqual([tricky[7], tricky[8], tricky[9]], ['BHD', '15', 'JPY'], 'zero-decimal currency');
    for (const cells of rows) {
      for (const index of [2, 3]) { // document_key/line_key are text: never a raw formula
        assert.doesNotMatch(cells[index], /^[\t\r]|^\s*[=+\-@]/);
      }
    }

    const xlsxResponse = await invoiced('viewer', { format: 'xlsx' });
    assert.equal(xlsxResponse.status, 200);
    const files = readZip(xlsxResponse.bytes);
    for (const [name, xml] of files) {
      assertWellFormedXml(xml, name);
      assert.equal(xml.includes('<f>'), false, `${name}: no formula cells`);
    }
    const sheet = files.get('xl/worksheets/sheet1.xml');
    assert.ok(sheet.includes('<t xml:space="preserve">=HYPERLINK(&quot;a,b&quot;)</t>'), 'formula-like text is inline text');
    assert.ok(sheet.includes('<t xml:space="preserve">L&quot;1</t>'));
    const rowsXml = sheetRows(sheet);
    const trickyRow = rowsXml.find((cells) => cells[3]?.value === 'L"1');
    assert.equal(trickyRow[2].type, 'text');
    assert.equal(trickyRow[2].value, '=HYPERLINK("a,b")');

    // A live row read through the export path, with amounts beyond SQLite's exact 15-digit storage:
    // the writer must keep CSV exact and store the over-15-digit XLSX amount as text.
    const altered = Object.assign(Object.create(db), {
      run: async (query) => {
        const result = await db.run(query);
        if (query?.SELECT?.from?.ref?.[0] === 'jod.mart.InvoiceLines') {
          for (const row of result) {
            if (row.document_key === '=HYPERLINK("a,b")') {
              row.net_document = '1234567890123456.125';
              row.net_local = '123456789012345';
            }
          }
        }
        return result;
      },
    });
    const user = new cds.User({ id: 'viewer', roles: ['DASH_Viewer'] });
    const direct = async (format) => {
      const out = await exportRows(altered, user, { companies: 'all', format, expected_version: 1 },
        'InvoicedService.Lines', { name: 'InvoicedService' });
      const chunks = [];
      for await (const chunk of out.value) chunks.push(Buffer.from(chunk));
      return Buffer.concat(chunks);
    };
    const exactCsv = parseCsv((await direct('csv')).toString('utf8'));
    const exactCsvRow = exactCsv.rows.find((cells) => cells[3] === 'L"1');
    assert.deepEqual(exactCsvRow.slice(6, 10),
      ['1234567890123456.125', 'BHD', '123456789012345', 'JPY'], 'CSV keeps all decimal digits');
    const exactFiles = readZip(await direct('xlsx'));
    const exactRow = sheetRows(exactFiles.get('xl/worksheets/sheet1.xml'))
      .find((cells) => cells[2]?.value === '=HYPERLINK("a,b")');
    assert.deepEqual(exactRow.slice(6, 10).map((cell) => [cell.type, cell.value]), [
      ['text', '1234567890123456.125'], // over Excel's 15 significant digits: text, never rounded
      ['text', 'BHD'],
      ['number', '123456789012345'], // 15 digits fits Excel's exact integer range
      ['text', 'JPY'],
    ]);
  } finally {
    await remove();
  }
});

test('an empty selection exports an honest empty CSV/XLSX, not an error or a fake zero', async () => {
  await clearExportEvents();
  const csvResponse = await invoiced('viewer', { extra: 'date_from=2030-01-01,date_to=2030-01-02,' });
  assert.equal(csvResponse.status, 200);
  const { notes, header, rows } = parseCsv(csvResponse.body);
  assert.equal(header[0], 'company_code');
  assert.equal(rows.length, 0);
  assert.equal(notes.get('row_count'), '0');
  assert.equal(notes.get('posting_dates'), '2030-01-01 to 2030-01-02');
  assert.equal(notes.get('status'), 'unaudited management information');
  const files = readZip((await invoiced('viewer', { format: 'xlsx', extra: 'date_from=2030-01-01,date_to=2030-01-02,' })).bytes);
  assert.equal(sheetRows(files.get('xl/worksheets/sheet1.xml')).length, 1, 'header only');
  const about = new Map(sheetRows(files.get('xl/worksheets/sheet2.xml')).map((cells) => [cells[0].value, cells[1]?.value]));
  assert.equal(about.get('row_count'), '0');
  assert.equal(about.get('posting_dates'), '2030-01-01 to 2030-01-02');
  const events = await exportEvents();
  assert.deepEqual(events.map((entry) => [entry.row_count, entry.version]), [[0, 1], [0, 1]]);
});

test('scope and full-scope disclosure: held unpublished companies are named, not silently dropped', async () => {
  const { status, body } = await invoiced('full', { companies: 'all' });
  assert.equal(status, 200);
  const { notes, rows } = parseCsv(body);
  assert.equal(notes.get('companies'), 'S001 S002');
  assert.equal(notes.get('companies_not_published'), 'S003');
  assert.equal(notes.get('exported_by'), 'full');
  assert.equal(rows.length, 5);
  assert.ok(rows.every((cells) => ['S001', 'S002'].includes(cells[0])));
  const single = parseCsv((await invoiced('viewer', { companies: 'S001' })).body);
  assert.equal(single.notes.get('companies'), 'S001');
  assert.ok(single.rows.every((cells) => cells[0] === 'S001'));
  assert.equal(single.rows.length, 4);
});

test('refusals send no file and write no export audit row', async () => {
  await clearExportEvents();
  const paths = (opts) => `invoiced/exportLines(companies='${opts.companies ?? 'all'}',${opts.extra ?? ''}format='${opts.format ?? 'csv'}',expected_version=${opts.version ?? 1})`;
  const cases = [
    [null, paths({}), 401, null],
    ['none', paths({}), 403, '403'],
    ['viewer', paths({ companies: 'S004' }), 403, '403'],
    ['outsider', paths({}), 424, 'SourceNotPublished'],
    ['viewer', paths({ format: 'pdf' }), 400, null],
    ['viewer', "invoiced/exportLines(companies='all',format='csv')", 400, null],
    ['viewer', paths({ version: 2 }), 409, 'VersionChanged'],
    ['viewer', paths({ extra: 'date_from=2026-01-05,date_to=2026-01-01,' }), 400, null],
    ['viewer', paths({ extra: 'date_from=2026-01-05,' }), 400, null],
  ];
  for (const [user, path, expected, code] of cases) {
    const response = await call(user, path);
    assert.equal(response.status, expected, `${user} ${path}`);
    assert.equal(response.headers.get('content-disposition'), null, `${user} ${path}: no download name`);
    assert.equal(Buffer.isBuffer(response.bytes) && response.bytes.includes(Buffer.from('company_code,posting_date')), false,
      `${user} ${path}: no CSV header`);
    if (code) assert.equal(response.body.error?.code, code, `${user} ${path}`);
  }
  assert.equal((await exportEvents()).length, 0, 'nothing was audited for refused exports');
  const retry = await invoiced('viewer', {});
  assert.equal(retry.status, 200);
  assert.equal((await exportEvents()).length, 1, 'the valid retry is recorded');
});

test('5,000 rows export; one more is 422 with no file, no audit row and a clean retry', async (t) => {
  // The limit of a CSV file is 500,000 rows (test/export-paged.test.js). The boundary is checked here at 5,000.
  const limit = exportLimits.csv;
  exportLimits.csv = 5000;
  t.after(() => { exportLimits.csv = limit; });
  await clearExportEvents();
  const make = (count, document_key, prefix) => Array.from({ length: count }, (_, index) => ({
    document_key, line_key: `${prefix}${index}`,
  }));
  let remove = await insertInvoiceLines([...make(4996, 'BULK', 'X'), ...make(1, 'ONE-MORE', 'Y')]);
  try {
    const over = await invoiced('viewer', { companies: 'S001' });
    assert.equal(over.status, 422);
    assert.equal(over.body.error?.code, 'TooManyRows');
    assert.equal(over.headers.get('content-disposition'), null);
    assert.equal(Buffer.isBuffer(over.bytes) && over.bytes.includes(Buffer.from('S001,')), false);
    assert.equal((await exportEvents()).length, 0, 'the refused file is not audited');
    await remove();
    remove = await insertInvoiceLines(make(4996, 'BULK', 'X'));
    const atCap = await invoiced('viewer', { companies: 'S001' });
    assert.equal(atCap.status, 200);
    const { notes, rows } = parseCsv(atCap.body);
    assert.equal(rows.length, 5000);
    assert.equal(notes.get('row_count'), '5000');
    const events = await exportEvents();
    assert.deepEqual(events.map((entry) => [entry.row_count, entry.version]), [[5000, 1]]);
  } finally {
    await remove();
  }
});

test('the export audit row carries a deterministic filter hash, not the filter or result data', async () => {
  await clearExportEvents();
  assert.equal((await invoiced('viewer', {})).status, 200);
  const [event] = await exportEvents();
  assert.equal(event.user_id, 'viewer');
  assert.equal(event.subject, 'InvoicedService.Lines');
  assert.equal(event.filter, null, 'export rows never store the raw filter');
  assert.equal(event.row_count, 5);
  assert.equal(event.version, 1);
  const canonical = JSON.stringify({ companies: 'S001,S002', date_from: '', date_to: '', format: 'csv' });
  assert.equal(event.filter_hash, createHash('sha256').update(canonical).digest('hex'));
  const serialized = JSON.stringify(event);
  for (const secret of ['S001', '100.125', 'Synthetic Company', 'MM-2026-5100000001']) {
    assert.equal(serialized.includes(secret), false, `audit row does not persist ${secret}`);
  }
});

test('a version change is 409 with no file/audit; retrying on the new version succeeds', async () => {
  await clearExportEvents();
  const next = await publishSynthetic(db);
  assert.ok(next > 1);
  const stale = await invoiced('viewer', { version: 1 });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error?.code, 'VersionChanged');
  assert.equal(stale.headers.get('content-disposition'), null);
  assert.equal(Buffer.isBuffer(stale.bytes) && stale.bytes.includes(Buffer.from('company_code,posting_date')), false);
  assert.equal((await exportEvents()).length, 0);
  const retry = await invoiced('viewer', { version: next });
  assert.equal(retry.status, 200);
  assert.equal(retry.headers.get('content-disposition'), `attachment; filename="jod_invoiced_v${next}.csv"`);
  const { notes, rows } = parseCsv(retry.body);
  assert.equal(notes.get('data_version'), String(next));
  assert.equal(notes.get('row_count'), '5');
  assert.equal(rows.length, 5);
  const events = await exportEvents();
  assert.deepEqual(events.map((entry) => [entry.row_count, entry.version]), [[5, next]]);
});
