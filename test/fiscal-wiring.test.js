import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { buildFiscalPeriods, fiscalAssignmentKey } from '../srv/core-fiscal.ts';
import { controlTotals } from '../srv/invoiced.ts';
import { publishInvoiced, stageInvoiced } from '../srv/publish.ts';
import { publishFiscalPeriods, stageFiscalPeriods } from '../srv/fiscal-publish.ts';
import { fiscalPeriodWhere } from '../srv/fiscal-service.ts';
import { grant, startServer } from './server.js';

const calendar = (companyCode, fiscalYearVariant, periods) => ({ companyCode, fiscalYearVariant, periods });
const ordinary = (fiscalYear, period, startDate, endDate) => ({ fiscalYear, period, startDate, endDate, special: false });
const special = (fiscalYear, period) => ({ fiscalYear, period, startDate: null, endDate: null, special: true });
const expected = [
  { company_code: 'S001', period: '2025-13', basis: 'DOCUMENT', currency: 'BHD', lines: 1, total: '50' },
  { company_code: 'S001', period: '2025-13', basis: 'LOCAL', currency: 'JPY', lines: 1, total: '500' },
  { company_code: 'S001', period: '2026-01', basis: 'DOCUMENT', currency: 'BHD', lines: 3, total: '30' },
  { company_code: 'S001', period: '2026-01', basis: 'LOCAL', currency: 'JPY', lines: 3, total: '300' },
  { company_code: 'S002', period: '2026-01', basis: 'DOCUMENT', currency: 'JPY', lines: 1, total: '100' },
  { company_code: 'S002', period: '2026-01', basis: 'LOCAL', currency: 'BHD', lines: 1, total: '0.250' },
];

test('fiscal comparison query groups companies by distinct period instead of nesting one predicate per company', () => {
  const companies = Array.from({ length: 1100 }, (_, index) => String(index).padStart(4, '0'));
  const keys = companies.map((company_code) => ({ company_code, period: { fiscalYear: '2026', period: 1 } }));
  keys.push({ company_code: 'S001', period: { fiscalYear: '2025', period: 13 } });
  const where = fiscalPeriodWhere(keys);
  assert.equal(where.filter((token) => token === 'or').length, 1);
  assert.equal(where.filter((token) => token?.xpr).length, 2);
  assert.equal(where[0].xpr.at(-1).list.length, 1100);
});

test('Invoiced fiscal periods build, reconcile, publish, compare and export under company scope', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001');
  const load_id = await loadSynthetic(app.db, 'invoiced');
  await buildInvoiced(app.db, load_id);
  const candidates = await app.db.run(cds.ql.SELECT.from('jod.core.InvoiceLines').where({ load_id, company_code: 'S001', origin: 'NON_PO' }));
  const moved = candidates.find((row) => row.net_document === '50.000000');
  assert.ok(moved);
  const calendars = [
    calendar('S001', 'SYN_APR', [
      ordinary('2024', 1, '2024-01-01', '2024-01-31'), special('2025', 13),
      ordinary('2026', 1, '2026-01-01', '2026-01-31'), ordinary('2026', 2, '2026-02-01', '2026-02-28'),
    ]),
    calendar('S002', 'SYN_CAL', [
      ordinary('2026', 1, '2025-12-15', '2026-01-31'), ordinary('2026', 2, '2026-02-01', '2026-02-28'),
    ]),
  ];
  const explicit = fiscalAssignmentKey('S001', moved.document_key, moved.line_key);
  await buildFiscalPeriods(app.db, load_id, calendars, { [explicit]: { fiscalYear: '2025', period: 13 } });
  assert.deepEqual(await stageFiscalPeriods(app.db, load_id, expected), { version: 1, status: 'checked', problem: '' });
  await publishFiscalPeriods(app.db, 1);

  const rows = await app.call('viewer', 'fiscal-periods/Periods?companies=S001');
  assert.equal(rows.status, 200);
  assert.equal(rows.body.value.length, 6);
  assert.equal(rows.body.value.every((row) => row.version === 1), true);
  const compared = await app.call('viewer', "fiscal-periods/compare(companies='S001',fiscal_year='2026',fiscal_period=1,basis='DOCUMENT',expected_version=1)?$format=json");
  assert.equal(compared.status, 200);
  assert.deepEqual(compared.body.groups.map((row) => [row.origin, row.currency, row.total,
    row.previous_period_amount, row.previous_period_change, row.prior_year_amount]), [
    ['NON_PO', 'BHD', '-50.000000', '50.000000', '-100.000000', null], ['PO', 'BHD', '80.000000', null, null, null],
  ]);
  const emptyCurrent = await app.call('viewer', "fiscal-periods/compare(companies='S001',fiscal_year='2026',fiscal_period=2,basis='DOCUMENT',expected_version=1)?$format=json");
  assert.equal(emptyCurrent.status, 424);
  const unknownYear = await app.call('viewer', "fiscal-periods/compare(companies='S001',fiscal_year='2030',fiscal_period=1,basis='DOCUMENT',expected_version=1)?$format=json");
  assert.equal(unknownYear.status, 400);
  assert.equal((await app.call('viewer', 'fiscal-periods/Periods?companies=S002')).status, 403);
  const file = await app.call('viewer', "fiscal-periods/exportPeriods(companies='S001',format='csv',expected_version=1)?$format=json");
  assert.equal(file.status, 200);
  assert.match(file.body, /S001,2025,13,DOCUMENT,BHD,NON_PO,50.000,1/);
});

