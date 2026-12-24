// One test per export rule.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test, { after } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import cds from '@sap/cds';
import { grant, publishSynthetic, startServer } from './server.js';
import { exportLimits } from '../srv/export.ts';

const { db, call, stop } = await startServer({
  alice: { roles: ['DASH_Viewer'] }, bob: { roles: ['DASH_Viewer'] }, dave: { roles: ['DASH_Viewer'] },
  admin: { roles: ['DASH_Admin', 'DASH_Viewer'] },
});
after(stop);
const { SELECT, INSERT, DELETE } = cds.ql;
await publishSynthetic(db);
await grant(db, 'alice', 'S001');
await grant(db, 'bob', 'S001', 'S002');
await grant(db, 'admin', 'S001', 'S002');
await grant(db, 'dave', 'S003'); // allowed to see it, but the live version holds nothing for it

const exportAs = (user, args) => call(user, `invoiced/exportLines(${args})`);
const csv = (user, extra = '', version = 1) => exportAs(user, `companies='all',format='csv',expected_version=${version}${extra}`);

// The file's lines: the "# name,value" notes, then the header, then the rows.
function parts(text) {
  const lines = text.replace(/^\uFEFF/, '').split('\r\n').filter(Boolean);
  const [header, ...rows] = lines.filter((line) => !line.startsWith('# '));
  return { notes: lines.filter((line) => line.startsWith('# ')), header, rows };
}

function unzip(bytes) {
  const files = {};
  for (let at = 0; bytes.readUInt32LE(at) === 0x04034b50;) {
    const size = bytes.readUInt32LE(at + 18);
    const name = bytes.readUInt16LE(at + 26);
    const start = at + 30 + name;
    files[bytes.toString('utf8', at + 30, start)] = inflateRawSync(bytes.subarray(start, start + size)).toString('utf8');
    at = start + size;
  }
  return files;
}

// Adds lines to the live version, as a larger load would have.
async function addLines(count, document_key) {
  const [{ load_id }] = await db.run(SELECT.from('jod.mart.Versions').orderBy('version desc').limit(1));
  const lines = Array.from({ length: count }, (_, i) => ({
    load_id, company_code: 'S001', document_key, line_key: `X${i}`, posting_date: '2026-01-02', origin: 'PO',
    event_kind: 'INVOICE', net_document: '1', currency_document: 'BHD', net_local: '1', currency_local: 'JPY',
    reversal_document: '', reversal_line: '',
  }));
  await db.run(INSERT.into('jod.core.InvoiceLines').entries(lines));
  return () => db.run(DELETE.from('jod.core.InvoiceLines').where({ load_id, document_key }));
}

test('CSV: every row of the selection, with the notes and the disclaimer', async () => {
  const { status, headers, bytes, body } = await csv('bob');
  assert.equal(status, 200, String(body));
  assert.match(headers.get('content-type'), /^text\/csv/);
  assert.match(headers.get('content-disposition'), /attachment;.*jod_invoiced_v1\.csv/);
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const { notes, header, rows } = parts(body);
  for (const note of ['# data_version,1', '# row_count,5', '# status,unaudited management information', '# exported_by,bob']) {
    assert.ok(notes.includes(note), note);
  }
  assert.ok(header.startsWith('company_code,posting_date,document_key'));
  assert.equal(rows.length, 5);
  assert.ok(rows.some((row) => row.includes(',100.125,BHD,')), 'amount in the currency\'s own places');
});

test('XLSX: a rows sheet and an "About this export" sheet', async () => {
  const { status, headers, bytes } = await exportAs('bob', "companies='all',format='xlsx',expected_version=1");
  assert.equal(status, 200);
  assert.match(headers.get('content-type'), /spreadsheetml\.sheet/);
  const files = unzip(bytes);
  assert.ok(files['xl/workbook.xml'].includes('name="About this export"'));
  assert.equal(files['xl/worksheets/sheet1.xml'].match(/<row>/g).length, 6);
  assert.ok(files['xl/worksheets/sheet1.xml'].includes('<c><v>100.125</v></c>'));
  assert.ok(files['xl/worksheets/sheet2.xml'].includes('unaudited management information'));
});

test('exported files carry no-store headers so browsers and proxies keep no copy', async () => {
  for (const format of ['csv', 'xlsx']) {
    const { status, headers } = await exportAs('bob', `companies='all',format='${format}',expected_version=1`);
    assert.equal(status, 200, format);
    assert.match(headers.get('cache-control') ?? '', /\bno-store\b/, format);
    assert.match(headers.get('cache-control') ?? '', /\bprivate\b/, format);
    assert.equal(headers.get('pragma'), 'no-cache', format);
    assert.equal(headers.get('expires'), '0', format);
    assert.match(headers.get('content-disposition') ?? '', /attachment;.*jod_invoiced_v1\./, format);
  }
});

test('the file holds only the caller\'s companies', async () => {
  const { rows } = parts((await csv('alice')).body);
  assert.equal(rows.length, 4);
  assert.ok(rows.every((row) => row.startsWith('S001,')));
  assert.equal((await exportAs('alice', "companies='S002',format='csv',expected_version=1")).status, 403);
});

test('posting dates narrow the file', async () => {
  const { rows } = parts((await csv('bob', ',date_from=2026-01-05,date_to=2026-01-05')).body);
  assert.deepEqual(rows.map((row) => row.slice(0, 15)), ['S002,2026-01-05']);
});

