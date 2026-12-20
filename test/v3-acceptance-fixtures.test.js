// V3 acceptance fixture proof: the new multi-month synthetic load keeps the
// parity-pinned January `invoiced` scenario intact and adds a February 2026
// S001 invoice so Invoiced/fiscal-period acceptance can prove two months from
// one published snapshot. Synthetic data only; no business values.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic, scenarios } from '../load/synthetic.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { controlTotals } from '../srv/invoiced.ts';
import { publishInvoiced, stageInvoiced } from '../srv/publish.ts';
import { startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({ alice: viewer });
after(stop);

const grant = (user_id, ...codes) => db.run(cds.ql.INSERT.into('jod.access.UserCompanies')
  .entries(codes.map((company_code) => ({ user_id, company_code }))));
await grant('alice', 'S001', 'S002');
const get = (path) => call('alice', `invoiced/${path}`);
const summary = (args) => get(`summary(${args})`);
const shown = (totals) => totals.map((t) => `${t.basis} ${t.company_code} ${t.currency} ${t.origin} ${t.total}`).sort();

test('multi-month is a loadable synthetic scenario next to the unchanged invoiced scenario', () => {
  assert.ok(scenarios().includes('multi-month'));
  assert.ok(scenarios().includes('invoiced'));
  const feb = readFileSync(new URL('../load/synthetic/multi-month/BKPF.csv', import.meta.url), 'utf8');
  assert.match(feb, /300,S001,1900000011,2026,KR,20260210,BHD,BKPF,,/);
  const jan = readFileSync(new URL('../load/synthetic/invoiced/BKPF.csv', import.meta.url), 'utf8');
  assert.doesNotMatch(jan, /1900000011/);
});

test('multi-month publishes January and February 2026 rows on one version and reconciles controls', async () => {
  const load_id = await loadSynthetic(db, 'multi-month');
  await buildInvoiced(db, load_id);
  const rows = await db.run(cds.ql.SELECT.from('jod.core.InvoiceLines').where({ load_id }));
  for (const row of rows) delete row.load_id;
  const options = {
    company_currencies: { S001: 'JPY', S002: 'BHD' }, currency_decimals: { BHD: 3, JPY: 0 },
  };
  const expected = controlTotals(rows, options);
  // One January control set and one February control set for S001.
  assert.deepEqual(
    expected.filter((row) => row.company_code === 'S001').map((row) => `${row.period} ${row.basis} ${row.currency}`),
    [
      '2026-01 DOCUMENT BHD',
      '2026-01 LOCAL JPY',
      '2026-02 DOCUMENT BHD',
      '2026-02 LOCAL JPY',
    ],
  );
  assert.deepEqual(
    expected.filter((row) => row.period === '2026-02' && row.company_code === 'S001').map((row) => row.total).sort(),
    ['100.125', '500'],
  );
  const { version, problem } = await stageInvoiced(db, load_id, expected);
  assert.equal(problem, '');
  await publishInvoiced(db, version);

  // January alone matches the parity-pinned invoiced fixture exactly.
  const january = (await summary("companies='S001,S002',date_from=2026-01-01,date_to=2026-01-31")).body;
  assert.equal(january.readiness, 'ready');
  assert.deepEqual([january.covered_from, january.covered_to], ['2026-01-01', '2026-02-10']);
  const parity = JSON.parse(readFileSync(new URL('../parity/invoiced/expected.json', import.meta.url), 'utf8'));
  assert.deepEqual(shown(january.totals), shown(parity.groups));

  // February alone shows only the February S001 invoice, in both bases. The
  // publication covers through 2026-02-10, so asking through 28 is partial
  // and names the actual covered range.
  const february = (await summary("companies='S001',date_from=2026-02-01,date_to=2026-02-28")).body;
  assert.equal(february.readiness, 'partial');
  assert.deepEqual([february.covered_from, february.covered_to], ['2026-01-01', '2026-02-10']);
  const februaryExact = (await summary("companies='S001',date_from=2026-02-01,date_to=2026-02-10")).body;
  assert.equal(februaryExact.readiness, 'ready');
  assert.deepEqual(shown(february.totals), [
    'DOCUMENT S001 BHD NON_PO 100.125',
    'LOCAL S001 JPY NON_PO 500',
  ]);

  // Two months together: rows and summary follow the same published version.
  const both = (await summary("companies='S001',date_from=2026-01-01,date_to=2026-02-28")).body;
  assert.equal(both.version, january.version);
  assert.deepEqual(shown(both.totals), [
    'DOCUMENT S001 BHD NON_PO 100.125',
    'DOCUMENT S001 BHD PO 80.000',
    'LOCAL S001 JPY NON_PO 500',
    'LOCAL S001 JPY PO 800',
  ]);
  const febRows = (await get(`Lines?companies=S001&expected_version=${both.version}&$filter=posting_date ge 2026-02-01 and posting_date le 2026-02-28`)).body.value;
  assert.equal(febRows.length, 1);
  assert.deepEqual(
    [febRows[0].company_code, febRows[0].posting_date, febRows[0].origin, febRows[0].net_document, febRows[0].currency_document, febRows[0].net_local, febRows[0].currency_local],
    ['S001', '2026-02-10', 'NON_PO', '100.125000', 'BHD', '500.000000', 'JPY'],
  );
  // A January-only row filter never returns the February invoice.
  const janRows = (await get(`Lines?companies=S001,S002&expected_version=${both.version}&$filter=posting_date le 2026-01-31`)).body.value;
  assert.equal(janRows.length, 5);
  assert.ok(janRows.every((row) => row.posting_date <= '2026-01-31'));
});
