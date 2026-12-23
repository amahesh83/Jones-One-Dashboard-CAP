// AUD-06, first step: the export reads its rows a page at a time and writes a CSV file to disk before sending it.
/* global AbortController, AbortSignal, setTimeout */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { mkdtemp, open, readdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { after, test } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import cds from '@sap/cds';
import { exportLimits, exportPaging, exportRows, largeExportInHand, sweepExports } from '../srv/export.ts';
import { grant, publishSynthetic, startServer } from './server.js';

// A temporary folder of this file's own: other test files make export files at the same time.
const own = await mkdtemp(join(tmpdir(), 'jod-paged-'));
Object.assign(process.env, { TMPDIR: own, TEMP: own, TMP: own });
const { db, call, stop } = await startServer({ alice: { roles: ['DASH_Viewer'] } });
after(async () => {
  await stop();
  await rm(own, { recursive: true, force: true });
});
const { SELECT, INSERT } = cds.ql;

await publishSynthetic(db);
await grant(db, 'alice', 'S001', 'S002');

// Rows that tie on every column of the file's order but the last, over two dates and two companies.
const [{ load_id }] = await db.run(SELECT.from('jod.mart.Versions').orderBy('version desc').limit(1));
await db.run(INSERT.into('jod.core.InvoiceLines').entries(Array.from({ length: 12 }, (_, i) => ({
  load_id, company_code: i % 4 === 0 ? 'S002' : 'S001', document_key: `PAGE-${i % 3}`, line_key: `P${String(i).padStart(2, '0')}`,
  posting_date: i < 5 ? '2026-01-01' : '2026-01-02', origin: 'PO', event_kind: 'INVOICE', net_document: '1', currency_document: 'BHD',
  net_local: '1', currency_local: 'JPY', reversal_document: '', reversal_line: '',
}))));

const file = (format) => call('alice', `invoiced/exportLines(companies='all',format='${format}',expected_version=1)`);
const exports = () => db.run(SELECT.from('jod.audit.Events').where({ action: 'export' }));
const scratch = async () => (await readdir(tmpdir())).filter((name) => /^jod-export-[0-9a-f-]{36}\.rows$/.test(name));
// Without the line that says when the file was made.
const lines = (csv) => csv.split('\r\n').filter((line) => !line.startsWith('# exported_at'));

function rowsSheet(bytes) {
  for (let at = 0; bytes.readUInt32LE(at) === 0x04034b50;) {
    const size = bytes.readUInt32LE(at + 18);
    const name = bytes.readUInt16LE(at + 26);
    const start = at + 30 + name;
    if (bytes.toString('utf8', at + 30, start) === 'xl/worksheets/sheet1.xml') {
      return inflateRawSync(bytes.subarray(start, start + size)).toString('utf8');
    }
    at = start + size;
  }
}

async function paged(rows, run) {
  const usual = exportPaging.rows;
  exportPaging.rows = rows;
  try {
    return await run();
  } finally {
    exportPaging.rows = usual;
  }
}

test('read a few rows at a time, the file is the same as read at once: every row, once, in order', async () => {
  process.stdout.write('TEST\n');
  const csv = await file('csv');
  assert.equal(csv.status, 200, String(csv.body));
  const whole = lines(csv.body);
  assert.ok(whole.includes('# row_count,17'));
  const data = whole.slice(whole.findIndex((line) => line.startsWith('company_code,')) + 1).filter(Boolean);
  assert.equal(new Set(data).size, 17);
  const sheet = rowsSheet((await file('xlsx')).bytes);
  // Sizes that end a page inside a tie, between dates and companies, and exactly on the last row.
  for (const size of [1, 2, 3, 5, 17]) {
    assert.deepEqual(lines((await paged(size, () => file('csv'))).body), whole, `CSV, ${size} at a time`);
    assert.equal(rowsSheet((await paged(size, () => file('xlsx'))).bytes), sheet, `XLSX, ${size} at a time`);
  }
});

test('the length of the file is stated, so a short one cannot pass for it', async () => {
  process.stdout.write('TEST\n');
  for (const format of ['csv', 'xlsx']) {
    const { headers, bytes } = await file(format);
    assert.equal(headers.get('content-length'), String(bytes.length), format);
  }
});

// A page starts after the last row of the one before: that needs keys to end the order, and no empty value in it.
test('every exported table has keys to end the order of its file, and no order column that can be empty', () => {
  const exported = Object.values(cds.model.definitions).filter((entity) => entity['@jod.export.measure'] && entity.query);
  assert.ok(exported.length > 10);
  for (const entity of exported) {
    const source = cds.model.definitions[entity.query.SELECT.from.ref[0]];
    const keys = Object.entries(source.elements).filter(([name, element]) => element.key && name !== 'version');
    assert.ok(keys.length, entity.name);
    for (const name of entity['@jod.export.order']) {
      assert.ok(source.elements[name].key || source.elements[name].notNull, `${entity.name} orders by ${name}`);
    }
  }
});

test('a download that breaks off is an error to the caller, and the export stays recorded', async (t) => {
  process.stdout.write('TEST\n');
  const probe = join(tmpdir(), `jod-probe-${process.pid}`);
  const handle = await open(probe, 'w');
  const handles = Object.getPrototypeOf(handle);
  const original = handles.createReadStream;
  await handle.close();
  await unlink(probe);
  let cut;
  handles.createReadStream = function createReadStream(options) {
    const whole = original.call(this, options);
    cut = whole;
    return Readable.from((async function* () {
      for await (const chunk of whole) {
        yield chunk.subarray(0, 100);
        throw new Error('the line dropped');
      }
    })(), { objectMode: false });
  };
  t.after(() => { handles.createReadStream = original; });

  const before = (await exports()).length;
  await assert.rejects(file('csv'));
  assert.equal((await exports()).length, before + 1, 'the audit row was committed before anything was sent');
  assert.ok(cut.destroyed, 'the file was closed');
});

test('no temporary file is left, after a file is sent or after one is refused', async () => {
  process.stdout.write('TEST\n');
  assert.equal((await file('csv')).status, 200);
  assert.deepEqual(await scratch(), []);
  // A row the export must not write, found after the file has been started.
  await db.run(cds.ql.UPDATE('jod.core.InvoiceLines').set({ currency_document: 'x' }).where({ load_id, line_key: 'P11' }));
  const before = (await exports()).length;
  assert.equal((await paged(2, () => file('csv'))).status, 500);
  assert.deepEqual(await scratch(), []);
  assert.equal((await exports()).length, before);
  await db.run(cds.ql.UPDATE('jod.core.InvoiceLines').set({ currency_document: 'BHD' }).where({ load_id, line_key: 'P11' }));
});

// The open files the export writes to, and what happens when it writes: the way to see that each one is closed again.
async function watchFiles(t, onWrite = () => {}) {
  const probe = join(tmpdir(), `jod-probe-${process.pid}`);
  const handle = await open(probe, 'w');
  const handles = Object.getPrototypeOf(handle);
  await handle.close();
  await unlink(probe);
  const { writeFile: write, createReadStream } = handles;
  const written = new Set();
  handles.writeFile = async function writeFile(...args) {
    written.add(this);
    await onWrite();
    return write.apply(this, args);
  };
  t.after(() => Object.assign(handles, { writeFile: write, createReadStream }));
  return { handles, createReadStream, written };
}
// A closed handle has no file descriptor. Closing is not instant, so it is waited for.
async function closed(written, what) {
  assert.equal(written.size, 1, what);
  const [handle] = written;
  for (let i = 0; i < 100 && handle.fd !== -1; i += 1) await new Promise((done) => { setTimeout(done, 20); });
  assert.equal(handle.fd, -1, `${what}: the file is still open`);
}

test('the file is closed after it is sent', async (t) => {
  process.stdout.write('TEST\n');
  const { written } = await watchFiles(t);
  assert.equal((await file('csv')).status, 200);
  await closed(written, 'sent');
});

test('the file is closed when the person leaves while it is being made', async (t) => {
  process.stdout.write('TEST\n');
  const gone = new AbortController();
  let release;
  const held = new Promise((done) => { release = done; });
  let started;
  const writing = new Promise((done) => { started = done; });
  const { written } = await watchFiles(t, () => { started(); return held; });
  const request = call('alice', "invoiced/exportLines(companies='all',format='csv',expected_version=1)", { signal: gone.signal });
  await writing;
  gone.abort();
  await assert.rejects(request);
  // Long enough for the server to see the connection close before the file is finished.
  await new Promise((done) => { setTimeout(done, 200); });
  release();
  await closed(written, 'left during the build');
});

test('the file is closed when the person leaves after it is made and before it is read', async (t) => {
  process.stdout.write('TEST\n');
  const { handles, createReadStream, written } = await watchFiles(t);
  handles.createReadStream = function patched(options) {
    cds.context.http.res.destroy();
    return createReadStream.call(this, options);
  };
  await assert.rejects(file('csv'));
  await closed(written, 'left before the read');
});

test('the file is closed when the export cannot be committed, and no file is sent', async (t) => {
  process.stdout.write('TEST\n');
  const commit = db.commit;
  t.after(() => { db.commit = commit; });
  const { written } = await watchFiles(t, () => {
    // As a lost connection would: the commit throws, and cds then rolls back.
    db.commit = async () => {
      db.commit = commit;
      throw new Error('the commit failed');
    };
  });
  const answer = await file('csv');
  assert.equal(answer.status, 500);
  assert.equal(answer.headers.get('content-disposition'), null);
  await closed(written, 'commit failed');
});

test('inside a $batch an export is refused, and the rest of the batch is answered', async () => {
  process.stdout.write('TEST\n');
  const before = (await exports()).length;
  for (const format of ['csv', 'xlsx']) {
    const answer = await call('alice', 'invoiced/$batch', {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ requests: [
        { id: '1', method: 'GET', url: `exportLines(companies='all',format='${format}',expected_version=1)` },
        { id: '2', method: 'GET', url: 'Lines?companies=all&$top=1' },
      ] }),
    });
    assert.equal(answer.status, 200, format);
    const [refused, read] = ['1', '2'].map((id) => answer.body.responses.find((response) => response.id === id));
    assert.equal(refused.status, 400, format);
    assert.match(refused.body.error.message, /on its own/);
    assert.equal(read.status, 200, format);
  }
  assert.equal((await exports()).length, before, 'nothing was recorded');
});