// AUD-04: Home drew its trend from the first 200 period rows. `trend` answers with the whole history at once.
test('trend: the complete history, added up within one currency, ties to Invoiced', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const { SELECT, INSERT } = cds.ql;
  await grant(app.db, 'viewer', 'S001', 'S002');
  const load_id = await loadSynthetic(app.db, 'invoiced');
  await buildInvoiced(app.db, load_id);
  const lines = await app.db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id }));
  for (const line of lines) delete line.load_id;
  const invoiced = await stageInvoiced(app.db, load_id, controlTotals(lines, {
    company_currencies: { S001: 'JPY', S002: 'BHD' }, currency_decimals: { BHD: 3, JPY: 0 },
  }));
  await publishInvoiced(app.db, invoiced.version);
  await buildFiscalPeriods(app.db, load_id, ['S001', 'S002'].map((company) => calendar(company, 'SYNTHETIC',
    [ordinary('2026', 1, '2026-01-01', '2026-12-31')])));
  // The expected controls of the one period, per company, basis and currency (both origins together).
  const controls = new Map();
  for (const row of await app.db.run(SELECT.from('jod.core.FiscalPeriodTotals').where({ load_id }))) {
    const key = `${row.company_code}/${row.basis}/${row.currency}`;
    const item = controls.get(key) ?? { company_code: row.company_code, period: '2026-01', basis: row.basis,
      currency: row.currency, lines: 0, total: 0 };
    item.lines += row.lines;
    item.total += Number(row.total);
    controls.set(key, item);
  }
  const staged = await stageFiscalPeriods(app.db, load_id, [...controls.values()].map((c) => ({ ...c, total: String(c.total) })));
  assert.equal(staged.problem, '');
  await publishFiscalPeriods(app.db, staged.version);

  const get = async (path) => (await app.call('viewer', path)).body;
  const answer = await get("fiscal-periods/trend(companies='all')");
  assert.equal(answer.version, staged.version);
  assert.deepEqual(answer.not_published, []);
  const card = await get("invoiced/headline(companies='all')");
  const perCurrency = (rows) => rows.reduce((sums, row) => {
    const key = `${row.basis}/${row.currency}`;
    sums[key] = (sums[key] ?? 0) + Number(row.total);
    return sums;
  }, {});
  assert.deepEqual(perCurrency(answer.rows), perCurrency(card.totals));

  // Two companies in one currency and period are one row, and more than 200 rows all arrive.
  const isBhd = (r) => r.fiscal_year === '2026' && r.basis === 'DOCUMENT' && r.currency === 'BHD' && r.origin === 'PO';
  const before = answer.rows.find(isBhd);
  const row = { load_id, fiscal_year: '2026', fiscal_period: 1, basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', lines: 2, total: '1.5' };
  await app.db.run(INSERT.into('jod.core.FiscalPeriodTotals').entries([{ ...row, company_code: 'S002' },
    ...Array.from({ length: 250 }, (_, i) => ({ ...row, company_code: 'S001', fiscal_year: String(1700 + i) }))]));
  const more = await get(`fiscal-periods/trend(companies='all',expected_version=${staged.version})`);
  assert.equal(more.rows.length, answer.rows.length + 250);
  const after = more.rows.find(isBhd);
  assert.equal(Number(after.total), Number(before.total) + 1.5);
  assert.equal(after.lines, before.lines + 2);
  assert.equal(after.total.split('.')[1].length, 3);
  assert.equal(JSON.stringify(more.rows).includes('company_code'), false);

  assert.equal((await app.call('viewer', `fiscal-periods/trend(companies='all',expected_version=${staged.version + 1})`)).status, 409);
  assert.equal((await app.call('viewer', "fiscal-periods/trend(companies='S999')")).status, 403);

  // S003 is in the load's company masters with no invoices: the trend says which of the unpublished that is.
  await grant(app.db, 'viewer', 'S003');
  const named = async () => {
    const { not_published, no_activity } = await get("fiscal-periods/trend(companies='all')");
    return [not_published, no_activity];
  };
  // A synthetic load reads no client, so it proves no zero.
  assert.deepEqual(await named(), [['S003'], []]);
  await app.db.run(cds.ql.UPDATE('jod.load.LoadHeader').set({ plan: 'loader', state: 'complete' }).where({ load_id }));
  assert.deepEqual(await named(), [['S003'], ['S003']]);
  assert.equal((await app.call('viewer', "fiscal-periods/trend(companies='S003')")).status, 424);
  // What the Invoiced build left out is saved when Invoiced is staged: without that for this load nothing is claimed.
  await app.db.run(cds.ql.UPDATE('jod.mart.Versions').set({ load_id: 'another' }).where({ measure: 'invoiced' }));
  assert.deepEqual(await named(), [['S003'], []]);
});

