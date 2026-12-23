// AUD-06, first step: the export reads its rows a page at a time and writes a CSV file to disk before sending it.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { open, readdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { after, test } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import cds from '@sap/cds';
import { exportPaging, sweepExports } from '../srv/export.ts';
import { grant, publishSynthetic, startServer } from './server.js';

const { db, call, stop } = await startServer({ alice: { roles: ['DASH_Viewer'] } });
after(stop);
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

test('a file left by a process that stopped is removed, and nothing else', async () => {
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
