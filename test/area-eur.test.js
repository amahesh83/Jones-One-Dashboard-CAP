// Group currency EUR helpers for the business-area dashboards (decision 37): URL contracts, measure selection,
// exact display ranking and source guards. Synthetic values only; no SAP data and no finance arithmetic.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  AREA_EUR_MEASURES, allocationSummaryEurUrl, areaEurMeasures, barWidthsFor, commitmentAgeingCoverageUrl,
  commitmentAgeingGroupsEurUrl, commitmentAgeingSummaryEurUrl, committedSummaryEurUrl,
  dpcCoverageUrl, dpcTotalsEurUrl, eurCompanyRows, eurFiguresOfResult, fiscalTrendEurUrl,
  incompleteOriginCoverageUrl, incompleteOriginGroupsEurUrl, invoicedMonthlyEurUrl, invoicedSummaryEurUrl,
  isSeveralCompanies, openCommitmentSummaryEurUrl, paidSummaryEurUrl, payablesAgeingCoverageUrl,
  payablesAgeingGroupsEurUrl, payablesAgeingTotalsEurUrl, rankDpcCompanies, rankEurCompanies, sortEurBuckets,
  supplierSpendEurUrl,
} from '../app/dashboard/area-eur.js';

const read = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const view = { companies: 'S001,S002', from: '2026-01-01', to: '2026-03-31' };

