// Unit tests for the area-page Company First helpers (lane H / package 3B).
// Synthetic values only; exact decimal strings for money.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  allocationCoverageRows, allocationPanelState, allocationSummaryRows,
  areaPartialNotice, areaShowsDocumentCurrency, collectAreaCurrencies, createAreaFormat, currencyCountLabel,
  parseCompanyCodes, procurementCompanyRows, procurementTableState, reportedCompanyCount,
} from '../app/dashboard/area-company-first.js';
import { AREAS } from '../app/dashboard/areas.js';
import { entries } from '../app/dashboard/registry.js';
import { NUMBER_FORMAT_DEFAULTS } from '../app/dashboard/number-format.js';

const read = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

test('area formatter defaults to NUMBER_FORMAT_DEFAULTS typed renderers without Number coercion', () => {
  const format = createAreaFormat();
  assert.deepEqual(format.preferences, { ...NUMBER_FORMAT_DEFAULTS });
  assert.equal(format.amountText('4307094.84', { iso: 'AED' }), 'AED 4,307,094.84');
  assert.equal(format.amountText('100100100', { iso: 'EUR' }), 'EUR 100,100,100.00');
  assert.equal(format.amountText('-155245.800000', { iso: 'AED' }), 'AED (155,245.80)');
  assert.equal(format.amountText('999.999', { iso: 'AED' }), 'AED 1,000.00');
  assert.equal(format.amountText('0', { iso: 'AED' }), 'AED 0.00');
  assert.equal(format.amountText('9007199254740993.01', { iso: 'AED' }), 'AED 9,007,199,254,740,993.01');
  assert.match(format.amountAccessible('-125.2550', { iso: 'JPY' }), /exact -125\.2550 JPY|JPY 125\.2550/);
  assert.equal(format.amountExact('-125.2500', { iso: 'JPY' }).includes('125.2500'), true);
  assert.equal(format.amountText(null, { iso: 'EUR' }), '—');
  assert.equal(format.amountText('not-a-number', { iso: 'EUR' }), '—');
  // A JS number is refused for money rather than converted through floating point.
  assert.equal(format.amountResult(4307094.84, { iso: 'EUR' }).ok, false);
  assert.equal(format.amountResult(4307094.84, { iso: 'EUR' }).text, '—');
  // Counts stay whole integers and grouping applies.
  assert.equal(format.countText(100100), '100,100');
  assert.equal(format.countText('7'), '7');
  assert.equal(format.countResult('1.5').ok, false);
  assert.equal(format.countText(null), '—');
  // Identifier text is never grouped.
  assert.equal(format.identifierText('00010'), '00010');
});

test('area formatter honours validated preferences (point grouping, decimal places, ISO after)', () => {
  const format = createAreaFormat({
    grouping: 'point', decimalPlaces: 2, display: 'exact',
    currencyDisplay: 'iso-after', negativeStyle: 'accounting', percentDigits: 2,
  });
  assert.equal(format.amountText('4307094.84', { iso: 'EUR' }), '4.307.094,84 EUR');
  assert.equal(format.amountText('-125.2500', { iso: 'JPY' }), '(125,25) JPY');
  assert.equal(format.amountExact('-125.2500', { iso: 'JPY' }).includes('125,2500'), true);
  // Corrupt preference payload falls back to the defaults.
  const fallback = createAreaFormat(['bad']);
  assert.equal(fallback.preferences.grouping, NUMBER_FORMAT_DEFAULTS.grouping);
  assert.equal(fallback.preferences.decimalPlaces, NUMBER_FORMAT_DEFAULTS.decimalPlaces);
  // Company First injected callbacks use the shared formatter for cells.
  assert.equal(format.formatValue('1000', { kind: 'money', iso: 'EUR' }), '1.000,00 EUR');
  assert.equal(format.formatValue('1000', { kind: 'count' }), '1.000');
  assert.equal(format.formatExact('-125.2500', { kind: 'money', iso: 'JPY' }), '(125,2500) JPY');
});

