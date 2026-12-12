// The whole journey on synthetic data: card, rows, export, the audit trail, and a publish in the
// middle of paging.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { grant, publishSynthetic, startServer } from './server.js';

const { db, call, stop } = await startServer({
  bob: { roles: ['DASH_Viewer'] }, admin: { roles: ['DASH_Admin'] },
});
after(stop);

test('card to rows to export, on one version, with an audit trail', async () => {
  await publishSynthetic(db);
  await grant(db, 'bob', 'S001', 'S002');
  const get = (path) => call('bob', `invoiced/${path}`);

  const companies = (await call('bob', 'companies/myCompanies()')).body.value.map((c) => c.code);
  assert.deepEqual(companies, ['S001', 'S002']);

  // The card.
  const card = (await get("summary(companies='all')")).body;
  assert.equal(card.readiness, 'ready');
  const lines = card.totals.filter((t) => t.basis === 'DOCUMENT').reduce((n, t) => n + t.lines, 0);
  assert.equal(lines, 5);

  // Its rows, two at a time, add up to the card.
  const page = (skip, version) => get(`Lines?companies=all&expected_version=${version}`
    + `&$orderby=company_code,posting_date,document_key,line_key&$top=2&$skip=${skip}`);
  const rows = [];
  for (const skip of [0, 2, 4]) rows.push(...(await page(skip, card.version)).body.value);
  assert.equal(rows.length, lines);
  for (const total of card.totals) {
    const [currency, amount] = total.basis === 'LOCAL'
      ? ['currency_local', 'net_local'] : ['currency_document', 'net_document'];
    const mine = rows.filter((r) => r.company_code === total.company_code && r.origin === total.origin
      && r[currency] === total.currency);
    // Thousandths, as whole numbers: no rounding in the comparison.
    const thousandths = (text) => Math.round(Number(text) * 1000);
    assert.equal(mine.reduce((n, r) => n + thousandths(r[amount]), 0), thousandths(total.total));
    assert.equal(mine.length, total.lines);
  }

  // The export holds the same rows.
  const download = (version) => get(`exportLines(companies='all',format='csv',expected_version=${version})`);
  const file = await download(card.version);
  assert.equal(file.status, 200);
  for (const row of rows) assert.ok(file.body.includes(`,${row.document_key},${row.line_key},`), row.document_key);
  assert.ok(file.body.includes('# row_count,5'));

  // A publish in the middle of paging: the old view cannot continue or export.
  const next = await publishSynthetic(db);
  assert.equal((await page(2, card.version)).status, 409);
  assert.equal((await download(card.version)).status, 409);
  assert.equal((await get("summary(companies='all')")).body.version, next);
  assert.equal((await page(2, next)).status, 200);

  // The trail an administrator sees: the queries, and one export with its count.
  const trail = (await call('admin', 'audit/Events?$orderby=at')).body.value;
  assert.ok(trail.some((e) => e.action === 'query' && e.subject === 'InvoicedService.summary' && e.user_id === 'bob'));
  assert.ok(trail.some((e) => e.action === 'query' && e.subject === 'InvoicedService.Lines'));
  const exports = trail.filter((e) => e.action === 'export');
  assert.deepEqual(exports.map((e) => [e.user_id, e.row_count, e.version]), [['bob', 5, card.version]]);
  assert.equal((await call('bob', 'audit/Events')).status, 403);
});
