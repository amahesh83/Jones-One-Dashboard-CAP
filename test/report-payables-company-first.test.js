// Company First contracts for the Finance & Payables report pages (Invoiced,
// Paid, Invoice Timing, Payables Ageing). Pure helpers and static source
// checks; synthetic values only, no SAP or business data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { resolveReportValue, resolveTypedColumn } from '../app/dashboard/report-values.js';
import {
  cardEffectiveDates,
  cardValueState,
  lineColumnsForBasis,
  originLabel,
  readinessInfo,
  summaryErrorInfo,
  unresolvedOrigins,
} from '../app/dashboard/pages/invoiced/view.js';
import {
  monthScope,
  paidFailureInfo,
  paidLineColumns,
  partialMonthNotice,
  PAID_EXPORT_DISCLOSURE,
} from '../app/dashboard/pages/paid/view.js';
import {
  dayPreferences,
  TIMING_EXPORT_DISCLOSURE,
  timingFailureInfo,
  timingValueProps,
} from '../app/dashboard/pages/timing/view.js';
import {
  AGEING_CONTRACT_FACTS,
  AGEING_EXPORTS_REASON,
  ageingFailureInfo,
  countProps,
  groupAmountProps,
} from '../app/dashboard/pages/payables-ageing/view.js';

const pageSource = (folder) => readFileSync(
  new URL(`../app/dashboard/pages/${folder}/index.jsx`, import.meta.url),
  'utf8',
);
const viewSource = (folder) => readFileSync(
  new URL(`../app/dashboard/pages/${folder}/view.js`, import.meta.url),
  'utf8',
);

test('typed values format exact canonical decimals with explicit role, ISO, basis, company and dates', () => {
  const invoiceColumns = lineColumnsForBasis('DOCUMENT', 'ready');
  assert.ok(!invoiceColumns.some(({ key }) => key === 'net_local' || key === 'currency_local'));
  const invoiceDocument = invoiceColumns.find(({ key }) => key === 'net_document');
  const invoiceRow = {
    company_code: 'S001',
    posting_date: '2026-01-10',
    document_key: '00010',
    line_key: '001',
    net_document: '-155245.800000',
    currency_document: 'BHD',
  };
  const invoiceValue = resolveTypedColumn(invoiceRow, invoiceDocument);
  assert.equal(invoiceValue.display, 'BHD (155,245.80)');
  assert.match(invoiceValue.ariaLabel, /currency BHD/);
  assert.match(invoiceValue.ariaLabel, /company S001/);
  assert.match(invoiceValue.ariaLabel, /basis DOCUMENT/);
  assert.match(invoiceValue.ariaLabel, /effective 10 Jan 2026/);
  assert.match(invoiceValue.ariaLabel, /status Published/);
  assert.match(invoiceValue.ariaLabel, /exact source -155245\.800000/);
  // Leading-zero identifiers stay text and are never grouped.
  assert.equal(resolveReportValue(invoiceRow.document_key, { role: 'identifier' }).display, '00010');
  assert.equal(invoiceRow.line_key, '001');

  const paidAmount = paidLineColumns().find(({ key }) => key === 'amount');
  const paidValue = resolveTypedColumn({
    company_code: 'S001',
    month: '2026-02',
    entry_class: 'VENDOR_PAYMENT',
    basis: 'LOCAL',
    currency: 'JPY',
    source_year: '2026',
    payment_key: '1500000001',
    line_key: '001',
    event_key: '5100000001',
    amount: '-1100.000000',
  }, paidAmount);
  assert.equal(paidValue.display, 'JPY (1,100.00)');
  assert.match(paidValue.ariaLabel, /basis LOCAL/);
  assert.match(paidValue.ariaLabel, /effective Feb 2026/);
  assert.match(paidValue.ariaLabel, /exact source -1100\.000000/);

  const longTotal = '12345678901234567890.123456';
  const ageing = resolveReportValue(groupAmountProps({
    company_code: 'S001',
    basis: 'DOCUMENT',
    currency: 'EUR',
    age_basis: 'posting_date',
    as_of: '2026-06-30',
    total_text: longTotal,
  }));
  assert.equal(ageing.display, 'EUR 12,345,678,901,234,567,890.12');
  assert.match(ageing.ariaLabel, /exact source 12345678901234567890\.123456/);
  assert.match(ageing.ariaLabel, /effective as of 30 Jun 2026/);
  const zeroCount = resolveReportValue(countProps(0, { label: 'Lines', company: 'S001', asOf: '2026-06-30' }));
  assert.equal(zeroCount.display, '0');
  assert.equal(zeroCount.state, 'zero');
  assert.match(zeroCount.ariaLabel, /status Published zero/);
  const missingCount = resolveReportValue(countProps(null, { label: 'Lines', company: 'S001' }));
  assert.equal(missingCount.ok, false);
  assert.notEqual(missingCount.display, '0');

  const timingCount = resolveReportValue(timingValueProps(100100, {
    kind: 'count', label: 'Source invoices', company: 'S001', asOf: '2026-12-12T15:45:00.000Z',
  }));
  assert.equal(timingCount.display, '100,100');
  assert.match(timingCount.ariaLabel, /exact source 100100/);
  const daysPreferences = dayPreferences({ decimalPlaces: 6 });
  const signedDays = resolveReportValue(timingValueProps(-5, {
    kind: 'days', label: 'Earliest exception (days)', company: 'S001',
  }), { preferences: daysPreferences });
  assert.equal(signedDays.display, '-5');
  assert.equal(signedDays.sourceValue, '-5');
  const zeroDays = resolveReportValue(timingValueProps('0.0', {
    kind: 'days', label: 'Median days', company: 'S001',
  }), { preferences: dayPreferences({}) });
  assert.equal(zeroDays.display, '0.0');
  assert.equal(zeroDays.state, 'zero');
  const unscored = resolveReportValue(timingValueProps(null, {
    kind: 'days', label: 'Median days', company: 'S002', status: 'no_data',
  }), { preferences: dayPreferences({}) });
  assert.equal(unscored.ok, false);
  assert.equal(unscored.state, 'no-activity');
  assert.match(unscored.ariaLabel, /not zero/);
});