test('applied-scope helpers count currencies and parse selected companies', () => {
  assert.deepEqual(parseCompanyCodes('all'), { all: true, codes: [] });
  assert.deepEqual(parseCompanyCodes('S002, S001,S002'), { all: false, codes: ['S002', 'S001'] });
  assert.deepEqual(collectAreaCurrencies({
    a: { status: 'ready', payload: { data: { totals: [{ currency: 'BHD' }, { currency: 'JPY' }] } } },
    b: { status: 'ready', payload: { rows: [{ currency: 'EUR' }] } },
    c: { status: 'error' },
  }), ['BHD', 'EUR', 'JPY']);
  assert.equal(currencyCountLabel(['BHD', 'JPY']), 'Company currencies · 2 currencies kept separate');
  assert.equal(currencyCountLabel(['BHD']), 'Company currency · BHD');
  assert.equal(currencyCountLabel([]), 'Company currency');
  // AUD-78: where document-currency rows are on the page, the count says it covers both.
  assert.equal(currencyCountLabel(['BHD', 'JPY'], { document: true }), '2 company and document currencies kept separate');
  assert.equal(currencyCountLabel(['BHD'], { document: true }), 'Company currency · BHD');
  assert.equal(areaShowsDocumentCurrency({ a: { status: 'ready', payload: { rows: [{ basis: 'LOCAL' }] } } }), false);
  assert.equal(areaShowsDocumentCurrency({ a: { status: 'ready', payload: { data: { groups: [{ basis: 'DOCUMENT' }] } } } }), true);
  assert.equal(areaPartialNotice({ a: { status: 'ready', payload: { meta: { readiness: 'partial' } } } }), true);
  assert.equal(areaPartialNotice({ a: { status: 'ready', payload: { meta: { notPublished: ['S002'] } } } }), true);
  assert.equal(areaPartialNotice({ a: { status: 'ready', payload: { meta: { readiness: 'ready', notPublished: [] } } } }), false);
  assert.equal(reportedCompanyCount({
    a: { status: 'ready', payload: { rows: [{ company_code: 'S001' }, { company_code: 'S002' }] } },
    b: { status: 'ready', payload: { data: { totals: [{ company_code: 'S002' }] } } },
  }, ['a', 'b']), 2);
});

