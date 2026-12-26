import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  CURRENCY_NOTE, NO_EUR_NOTE, POSSIBLE_LABEL, POSSIBLE_NOTE, asOfText, categoryLabel, countLabel, coverageAsOf,
  documentsText, failureInfo, postingRange, recoverableAmount, recoverableCount,
} from '../app/dashboard/pages/recoverable-money/present.js';
import { entryFor } from '../app/dashboard/registry.js';
import { AREAS, REPORT_QUESTIONS } from '../app/dashboard/areas.js';
import { notesFor } from '../app/dashboard/report-notes.js';
import { PAGE_MEASURES } from '../app/dashboard/data-dates-pages.js';
import { SHEET_MEASURE } from '../srv/admin-information.ts';

const pageSource = readFileSync(new URL('../app/dashboard/pages/recoverable-money/index.jsx', import.meta.url), 'utf8');
const presentSource = readFileSync(new URL('../app/dashboard/pages/recoverable-money/present.js', import.meta.url), 'utf8');
const serviceSource = readFileSync(new URL('../srv/recoverable-money-service.cds', import.meta.url), 'utf8');

test('possible label and notes say Finance must check and never claim a confirmed duplicate, credit or saving', () => {
  assert.equal(POSSIBLE_LABEL, 'Possible — Finance must check');
  assert.match(POSSIBLE_NOTE, /possible matches and open items only/i);
  assert.match(POSSIBLE_NOTE, /not confirmed duplicates, credits, advances or savings/i);
  assert.match(POSSIBLE_NOTE, /Finance must check each item/i);
  assert.match(CURRENCY_NOTE, /document currency/i);
  assert.match(CURRENCY_NOTE, /never added together/i);
  assert.match(NO_EUR_NOTE, /Group EUR is not built/i);
  assert.equal(categoryLabel('DUPLICATE'), 'Possible duplicate supplier invoices');
  assert.equal(categoryLabel('CREDIT'), 'Possible unused supplier credits');
  assert.equal(categoryLabel('ADVANCE'), 'Possible unused supplier advances');
  assert.equal(categoryLabel('OTHER'), 'OTHER');
  // Item_count counts duplicate groups for DUPLICATE and individual items for CREDIT and ADVANCE: name what each count is.
  assert.equal(countLabel('DUPLICATE'), 'Duplicate groups');
  assert.equal(countLabel('CREDIT'), 'Credit items');
  assert.equal(countLabel('ADVANCE'), 'Advance items');
  assert.equal(countLabel('OTHER'), 'Rows counted');
});

test('presentation helpers keep exact document-currency amounts, never coerce money and never show missing as zero', () => {
  const ready = recoverableAmount('100.00', {
    currency: 'EUR', company: 'S001', asOf: '2025-06-30', label: 'Possible amount',
  });
  assert.equal(ready.ok, true);
  assert.match(ready.display, /EUR 100\.00/);
  assert.match(ready.ariaLabel, /company S001/);
  assert.match(ready.ariaLabel, /basis DOCUMENT/);
  assert.match(ready.ariaLabel, /as of 30 Jun 2025/);

  const negative = recoverableAmount('-12.50', { currency: 'BHD', company: 'S002' });
  assert.equal(negative.ok, true);
  assert.match(negative.display, /-?BHD \(?12\.50\)?/);

  const noCurrency = recoverableAmount('10.00', { company: 'S001' });
  assert.equal(noCurrency.ok, false);
  assert.equal(noCurrency.state, 'unsupported');
  assert.match(noCurrency.reason, /currency is missing/i);

  const missing = recoverableAmount(null, { currency: 'EUR', company: 'S001' });
  assert.equal(missing.ok, false);
  assert.equal(missing.state, 'null');
  assert.notEqual(missing.display, 'EUR 0.00');

  assert.equal(recoverableCount(3, { company: 'S001', label: 'Documents' }).display, '3');
  assert.equal(recoverableCount(0, { company: 'S001', label: 'Documents' }).state, 'zero');
  assert.equal(recoverableCount(null, { company: 'S001', label: 'Documents' }).state, 'null');
  assert.equal(asOfText('2025-06-30'), '30 Jun 2025');
  assert.equal(asOfText(null), 'Not available');

  const dated = coverageAsOf([{ company_code: 'S001', as_of: '2025-06-30' }, { company_code: 'S002', as_of: '2025-06-30' }]);
  assert.deepEqual(dated, { available: true, display: 'As of 30 Jun 2025', frame: '30 Jun 2025', meta: '30 Jun 2025' });
  const differing = coverageAsOf([{ company_code: 'S001', as_of: '2025-06-30' }, { company_code: 'S002', as_of: '2025-05-31' }]);
  assert.equal(differing.available, true);
  assert.equal(differing.display, 'As of per company: S001 30 Jun 2025; S002 31 May 2025');
  assert.equal(differing.frame, 'per company: S001 30 Jun 2025; S002 31 May 2025');
  assert.ok(differing.display.includes('S001 30 Jun 2025') && differing.display.includes('S002 31 May 2025'));
  assert.doesNotMatch(differing.display, /Not available|—/);
  const partlyMissing = coverageAsOf([{ company_code: 'S001', as_of: '2025-06-30' }, { company_code: 'S002', as_of: null }]);
  assert.equal(partlyMissing.display, 'As of per company: S001 30 Jun 2025; S002 date not available');
  for (const noDate of [[], [{ company_code: 'S001', as_of: null }], [{ company_code: 'S001', as_of: '' }]]) {
    const missing = coverageAsOf(noDate);
    assert.deepEqual(missing, {
      available: false, display: 'As of date not available', frame: 'date not available', meta: 'date not available',
    });
    assert.doesNotMatch(missing.display, /20\d\d/);
  }
  assert.equal(postingRange('2025-01-10', '2025-04-10'), '10 Jan 2025 to 10 Apr 2025');
  assert.equal(postingRange('2025-01-10', '2025-01-10'), '10 Jan 2025');
  assert.equal(documentsText({ documents: 'A B', documents_truncated: false }), 'A B');
  assert.match(documentsText({ documents: 'A B', documents_truncated: true }), /truncated/);

  assert.equal(failureInfo(null), null);
  assert.equal(failureInfo({ status: 424, code: 'SourceNotPublished' }).state, 'unpublished');
  assert.equal(failureInfo({ status: 409, code: 'VersionChanged' }).state, 'stale');
  assert.equal(failureInfo({ status: 403 }).state, 'denied');
  assert.equal(failureInfo({ status: 500, message: 'secret detail' }, 'Safe message').state, 'error');
  assert.equal(failureInfo({ status: 500 }, 'Safe message').reason, 'Safe message');
  assert.ok(!presentSource.includes('parseFloat'));
  assert.ok(!presentSource.includes('Number('));
});