test('Invoiced and Paid view helpers keep origins, partial months and distinct states explicit', () => {
  assert.equal(originLabel('PO'), 'PO');
  assert.equal(originLabel('NON_PO'), 'No PO');
  // An origin outside the server allow-list is never relabelled as PO or No PO.
  assert.equal(originLabel('UNRESOLVED'), 'Unresolved origin');
  const unresolved = unresolvedOrigins([
    { company_code: 'S001', origin: 'PO' },
    { company_code: 'S001', origin: 'UNRESOLVED' },
  ]);
  assert.equal(unresolved.length, 1);
  assert.equal(unresolved[0].origin, 'UNRESOLVED');

  const card = {
    readiness: 'partial',
    version: 7,
    covered_from: '2026-01-01',
    covered_to: '2026-01-04',
    not_published: ['S002'],
    totals: [],
  };
  const view = { from: '2026-01-01', to: '2026-01-31' };
  assert.equal(cardValueState(card), 'partial');
  assert.equal(cardValueState({ readiness: 'ready', not_published: [] }), 'ready');
  assert.equal(cardEffectiveDates(card, view), '1 Jan 2026 to 31 Jan 2026');
  const partial = readinessInfo(card, view);
  assert.equal(partial.state, 'partial');
  assert.match(partial.reason, /1 Jan 2026 to 4 Jan 2026/);
  assert.match(partial.reason, /Not published: S002/);
  assert.match(partial.effectiveDates, /1 Jan 2026 to 4 Jan 2026/);
  assert.equal(readinessInfo({ ...card, readiness: 'wrong-period', not_published: [] }, view).state, 'empty');
  assert.equal(readinessInfo({ ...card, readiness: 'no-data', not_published: [] }, view).state, 'no-activity');
  assert.equal(summaryErrorInfo({ code: 'SourceNotPublished', status: 424 }).state, 'unpublished');
  assert.equal(summaryErrorInfo({ code: 'VersionChanged', status: 409 }).state, 'stale');
  assert.equal(summaryErrorInfo({ code: 'Forbidden', status: 403 }).state, 'denied');
  assert.equal(summaryErrorInfo({ message: 'failed' }).state, 'error');

  assert.deepEqual(monthScope({ from: '2026-01-15', to: '2026-02-20' }), { from: '2026-01', to: '2026-02' });
  assert.equal(monthScope({ from: '', to: '' }), null);
  assert.deepEqual(monthScope({ from: '2026-02-01', to: '2026-01-01' }), { invalid: true });
  const partialNotice = partialMonthNotice(
    { from: '2026-01-15', to: '2026-02-20' },
    { from: '2026-01', to: '2026-02' },
  );
  assert.match(partialNotice, /partial month cannot be represented/);
  assert.match(partialNotice, /15 Jan 2026 to 20 Feb 2026/);
  assert.equal(partialMonthNotice(
    { from: '2026-01-01', to: '2026-02-28' },
    { from: '2026-01', to: '2026-02' },
  ), null);
  assert.match(PAID_EXPORT_DISCLOSURE, /500,000 rows for CSV and 5,000 for Excel/);
  assert.match(PAID_EXPORT_DISCLOSURE, /exact source values/);
  assert.equal(paidFailureInfo({ code: 'SourceNotPublished', status: 424 }).state, 'unpublished');
  assert.equal(paidFailureInfo({ code: 'VersionChanged', status: 409 }).state, 'stale');
  assert.equal(paidFailureInfo({ code: 'Forbidden', status: 403 }).state, 'denied');
  assert.equal(paidFailureInfo({ message: 'failed' }).state, 'error');
});