function procurementFixtures(overrides = {}) {
  const poCounts = overrides.poCounts ?? {
    status: 'ready',
    payload: {
      rows: [
        { version: 3, company_code: 'S001', currency: 'BHD', po_headers: 7, po_lines: 21, date_from: '2026-03-01', date_to: '2026-03-31', loaded_at: '2026-04-01' },
        { version: 3, company_code: 'S002', currency: 'AED', po_headers: 2, po_lines: 4, date_from: '2026-04-01', date_to: '2026-04-30', loaded_at: '2026-05-01' },
      ],
      meta: { version: 3 },
    },
  };
  const committed = overrides.committed ?? {
    status: 'ready',
    payload: {
      data: {
        version: 31, readiness: 'ready', covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [],
        totals: [
          { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', total: '900.00', lines: 3 },
          { company_code: 'S001', basis: 'LOCAL', currency: 'BHD', total: '850.00', lines: 3 },
          { company_code: 'S002', basis: 'DOCUMENT', currency: 'AED', total: '250.00', lines: 1 },
        ],
      },
      meta: { version: 31, coveredFrom: '2026-03-01', coveredTo: '2026-03-31' },
    },
  };
  const openCommitment = overrides.openCommitment ?? {
    status: 'ready',
    payload: {
      data: {
        version: 32, readiness: 'ready', not_published: [],
        totals: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', total: '300.00', lines: 2 }],
      },
      meta: { version: 32 },
    },
  };
  return { poCounts, committed, openCommitment };
}

test('procurement company rows use company currency, own coverage dates and no browser sum', () => {
  const fixtures = procurementFixtures();
  const rows = procurementCompanyRows({ ...fixtures, selectedCompanies: ['S001', 'S002'] });
  assert.equal(rows.length, 2);
  const s001 = rows.find((row) => row.code === 'S001');
  assert.equal(s001.iso, 'BHD');
  assert.deepEqual(Object.keys(s001.cells).sort(), ['committed', 'coverage', 'openCommitment', 'poCount']);
  assert.equal(s001.cells.poCount.state, 'ready');
  assert.equal(s001.cells.poCount.value, '7');
  assert.equal(s001.cells.poCount.kind, 'count');
  assert.equal(s001.cells.poCount.source.coverage, '2026-03-01 to 2026-03-31');
  assert.equal(s001.cells.poCount.source.asOf, '2026-04-01');
  // Company currency (Local basis) is chosen where both exist, as on Home; the two are never added.
  assert.equal(s001.cells.committed.value, '850.00');
  assert.equal(s001.cells.committed.basis, 'LOCAL');
  assert.equal(s001.detail.note.includes('company currency (Local basis)'), true);
  assert.equal(s001.cells.openCommitment.value, '300.00');
  assert.equal(s001.cells.coverage.state, 'ready');
  assert.equal(s001.cells.coverage.label, 'Reported · 2026-03-01 to 2026-03-31');
  assert.equal(s001.detail.breakdown.some((item) => item.label === 'PO lines' && item.value === '21'), true);
  // S002 has no Open commitment row: honest absence, not zero or invented.
  const s002 = rows.find((row) => row.code === 'S002');
  assert.equal(s002.iso, 'AED');
  assert.equal(s002.cells.poCount.value, '2');
  assert.equal(s002.cells.committed.value, '250.00');
  assert.equal(s002.cells.openCommitment.state, 'empty');
  assert.equal(s002.cells.openCommitment.value, undefined);
  // Selected company with no returned row stays represented as unpublished.
  const withMissing = procurementCompanyRows({ ...fixtures, selectedCompanies: ['S001', 'S999'] });
  const missing = withMissing.find((row) => row.code === 'S999');
  assert.equal(missing.cells.poCount.state, 'unpublished');
  assert.equal(missing.cells.coverage.state, 'unpublished');
  assert.equal(missing.cells.committed.state, 'empty');
  assert.equal(missing.detail.breakdown.length, 0);
});

test('procurement rows keep unpublished and error states honest per read and per company', () => {
  const unpublished = procurementCompanyRows({
    poCounts: { status: 'error', error: { code: 'SourceNotPublished', status: 424 } },
    committed: { status: 'error', error: { code: 'SourceNotPublished', status: 424 } },
    openCommitment: { status: 'error', error: { code: 'SourceNotPublished', status: 424 } },
    selectedCompanies: ['S001'],
  });
  assert.equal(unpublished.length, 1);
  assert.equal(unpublished[0].cells.poCount.state, 'unpublished');
  assert.equal(unpublished[0].cells.committed.state, 'unpublished');
  assert.equal(unpublished[0].cells.openCommitment.state, 'unpublished');
  assert.equal(unpublished[0].cells.coverage.state, 'unpublished');
  const state = procurementTableState({
    hasScope: true, poCounts: { status: 'error', error: { status: 424, code: 'SourceNotPublished' } },
    committed: { status: 'error', error: { status: 424, code: 'SourceNotPublished' } },
    openCommitment: { status: 'error', error: { status: 424, code: 'SourceNotPublished' } },
    rows: unpublished,
  });
  assert.equal(state, 'ready', 'cells still carry per-company unpublished states');
  assert.equal(procurementTableState({
    hasScope: true, poCounts: { status: 'error', error: { status: 424, code: 'SourceNotPublished' } },
    committed: { status: 'error', error: { status: 424, code: 'SourceNotPublished' } },
    openCommitment: { status: 'error', error: { status: 424, code: 'SourceNotPublished' } },
    rows: [],
  }), 'unpublished');
  assert.equal(procurementTableState({ hasScope: true, rows: [] }), 'loading');
  // Multiple summary rows for one company are never summed or picked arbitrarily.
  const many = procurementCompanyRows({
    poCounts: { status: 'ready', payload: { rows: [{ version: 1, company_code: 'S001', currency: 'BHD', po_headers: 1, po_lines: 1 }] } },
    committed: {
      status: 'ready',
      payload: { data: { version: 2, totals: [
        { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', total: '10.00' },
        { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', total: '20.00' },
      ] }, meta: { version: 2 } },
    },
    openCommitment: { status: 'ready', payload: { data: { version: 3, totals: [] }, meta: { version: 3 } } },
    selectedCompanies: ['S001'],
  });
  assert.equal(many[0].cells.committed.state, 'unsupported');
  assert.equal(many[0].cells.committed.value, undefined);
});

test('AUD-64: a company that orders in several currencies still shows its company-currency figures', () => {
  const totals = (total) => ({
    status: 'ready',
    payload: { data: { version: 4, totals: [
      { company_code: 'S001', basis: 'DOCUMENT', currency: 'AED', total: '11.00' },
      { company_code: 'S001', basis: 'DOCUMENT', currency: 'USD', total: '22.00' },
      { company_code: 'S001', basis: 'LOCAL', currency: 'BHD', total },
    ] }, meta: { version: 4 } },
  });
  const [row] = procurementCompanyRows({
    poCounts: { status: 'ready', payload: { rows: [{ version: 1, company_code: 'S001', currency: 'BHD', po_headers: 1, po_lines: 2 }] } },
    committed: totals('7.500'),
    openCommitment: totals('2.250'),
    selectedCompanies: ['S001'],
  });
  assert.equal(row.cells.committed.state, 'ready');
  assert.equal(row.cells.committed.value, '7.500');
  assert.equal(row.cells.committed.iso, 'BHD');
  assert.equal(row.cells.openCommitment.value, '2.250');
  assert.equal(row.cells.openCommitment.iso, 'BHD');
});

test('Allocation summary/coverage helpers and states never invent totals', () => {
  const summary = { status: 'ready', payload: { data: { readiness: 'ready', version: 5, totals: [{ company_code: 'IE01' }] }, meta: { version: 5 } } };
  const coverage = { status: 'ready', payload: { rows: [{ company_code: 'IE01', source_line_count: 1, account_row_count: 1 }], meta: { version: 5 } } };
  assert.equal(allocationSummaryRows(summary).length, 1);
  assert.equal(allocationCoverageRows(coverage).length, 1);
  assert.equal(allocationPanelState(summary, coverage), 'ready');
  assert.equal(allocationPanelState({ status: 'error', error: { status: 424 } }, coverage), 'unpublished');
  assert.equal(allocationPanelState({ status: 'ready', payload: { data: { totals: [] } } }, { status: 'ready', payload: { rows: [] } }), 'empty');
  assert.equal(allocationPanelState(undefined, undefined), 'loading');
  assert.equal(allocationPanelState({ status: 'error', error: { status: 500 } }, coverage), 'error');
});

test('area-page wiring: Company First table, shared formatter, no dead allocation lookup, 20 reports once', () => {
  const source = read('../app/dashboard/area-page.jsx');
  assert.equal(source.includes('CompanyFirstSurface'), true);
  assert.equal(source.includes('CompanyHierarchy'), true);
  assert.equal(source.includes('area-company-first.js'), true);
  assert.equal(source.includes("item.id === 'allocation'"), false, 'dead allocation lookup removed');
  assert.equal(source.includes("'allocation-summary': async"), true);
  assert.equal(source.includes("'allocation-coverage': async"), true);
  const areasSource = read('../app/dashboard/areas.js');
  assert.equal(areasSource.includes("call: 'allocation-summary'"), true);
  assert.equal(areasSource.includes("call: 'allocation-coverage'"), true);
  assert.equal(/parseFloat\s*\(/.test(source), false, 'no parseFloat in area-page');
  // No Number coercion of the money formatting path.
  assert.equal(/Number\([^)]*\.total/.test(source), false);
  assert.equal(/Number\(row\.total\)/.test(source), false);

  const helper = read('../app/dashboard/area-company-first.js');
  assert.equal(helper.includes("from './number-format.js'"), true);
  assert.equal(/parseFloat\s*\(/.test(helper), false);

  // All 20 business reports remain linked exactly once in their areas in registry order.
  const reportEntries = entries.filter((entry) => entry.kind === 'report');
  assert.equal(reportEntries.length, 20);
  const linked = AREAS.flatMap((area) => area.reportIds);
  assert.equal(linked.length, 20);
  assert.equal(new Set(linked).size, 20);
  assert.deepEqual([...linked].sort(), reportEntries.map((entry) => entry.id).sort());
  const groupFinance = AREAS.find((area) => area.id === 'group-finance');
  assert.deepEqual(groupFinance.reportIds, ['invoiced-by-company', 'fiscal-trend', 'allocation']);
  assert.equal(AREAS.find((area) => area.id === 'procurement').reportIds.length, 7);
  // No read references a call that the page has no fetcher for (checked by name).
  const helperReads = AREAS.flatMap((area) => area.reads.map((read) => read.call));
  for (const call of new Set(helperReads)) {
    assert.ok(source.includes(`'${call}'`), `area-page.jsx defines fetcher or call for ${call}`);
  }
  // Every area reportId exists in the registry and sits in that area.
  for (const area of AREAS) {
    for (const id of area.reportIds) {
      const entry = reportEntries.find((candidate) => candidate.id === id);
      assert.ok(entry, `${area.id}: ${id} is a registered report`);
      assert.equal(entry.area, area.id, `${area.id}: ${id} belongs to this area`);
    }
  }
  // Allocated summary/read helper does not hide a missing allocation report link.
  const allocationLabel = reportEntries.find((entry) => entry.id === 'allocation')?.label;
  assert.equal(allocationLabel, 'Allocation');
});