test('area EUR summary URLs carry currency_view=EUR and the chosen companies and dates', () => {
  for (const url of [
    invoicedSummaryEurUrl(view), invoicedMonthlyEurUrl(view), paidSummaryEurUrl(view), committedSummaryEurUrl(view),
  ]) {
    assert.match(url, /companies='S001%2CS002'/);
    assert.match(url, /date_from=2026-01-01/);
    assert.match(url, /date_to=2026-03-31/);
    assert.match(url, /currency_view='EUR'/);
  }
  const open = openCommitmentSummaryEurUrl(view);
  assert.match(open, /^odata\/v4\/open-commitment\/summary\(/);
  assert.match(open, /currency_view='EUR'/);
  assert.doesNotMatch(open, /date_from/);
  assert.match(fiscalTrendEurUrl(view), /fiscal-periods\/trend\(companies='S001%2CS002',currency_view='EUR'\)/);
  assert.match(allocationSummaryEurUrl(view), /allocation\/summary\(companies='S001%2CS002',currency_view='EUR'\)/);
  assert.match(supplierSpendEurUrl(view, 21), /expected_version=21.*currency_view='EUR'/);
  assert.match(payablesAgeingTotalsEurUrl('S001,S002'), /totalsEur\(companies='S001%2CS002'\)/);
  assert.match(dpcTotalsEurUrl('S001,S002'), /totalsEur\(companies='S001%2CS002'\)/);
});

test('area EUR entity reads are pinned to one version and the shown rate type', () => {
  assert.match(commitmentAgeingCoverageUrl('S001'), /commitment-ageing\/Coverage\?companies=S001.*top=200/);
  const summary = commitmentAgeingSummaryEurUrl('S001', 61);
  assert.match(summary, /expected_version=61/);
  assert.match(summary, /currency_view='EUR'/);
  const firstGroups = commitmentAgeingGroupsEurUrl('S001', { version: 61 });
  assert.match(firstGroups, /GroupsEur\?companies=S001&expected_version=61&/);
  assert.match(firstGroups, /rate_type/);
  assert.doesNotMatch(firstGroups, /expected_rate_type=/);
  const pinned = commitmentAgeingGroupsEurUrl('S001', { version: 61, rateType: 'M' });
  assert.match(pinned, /expected_rate_type=M/);
  assert.match(pinned, /amount_eur/);

  assert.match(payablesAgeingCoverageUrl('S001'), /payables-ageing\/Coverage\?companies=S001/);
  assert.match(payablesAgeingGroupsEurUrl('S001', { version: 41, rateType: 'EURX' }), /payables-ageing\/GroupsEur.*expected_version=41.*expected_rate_type=EURX/);
  assert.match(payablesAgeingGroupsEurUrl('S001', { version: 41 }), /amount_eur/);
  assert.match(incompleteOriginCoverageUrl('S001'), /incomplete-origin\/Coverage\?companies=S001/);
  assert.match(incompleteOriginGroupsEurUrl('S001', 51), /incomplete-origin\/GroupsEur\?companies=S001&expected_version=51/);
  assert.match(dpcCoverageUrl('S001'), /down-payment-chains\/Coverage\?companies=S001/);
});

test('every area declares its server EUR measures; only ready EUR answers count', () => {
  assert.deepEqual(Object.keys(AREA_EUR_MEASURES).sort(), ['group-finance', 'payables', 'procurement', 'projects', 'suppliers']);
  for (const measures of Object.values(AREA_EUR_MEASURES)) {
    for (const measure of measures) {
      assert.ok(measure.call && measure.reportId && measure.label);
    }
  }
  const eur = { rate_type: 'EURX', state: 'ready', total: '10.00' };
  const results = {
    'committed-summary': { status: 'ready', payload: { data: { eur }, meta: {} } },
    'open-commitment-summary': { status: 'error', error: { code: 'EurNotAvailable' } },
    'commitment-ageing': { status: 'ready', payload: { meta: { eur: { ...eur, rate_type: 'M' } } } },
  };
  const found = areaEurMeasures('procurement', results);
  assert.deepEqual(found.map((item) => item.call), ['committed-summary', 'commitment-ageing']);
  assert.equal(found[0].reportId, 'committed');
  assert.equal(found[1].eur.rate_type, 'M');
  assert.equal(eurFiguresOfResult({ status: 'ready', payload: { data: { totals: [] } } }), null);
  assert.equal(eurFiguresOfResult({ status: 'error', payload: { data: { eur } } }), null);
});

test('a total over several companies is noted; a single company is not several', () => {
  assert.equal(isSeveralCompanies({ companies: 'all' }), true);
  assert.equal(isSeveralCompanies({ companies: 'S001,S002' }), true);
  assert.equal(isSeveralCompanies({ companies: 'S001' }), false);
  assert.equal(isSeveralCompanies(null), false);
  assert.equal(isSeveralCompanies({}), false);
});

test('companies are ranked by exact decimal amount, states kept and missing amounts last', () => {
  const eur = {
    companies: [
      { company_code: 'S002', state: 'ready', total: '900.00', lines: 1, lines_without_rate: 0 },
      { company_code: 'S001', state: 'ready', total: '1000.00', lines: 2, lines_without_rate: 0 },
      { company_code: 'S003', state: 'none', total: null, lines: 1, lines_without_rate: 1 },
      { company_code: 'S004', state: 'incomplete', total: '-20.00', lines: 1, lines_without_rate: 1 },
    ],
  };
  const rows = eurCompanyRows(eur);
  assert.deepEqual(rows.map((row) => row.company_code), ['S002', 'S001', 'S003', 'S004']);
  // 1000.00 is larger than 900.00 numerically, not as text.
  assert.deepEqual(rankEurCompanies(rows, { field: 'total', direction: 'desc' }).map((row) => row.company_code), ['S001', 'S002', 'S004', 'S003']);
  assert.deepEqual(rankEurCompanies(rows, { field: 'total', direction: 'asc' }).map((row) => row.company_code), ['S004', 'S002', 'S001', 'S003']);
  assert.deepEqual(rankEurCompanies(rows, { field: 'company_code', direction: 'asc' }).map((row) => row.company_code), ['S001', 'S002', 'S003', 'S004']);
  assert.equal(rankEurCompanies(rows, { field: 'total', direction: 'desc' })[3].state, 'none');
  assert.equal(rankEurCompanies(rows, { field: 'total', direction: 'desc' })[3].total, null);
  assert.equal(eur.companies[0].total, '900.00');
});

test('down payment and supplier class rows rank by exact decimal without changing returned values', () => {
  const figures = [
    { company_code: 'S002', state: 'ready', certified_period: '200.00', still_to_pay: '150.00' },
    { company_code: 'S001', state: 'incomplete', certified_period: '1200.00', still_to_pay: null },
    { company_code: '', state: 'incomplete', certified_period: '1400.00', still_to_pay: '150.00' },
  ];
  assert.deepEqual(rankDpcCompanies(figures).map((row) => row.company_code), ['S001', 'S002']);
  assert.equal(rankDpcCompanies(figures)[0].state, 'incomplete');
  assert.deepEqual(rankDpcCompanies(figures, { field: 'still_to_pay', direction: 'desc' }).map((row) => row.company_code), ['S002', 'S001']);
  assert.deepEqual(
    sortEurBuckets([
      { bucket: 'CREDITOR', amount: '700.00' },
      { bucket: 'SUBCLASS', amount: '1000.00' },
      { bucket: 'UNCLASSIFIED', amount: null },
    ]).map((row) => row.bucket),
    ['SUBCLASS', 'CREDITOR', 'UNCLASSIFIED'],
  );
});

test('bar widths scale exact decimal magnitudes with BigInt, presentation only', () => {
  assert.deepEqual(barWidthsFor(['100.00', '50.0', null, '-100.00']), [100, 50, 0, 100]);
  assert.deepEqual(barWidthsFor(['0.00', '0.00']), [0, 0]);
  assert.deepEqual(barWidthsFor([]), []);
});

test('area pages carry no "Group EUR unavailable" fallback and the EUR switch is in the address', () => {
  const areaPage = read('../app/dashboard/area-page.jsx');
  const areaEur = read('../app/dashboard/area-eur.jsx');
  const areas = read('../app/dashboard/areas.js');
  const main = read('../app/dashboard/main.jsx');
  for (const source of [areaPage, areaEur, areas]) {
    assert.equal(/Group EUR unavailable/i.test(source), false);
  }
  assert.equal(areas.includes('consolidated-group-eur'), false);
  assert.match(main, /const eurPage = supportsEur\(route, selectedPage\?\.id \?\? null\)/);
  assert.match(main, /\['report', 'home-next', 'needs', 'area', 'compare'\]\.includes\(route\.name\)/);
  assert.match(main, /<AreaPage[^>]*groupEur=\{groupEur\}/s);
  assert.match(areaPage, /<AreaEurDashboard/);
  assert.match(areaPage, /EUR_FETCHERS/);
});