test('Timing and Payables Ageing helpers state denominators, exclusions, ageing basis and unavailable due dates', () => {
  assert.equal(timingFailureInfo({ code: 'SourceNotPublished', status: 424 }).state, 'unpublished');
  assert.equal(timingFailureInfo({ code: 'VersionChanged', status: 409 }).state, 'stale');
  assert.equal(timingFailureInfo({ code: 'Forbidden', status: 403 }).state, 'denied');
  assert.equal(timingFailureInfo({ message: 'failed' }).state, 'error');
  assert.match(TIMING_EXPORT_DISCLOSURE, /500,000 rows for CSV and 5,000 for Excel/);
  assert.match(TIMING_EXPORT_DISCLOSURE, /date range is not applied/);

  assert.equal(ageingFailureInfo({ code: 'SourceNotPublished', status: 424 }).state, 'unpublished');
  assert.equal(ageingFailureInfo({ code: 'VersionChanged', status: 409 }).state, 'stale');
  assert.equal(ageingFailureInfo({ code: 'Forbidden', status: 403 }).state, 'denied');
  assert.equal(ageingFailureInfo({ message: 'failed' }, 'safe message').state, 'error');
  assert.match(AGEING_EXPORTS_REASON, /no export functions/);
  assert.match(AGEING_EXPORTS_REASON, /no CSV or Excel file/);
  assert.match(AGEING_CONTRACT_FACTS.invoiceAge, /Invoice age — open since posting date/);
  assert.match(AGEING_CONTRACT_FACTS.invoiceAge, /never presented as a due date or overdue/);
  assert.match(AGEING_CONTRACT_FACTS.specialGl, /FBL1N/);
  assert.match(AGEING_CONTRACT_FACTS.specialGl, /special G\/L items are shown separately/);
  assert.match(AGEING_CONTRACT_FACTS.specialGl, /never.*Jones down-payment chains/);
  assert.match(AGEING_CONTRACT_FACTS.dueDate, /Due-date ageing is unavailable/);
  assert.match(AGEING_CONTRACT_FACTS.dueDate, /No overdue or payment-blocked amount is claimed/);
  assert.match(AGEING_CONTRACT_FACTS.fbl1n, /Finance decision 0\.9/);
  const pendingBasis = resolveReportValue(groupAmountProps({
    company_code: 'S002',
    basis: 'DOCUMENT',
    currency: 'JPY',
    as_of: '2026-06-30',
    total_text: '100',
  }));
  assert.equal(pendingBasis.state, 'partial');
  assert.match(pendingBasis.limitation, /Finance decision 0\.9/);
  assert.equal(pendingBasis.display, 'JPY 100.00');
});

test('all four pages use the shared shell, typed values and state panels without float money or HTML injection', () => {
  const requiredStates = ['stale', 'unpublished', 'error', 'denied', 'loading'];
  for (const folder of ['invoiced', 'paid', 'timing', 'payables-ageing']) {
    const page = pageSource(folder);
    const view = viewSource(folder);
    assert.match(page, /from '\.\.\/\.\.\/report-values\.jsx'/, `${folder}: shared ReportNumber import`);
    assert.match(page, /ReportStatePanel/, `${folder}: shared state panel`);
    assert.match(page, /report-values\.js/, `${folder}: shared exact formatter`);
    assert.doesNotMatch(page, /\bparseFloat\b/, `${folder}: no parseFloat`);
    assert.doesNotMatch(
      page,
      /Number\s*\(\s*(?:[A-Za-z0-9_.?]*\.)?(?:total|amount|net_document|net_local|total_text|median_days)\s*\)/,
      `${folder}: money is never coerced with Number`,
    );
    assert.doesNotMatch(page + view, /dangerouslySetInnerHTML/, `${folder}: no raw HTML rendering`);
    for (const state of requiredStates) {
      assert.match(page + view, new RegExp(`['"]${state}['"]`), `${folder}: distinct state ${state}`);
    }
  }
  assert.match(pageSource('invoiced'), /state="truncated"/);
  assert.match(pageSource('invoiced'), /originLabel\(item\.origin\)/);
  assert.match(pageSource('invoiced'), /ReportStatePanel state="loading"/);
  assert.match(pageSource('paid'), /partialMonthNotice/);
  assert.match(pageSource('paid'), /Net Paid withheld/);
  assert.match(pageSource('timing'), /No average of company averages/);
  assert.match(pageSource('timing'), /Source invoices are the coverage denominator/);
  assert.match(pageSource('payables-ageing'), /AGEING_CONTRACT_FACTS\.invoiceAge/);
  assert.match(pageSource('payables-ageing'), /AGEING_CONTRACT_FACTS\.specialGl/);
  assert.match(pageSource('payables-ageing'), /AGEING_CONTRACT_FACTS\.dueDate/);
  assert.match(pageSource('payables-ageing'), /AGEING_EXPORTS_REASON/);
  assert.match(pageSource('payables-ageing'), /state="unsupported"/);
});