test('fiscal build refuses missing calendar coverage and does not write partial rows', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await loadSynthetic(app.db, 'invoiced');
  await buildInvoiced(app.db, load_id);
  await assert.rejects(buildFiscalPeriods(app.db, load_id, [calendar('S001', 'SYNTHETIC', [
    ordinary('2026', 1, '2026-01-01', '2026-01-31'),
  ])]), /cover exactly the companies/);
  const rows = await app.db.run(cds.ql.SELECT.from('jod.core.FiscalPeriodTotals').where({ load_id }));
  assert.equal(rows.length, 0);
});

test('fiscal build rejects a variant identifier longer than its stored field', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await loadSynthetic(app.db, 'invoiced');
  await buildInvoiced(app.db, load_id);
  const invalid = ['S001', 'S002'].map((companyCode) => calendar(companyCode, 'V'.repeat(13), [
    ordinary('2026', 1, '2026-01-01', '2026-01-31'),
  ]));
  await assert.rejects(buildFiscalPeriods(app.db, load_id, invalid), /variant identifier must contain 1 through 12/);
});

test('fiscal publication records a failed independent control check', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await loadSynthetic(app.db, 'invoiced');
  await buildInvoiced(app.db, load_id);
  await buildFiscalPeriods(app.db, load_id, [
    calendar('S001', 'SYNTHETIC', [ordinary('2026', 1, '2026-01-01', '2026-01-31')]),
    calendar('S002', 'SYNTHETIC', [ordinary('2026', 1, '2026-01-01', '2026-01-31')]),
  ]);
  const failed = await stageFiscalPeriods(app.db, load_id, [{ ...expected[2], total: '31' }]);
  assert.equal(failed.status, 'failed');
  await assert.rejects(publishFiscalPeriods(app.db, failed.version), /Only a checked version/);
});