// The slot is freed when the answer is finished, which can be a moment after the caller has the last byte.
async function freed(what) {
  for (let i = 0; i < 200 && largeExportInHand(); i += 1) await new Promise((done) => { setTimeout(done, 10); });
  assert.equal(largeExportInHand(), false, `${what}: the large-export slot is still taken`);
}
// A file with more rows than `most` counts as large while `run` lasts.
async function largeAbove(most, run) {
  const usual = exportLimits.xlsx;
  exportLimits.xlsx = most;
  try {
    return await run();
  } finally {
    exportLimits.xlsx = usual;
  }
}
const narrow = () => call('alice',
  "invoiced/exportLines(companies='all',format='csv',expected_version=1,date_from=2026-01-01,date_to=2026-01-01)");
const rowCount = (csv) => Number(/^# row_count,(\d+)/m.exec(csv)[1]);

test('CSV takes up to 500,000 rows and a workbook 5,000, and the router waits five minutes for the file', async () => {
  process.stdout.write('TEST\n');
  assert.deepEqual(exportLimits, { csv: 500_000, xlsx: 5_000 });
  assert.match(await readFile(new URL('../mta.yaml', import.meta.url), 'utf8'), /forwardAuthToken: true\r?\n(\s+#.*\r?\n)?\s+timeout: 300000/);
});

test('each format is refused above its own limit', async (t) => {
  process.stdout.write('TEST\n');
  const usual = exportLimits.csv;
  exportLimits.csv = 3;
  t.after(() => { exportLimits.csv = usual; });
  const refused = await file('csv');
  assert.equal(refused.status, 422);
  assert.equal(refused.body.error.message, 'Narrow the filter: more than 3 rows');
  const workbook = await largeAbove(3, () => file('xlsx'));
  assert.equal(workbook.body.error.code, 'TooManyRows');
  assert.equal(workbook.body.error.message, 'Narrow the filter: more than 3 rows for an Excel file; CSV takes more');
});

test('only one large export is in hand at a time; small ones go on, and the next large one runs after it', async (t) => {
  process.stdout.write('TEST\n');
  const most = rowCount((await narrow()).body);
  assert.ok(rowCount((await file('csv')).body) > most);
  let release;
  const held = new Promise((done) => { release = done; });
  let started;
  const writing = new Promise((done) => { started = done; });
  let first = true;
  const { written } = await watchFiles(t, () => {
    if (!first) return undefined;
    first = false;
    started();
    return held;
  });
  await largeAbove(most, async () => {
    const running = file('csv');
    await writing;
    // The test database has one connection, so the second requests are asked directly, not over HTTP.
    const ask = (dates) => exportRows(db, new cds.User({ id: 'alice', roles: ['DASH_Viewer'] }),
      { companies: 'all', format: 'csv', expected_version: 1, ...dates }, 'InvoicedService.Lines', { name: 'InvoicedService' });
    const second = ask({});
    const small = ask({ date_from: '2026-01-01', date_to: '2026-01-01' });
    release();
    await assert.rejects(second, { code: 'ExportBusy', status: 429 });
    (await small).value.destroy();
    assert.equal((await running).status, 200);
    await freed('sent');
    assert.equal((await file('csv')).status, 200, 'the next large export');
    await freed('sent again');
  });
  assert.ok(written.size > 1);
});

test('a large export that fails leaves room for the next one', async () => {
  process.stdout.write('TEST\n');
  await largeAbove(1, async () => {
    await db.run(cds.ql.UPDATE('jod.core.InvoiceLines').set({ currency_document: 'x' }).where({ load_id, line_key: 'P11' }));
    assert.equal((await file('csv')).status, 500);
    await freed('failed');
    await db.run(cds.ql.UPDATE('jod.core.InvoiceLines').set({ currency_document: 'BHD' }).where({ load_id, line_key: 'P11' }));
    assert.equal((await file('csv')).status, 200);
    await freed('sent');
  });
});

test('for a person who has left, no more is read and no export is recorded', async (t) => {
  process.stdout.write('TEST\n');
  const gone = new AbortController();
  let release;
  const held = new Promise((done) => { release = done; });
  let started;
  const writing = new Promise((done) => { started = done; });
  let writes = 0;
  const before = (await exports()).length;
  const { handles, createReadStream, written } = await watchFiles(t, () => { writes += 1; started(); return held; });
  await largeAbove(1, () => paged(2, async () => {
    const request = call('alice', "invoiced/exportLines(companies='all',format='csv',expected_version=1)", { signal: gone.signal });
    await writing;
    gone.abort();
    await assert.rejects(request);
    await new Promise((done) => { setTimeout(done, 200); });
    release();
    await closed(written, 'left during a large file');
    assert.equal(writes, 1, 'only the heading was written');
    assert.equal((await exports()).length, before);
    await freed('left');
    handles.createReadStream = createReadStream;
    assert.equal((await file('csv')).status, 200, 'the next large export');
    await freed('sent');
  }));
});

test('a large file is refused when a newer version was published while it was being made', async () => {
  process.stdout.write('TEST\n');
  let published = false;
  const changing = Object.assign(Object.create(db), {
    run: async (query) => {
      const rows = await db.run(query);
      if (!published && query?.SELECT?.from?.ref?.[0] === 'jod.mart.InvoiceLines' && query.SELECT.orderBy) {
        published = true;
        await publishSynthetic(db);
      }
      return rows;
    },
  });
  const before = (await exports()).length;
  const ask = () => exportRows(changing, new cds.User({ id: 'alice', roles: ['DASH_Viewer'] }),
    { companies: 'all', format: 'csv', expected_version: 1 }, 'InvoicedService.Lines', { name: 'InvoicedService' });
  await largeAbove(1, () => assert.rejects(ask(), { code: 'VersionChanged', status: 409 }));
  await freed('refused at the end');
  assert.ok(published, 'the version was published mid-read');
  assert.equal((await exports()).length, before);
});

test('a file left by a process that stopped is removed, and nothing else', async () => {
  process.stdout.write('TEST\n');
  const stale = `jod-export-${randomUUID()}.rows`;
  const left = join(tmpdir(), stale);
  const other = join(tmpdir(), `jod-export-${process.pid}.ts`);
  await writeFile(left, Buffer.from('rows'));
  await writeFile(other, 'kept');
  await sweepExports();
  const names = await readdir(tmpdir());
  assert.ok(!names.includes(stale));
  assert.ok(names.includes(`jod-export-${process.pid}.ts`));
  await unlink(other);
});