test('delivered rows are labelled possible only, read from the service and never converted, exported or totalled in the browser', () => {
  assert.ok(pageSource.includes('ReportFrame'));
  assert.ok(pageSource.includes('ReportNumber'));
  assert.ok(pageSource.includes('ReportStatePanel'));
  assert.ok(pageSource.includes("const SERVICE = 'odata/v4/recoverable-money/';"));
  assert.equal((pageSource.match(/\bquestion\s*=\s*"/g) ?? []).length, 1);
  assert.match(pageSource, /question="Where might money be tied up in duplicate invoices, unused credits or advances\?"/);
  assert.ok(pageSource.includes('POSSIBLE_LABEL'));
  assert.ok(pageSource.includes('NO_EUR_NOTE'));
  assert.ok(pageSource.includes('Rows counted'), 'the totals column names what item_count counts');
  assert.ok(pageSource.includes('label={countLabel(row.category)}'), 'each count names its own counted row');
  assert.doesNotMatch(pageSource, /label="Candidates"/);
  assert.doesNotMatch(pageSource, /<th scope="col">Candidates<\/th>/);
  assert.match(pageSource, /ReportStatePanel state="loading"/);
  assert.match(pageSource, /ReportStatePanel state="unsupported" title="Export not available"/);
  assert.doesNotMatch(pageSource, /\bparseFloat\b/);
  assert.doesNotMatch(pageSource, /Number\([^)]*(?:amount|total|price)/i);
  assert.doesNotMatch(pageSource, /\bEurSwitch\b|eurSummary|totalsEur/);
  assert.ok(pageSource.includes('data-as-of={asOf.frame}'), 'the top as-of display supplies the shell as-of value');
  assert.ok(pageSource.includes('asOf.display'), 'the top and figure show the returned as-of display');
  assert.doesNotMatch(pageSource, /as-of date per coverage row/);
  assert.doesNotMatch(serviceSource, /\bfunction\s+\w*export|@Core\.MediaType|\bentity\s+\w*Export/);
  assert.doesNotMatch(serviceSource, /\bfunction\s+\w+\s*\(/);
});

test('the recoverable-money page is registered ready in Finance & Payables with matching notes, questions and dating', () => {
  const entry = entryFor('recoverable-money');
  assert.ok(entry);
  assert.deepEqual({
    id: entry.id, area: entry.area, label: entry.label, kind: entry.kind, path: entry.path,
    roles: entry.roles, readiness: entry.readiness, filters: entry.filters, dateSemantics: entry.dateSemantics,
    currencyModes: entry.currencyModes, exportFormats: entry.exportFormats,
  }, {
    id: 'recoverable-money', area: 'payables', label: 'Recoverable money', kind: 'report',
    path: '#/report/recoverable-money', roles: ['DASH_Viewer'], readiness: 'ready', filters: ['company_code'],
    dateSemantics: 'as-of', currencyModes: ['DOCUMENT'], exportFormats: [],
  });
  assert.match(entry.coverage, /Finance must check|possible items only/i);
  assert.match(entry.coverage, /Group EUR not built/i);

  const payables = AREAS.find((area) => area.id === 'payables');
  assert.ok(payables.reportIds.includes('recoverable-money'));
  assert.equal(REPORT_QUESTIONS['recoverable-money'], 'Where might money be tied up in duplicate invoices, unused credits or advances?');
  assert.equal(notesFor('recoverable-money').definition,
    'Possible duplicate supplier invoices and unused supplier credits and advances, listed for Finance to check; document currency only, indicative and not certified to SAP.');
  assert.deepEqual(PAGE_MEASURES['recoverable-money'], ['recoverable-money']);
  assert.equal(SHEET_MEASURE['recoverable-money'], 'recoverable-money');
});