test('5,000 rows export; one more refuses the whole file', async (t) => {
  // The limit of a CSV file is 500,000 rows (test/export-paged.test.js). The boundary is checked here at 5,000.
  const limit = exportLimits.csv;
  exportLimits.csv = 5000;
  t.after(() => { exportLimits.csv = limit; });
  const remove = await addLines(4996, 'BULK');
  assert.equal(parts((await csv('alice')).body).rows.length, 5000);
  const removeOne = await addLines(1, 'ONE-MORE');
  const { status, headers, body } = await csv('alice');
  assert.equal(status, 422);
  assert.equal(body.error.code, 'TooManyRows');
  assert.equal(headers.get('content-disposition'), null);
  await removeOne();
  await remove();
});

test('text that looks like a formula stays text', async () => {
  const remove = await addLines(1, '=HYPERLINK("x")');
  assert.ok((await csv('alice')).body.includes(',"\'=HYPERLINK(""x"")",'));
  const { bytes } = await exportAs('alice', "companies='all',format='xlsx',expected_version=1");
  const sheet = unzip(bytes)['xl/worksheets/sheet1.xml'];
  assert.ok(sheet.includes('<t xml:space="preserve">=HYPERLINK(&quot;x&quot;)</t>'));
  assert.ok(!sheet.includes('<f>'));
  await remove();
});

test('text that looks like a formula stays text even after spaces or a line break', async () => {
  // A spreadsheet that trims on import would otherwise run these.
  for (const text of [' =1+1', '  @x', ' +x', '\n=1+1', '\t-2', ' =1+1']) {
    const remove = await addLines(1, text);
    assert.ok((await csv('alice')).body.includes(`'${text}`), JSON.stringify(text));
    await remove();
  }
});

test('a selection with nothing published is refused with 424 and no file', async () => {
  const { status, headers, body } = await exportAs('dave', "companies='S003',format='csv',expected_version=1");
  assert.equal(status, 424);
  assert.equal(body.error.code, 'SourceNotPublished');
  assert.equal(headers.get('content-disposition'), null);
});

test('a negative amount stays a number', async () => {
  assert.match((await csv('bob')).body, /,-\d+\.\d{3},BHD,/);
});

test('company names are withheld except for the roles the setting names', async () => {
  const withheld = (await csv('bob')).body;
  assert.ok(withheld.includes('# company_names,withheld'));
  assert.ok(!withheld.includes('company_name,') && !withheld.includes('Synthetic Company'));
  assert.ok((await csv('admin')).body.includes(',Synthetic Company 01,'));
  cds.env.jod = { names_roles: ['DASH_Viewer'] };
  try {
    assert.ok((await csv('bob')).body.includes(',Synthetic Company 01,'));
  } finally {
    delete cds.env.jod;
  }
});

test('a company name comes from the load\'s own SAP client only', async () => {
  const [{ load_id }] = await db.run(SELECT.from('jod.mart.Versions').orderBy('version desc').limit(1));
  const [company] = await db.run(SELECT.from('jod.raw.T001').where({ load_id, MANDT: '300', BUKRS: 'S001' }));
  await db.run(INSERT.into('jod.raw.T001').entries({ ...company, MANDT: '900', BUTXT: 'Another Client' }));
  const { body } = await csv('admin');
  assert.ok(body.includes(',Synthetic Company 01,') && !body.includes('Another Client'));
});

test('the format must be known and the version must be stated', async () => {
  assert.equal((await exportAs('bob', "companies='all',format='pdf',expected_version=1")).status, 400);
  assert.equal((await exportAs('bob', "companies='all',format='csv'")).status, 400);
});

test('each export is recorded with its count and filter hash', async () => {
  await db.run(DELETE.from('jod.audit.Events'));
  await csv('alice');
  await csv('alice');
  await csv('bob');
  const rows = await db.run(SELECT.from('jod.audit.Events').where({ action: 'export' }).orderBy('at'));
  assert.deepEqual(rows.map((r) => [r.user_id, r.row_count, r.version]), [['alice', 4, 1], ['alice', 4, 1], ['bob', 5, 1]]);
  assert.match(rows[0].filter_hash, /^[0-9a-f]{64}$/);
  assert.equal(rows[0].filter_hash, rows[1].filter_hash);
  assert.notEqual(rows[0].filter_hash, rows[2].filter_hash);
});

test('expected_version must be a positive integer; only a genuine live mismatch is 409', async () => {
  for (const version of [-1, 0]) {
    const invalid = await exportAs('bob', `companies='all',format='csv',expected_version=${version}`);
    assert.equal(invalid.status, 400, `expected_version=${version}`);
    assert.match(invalid.body.error.message, /expected_version/);
  }
  const stale = await exportAs('bob', "companies='all',format='csv',expected_version=2");
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, 'VersionChanged');
});

test('another version than the one on screen is 409, with no file', async () => {
  await publishSynthetic(db);
  const { status, body } = await csv('bob', '', 1);
  assert.equal(status, 409);
  assert.equal(body.error.code, 'VersionChanged');
  assert.equal((await csv('bob', '', 2)).status, 200);
});

test('if the export cannot be recorded, no file leaves', async () => {
  await db.run('DROP TABLE jod_audit_Events');
  const { status, headers, bytes } = await csv('bob', '', 2);
  assert.equal(status, 500);
  assert.equal(headers.get('content-disposition'), null);
  assert.ok(!bytes.includes(Buffer.from('S001,')));
});
