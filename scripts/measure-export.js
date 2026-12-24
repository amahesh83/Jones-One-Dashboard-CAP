// Memory and time of a large CSV export, on made-up rows (AUD-06). Run by hand: node scripts/measure-export.js [rows] [rows per page]
// The data is kept in a SQLite file, and the server runs in a process of its own that only serves the export, so its
// memory is close to what jod-srv would hold: there the database is HANA, outside the app. Times are not HANA's.
import { Buffer } from 'node:buffer';
import { fork } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import cds from '@sap/cds';
import express from 'express';
import { installAccess } from '../srv/access.ts';
import { exportPaging } from '../srv/export.ts';
import { grant, publishSynthetic } from '../test/server.js';

const at = (url) => ({ kind: 'sqlite', credentials: { url } });
const MB = (bytes) => `${Math.round(bytes / 1024 / 1024)} MB`;

async function prepared() {
  cds.env.jod = { ...cds.env.jod, access: 'token', admins: [] };
  installAccess();
  const model = await cds.load(['db', 'srv']);
  cds.model = cds.compile.for.nodejs(model);
  return model;
}

async function serve(data, page) {
  if (page) exportPaging.rows = Number(page);
  cds.env.requires.auth = { kind: 'mocked', users: { alice: { roles: ['DASH_Viewer'] } } };
  await prepared();
  cds.db = cds.services.db = await cds.connect.to(at(data));
  cds.db.model = cds.model;
  const app = express();
  await cds.serve('all').from(cds.model).in(app);
  const server = app.listen(0, () => process.send({ port: server.address().port }));
  process.on('message', (message) => {
    if (message === 'stop') process.exit(0);
    process.send({ rss: process.memoryUsage().rss, peak: process.resourceUsage().maxRSS * 1024 });
  });
}

async function fill(data, rows) {
  const model = await prepared();
  const db = await cds.deploy(model).to(at(data));
  db.model = cds.model;
  cds.db = cds.services.db = db;
  await publishSynthetic(db);
  await grant(db, 'alice', 'S001', 'S002');
  const [{ load_id }] = await db.run(cds.ql.SELECT.from('jod.mart.Versions').orderBy('version desc').limit(1));
  const [{ total }] = await db.run(cds.ql.SELECT.from('jod.mart.InvoiceLines').columns('count(*) as total')
    .where({ version: 1 }));
  await db.run(`INSERT INTO jod_core_InvoiceLines (load_id, company_code, document_key, line_key, posting_date, origin,
      event_kind, net_document, currency_document, net_local, currency_local, reversal_document, reversal_line)
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
    SELECT ?, CASE WHEN i % 4 = 0 THEN 'S002' ELSE 'S001' END, printf('51%08d/2026', i), printf('%06d', i % 5000),
      date('2026-01-01', '+' || (i % 180) || ' days'), 'PO', 'INVOICE', printf('%d.%03d', i % 90000, i % 1000), 'BHD',
      printf('%d', i % 900000), 'JPY', '', '' FROM n`, [rows - Number(total), load_id]);
  await db.disconnect?.();
}

async function measure(rows, page = '') {
  const folder = await mkdtemp(join(tmpdir(), 'jod-measure-'));
  const data = join(folder, 'measure.sqlite');
  await fill(data, rows);
  const child = fork(fileURLToPath(import.meta.url), ['serve', data, page], { env: { ...process.env, TMPDIR: folder, TEMP: folder } });
  const next = () => new Promise((done, failed) => {
    child.once('message', done);
    child.once('exit', (code) => failed(new Error(`the server stopped (${code})`)));
  });
  const memory = () => { const answer = next(); child.send('memory'); return answer; };
  try {
    const { port } = await next();
    const get = (path) => globalThis.fetch(`http://localhost:${port}/odata/v4/invoiced/${path}`,
      { headers: { authorization: `Basic ${Buffer.from('alice:').toString('base64')}` } });
    await (await get('Lines?companies=all&$top=1')).arrayBuffer();
    const idle = await memory();
    for (let run = 1; run <= 2; run += 1) {
      const started = Date.now();
      const response = await get("exportLines(companies='all',format='csv',expected_version=1)");
      const first = Date.now() - started;
      if (response.status !== 200) throw new Error(`${response.status} ${await response.text()}`);
      let bytes = 0;
      let lines = 0;
      let head = '';
      for await (const chunk of response.body) {
        bytes += chunk.length;
        if (head.length < 4000) head += Buffer.from(chunk).toString('utf8', 0, 4000);
        for (let i = chunk.indexOf(10); i >= 0; i = chunk.indexOf(10, i + 1)) lines += 1;
      }
      const notes = head.split('\r\n').findIndex((line) => !line.replace('\ufeff', '').startsWith('#'));
      const stated = Number(/^# row_count,(\d+)/m.exec(head)[1]);
      const now = await memory();
      console.log(`run ${run}: ${stated} rows stated, ${lines - notes - 2} in the file, ${MB(bytes)}; `
        + `first byte after ${(first / 1000).toFixed(1)} s, all after ${((Date.now() - started) / 1000).toFixed(1)} s; `
        + `server memory ${MB(idle.rss)} before, ${MB(now.rss)} after, ${MB(now.peak)} at its highest`);
    }
  } finally {
    const gone = new Promise((done) => child.once('exit', done));
    if (child.connected) child.send('stop');
    await gone;
    await rm(folder, { recursive: true, force: true });
  }
}

if (process.argv[2] === 'serve') await serve(process.argv[3], process.argv[4]);
else await measure(Number(process.argv[2] ?? 500_000), process.argv[3]);
