// Compare companies in group currency EUR: server reads, server totals with state, one EUR scale, and no
// "Group EUR unavailable" text on the Compare screens. All data and figures are made up.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { overviewSummaryUrls, supplierSpendUrl } from '../app/dashboard/compare-data.js';
import {
  compareCoverageChips,
  eurCompanyRows,
  eurFigureOfRows,
  eurMeasureView,
  eurRateTypes,
  eurRatesMixed,
  invoiceCounts,
  measureCoverage,
  scopeSummary,
} from '../app/dashboard/compare-model.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = (relative) => readFileSync(path.join(root, relative), 'utf8');

function renderCompareParts() {
  const built = buildSync({
    stdin: {
      contents: `
        import { createElement } from 'react';
        import { renderToStaticMarkup } from 'react-dom/server';
        import { ScopeBand } from './app/dashboard/compare-common.jsx';
        import { CompareEurFinancials, SelectionScopeBand } from './app/dashboard/compare-panels.jsx';
        import { CurrencyHelpDialog, DisplaySettingsDialog } from './app/dashboard/compare-dialogs.jsx';
        export const render = (name, props) => renderToStaticMarkup(createElement(
          { ScopeBand, SelectionScopeBand, CompareEurFinancials, CurrencyHelpDialog, DisplaySettingsDialog }[name], props));
      `,
      resolveDir: root,
      loader: 'jsx',
    },
    bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic',
  });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(
    module_, module_.exports, createRequire(import.meta.url),
  );
  return module_.exports.render;
}

test('Compare asks the server for EUR figures only when Group EUR is chosen', () => {
  const view = { companies: 'S001,S002', from: '2025-01-01', to: '2025-12-31' };
  const plain = overviewSummaryUrls(view);
  for (const [key, url] of Object.entries(plain)) {
    assert.doesNotMatch(url, /currency_view/, key);
  }
  const eur = overviewSummaryUrls(view, { eur: true });
  for (const [key, url] of Object.entries(eur)) {
    assert.match(url, /currency_view='EUR'/, key);
  }
  assert.match(eur.invoiced, /date_from=2025-01-01,date_to=2025-12-31/);
  assert.doesNotMatch(eur.open, /date_from/);
  assert.doesNotMatch(supplierSpendUrl(view, 4), /currency_view|expected_rate_type/);
  const spend = supplierSpendUrl(view, 4, { eur: true, rateType: 'M' });
  assert.match(spend, /currency_view='EUR'/);
  assert.match(spend, /expected_rate_type='M'/);
});

test('Group EUR describes one scale, never separate currency groups, and keeps the selected companies', () => {
  const companies = [
    { code: 'S001', name: 'Synthetic One', currency: 'DKK' },
    { code: 'S002', name: 'Synthetic Two', currency: 'SEK' },
  ];
  const groups = [{ currency: 'DKK' }, { currency: 'SEK' }];
  const summary = scopeSummary({ companies, groups, view: { companies: 'S001,S002' }, eur: true });
  assert.equal(summary.desc, '2 companies selected · Group currency EUR · one scale');
  assert.doesNotMatch(summary.desc, /currencies|kept separate/);
  const single = scopeSummary({ companies: [companies[0]], groups, view: { companies: 'S001' }, eur: true });
  assert.equal(single.desc, 'S001 · Group currency EUR');
  const plain = scopeSummary({ companies, groups, view: { companies: 'S001,S002' } });
  assert.match(plain.desc, /2 currencies · amounts kept separate/);
});

test('EUR invoice counts and coverage read the EUR basis without treating it as invalid', () => {
  const data = {
    version: 9, readiness: 'ready', covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [],
    totals: [
      { company_code: 'S001', basis: 'EUR', currency: 'EUR', origin: 'PO', total: '100.00', lines: 2, state: 'ready', lines_without_rate: 0 },
      { company_code: 'S001', basis: 'EUR', currency: 'EUR', origin: 'NON_PO', total: '25.00', lines: 1, state: 'ready', lines_without_rate: 0 },
      { company_code: 'S002', basis: 'EUR', currency: 'EUR', origin: 'PO', total: null, lines: 1, state: 'none', lines_without_rate: 1 },
    ],
    eur: {
      rate_type: 'EURX', state: 'incomplete', total: '125.00', lines: 4, lines_without_rate: 1,
      companies: [
        { company_code: 'S001', state: 'ready', total: '125.00', lines: 3, lines_without_rate: 0 },
        { company_code: 'S002', state: 'none', total: null, lines: 1, lines_without_rate: 1 },
      ],
      not_converted: [{ company_code: '', currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' }],
    },
  };
  const counts = invoiceCounts(data);
  assert.equal(counts.invalid, false);
  assert.equal(counts.basis, 'EUR');
  assert.equal(counts.byCompany.get('S001').total, 3n);
  assert.equal(counts.byCompany.get('S001').nonPo, 1n);
  assert.equal(counts.byCompany.get('S002').total, 1n);
  const coverage = measureCoverage({ loading: false, error: null, data }, ['S001', 'S002']);
  assert.equal(coverage.status, 'ready');
  assert.equal(coverage.reported, 2);
});

test('EUR refusals keep their own reason and never fall back to company currency or "not published"', () => {
  const refused = { loading: false, data: null, error: { status: 424, code: 'EurNotAvailable' } };
  const view = eurMeasureView(refused);
  assert.equal(view.kind, 'refused');
  assert.equal(view.reason, 'EUR is available after the next load');
  assert.equal(eurMeasureView({ loading: false, data: null, error: { status: 424, code: 'EurHeldBack' } }).reason,
    'EUR is held back: a check failed');
  assert.equal(eurMeasureView({ loading: false, data: { version: 1, totals: [] }, error: null }).kind, 'error');
  assert.equal(eurMeasureView({ loading: false, data: { version: 1, eur: { companies: [] } }, error: null }).kind,
    'no-amounts');
  const coverage = measureCoverage(refused, ['S001']);
  assert.equal(coverage.status, 'eur-refused');
  assert.match(coverage.label, /EUR is available after the next load/);
  const chips = compareCoverageChips({ companies: [{ code: 'S001' }], states: { invoiced: refused } });
  assert.equal(chips.chips.find((chip) => chip.key === 'invoiced').statusLabel, 'EUR is available after the next load');
});

test('answers at two rate types are detected so the page reads them again and never shows a mix', () => {
  const answer = (rate_type) => ({ data: { eur: { rate_type } } });
  assert.deepEqual(eurRateTypes({ invoiced: answer('M'), paid: answer('M') }), ['M']);
  assert.deepEqual(eurRateTypes({ invoiced: answer('EURX'), paid: answer('M') }), ['EURX', 'M']);
  assert.equal(eurRatesMixed({ invoiced: answer('EURX'), paid: answer('M') }), true);
  assert.equal(eurRatesMixed({ invoiced: answer('P'), paid: answer('P') }), false);
});

test('company rows keep the server EUR state and never add or convert amounts in the browser', () => {
  const states = {
    invoiced: { data: {
      version: 1, not_published: [],
      totals: [
        { company_code: 'S001', basis: 'EUR', currency: 'EUR', origin: 'PO', total: '10.00', lines: 1, state: 'ready', lines_without_rate: 0 },
        { company_code: 'S001', basis: 'EUR', currency: 'EUR', origin: 'NON_PO', total: null, lines: 1, state: 'none', lines_without_rate: 1 },
      ],
      eur: { rate_type: 'EURX', state: 'incomplete', total: '10.00', lines: 2, lines_without_rate: 1, companies: [] },
    } },
    paid: { data: {
      version: 2, not_published: [],
      totals: [{ company_code: 'S001', basis: 'EUR', currency: 'EUR', total: '4.50', lines: 1, state: 'ready', lines_without_rate: 0 }],
      eur: { rate_type: 'EURX', state: 'ready', total: '4.50', lines: 1, lines_without_rate: 0, companies: [] },
    } },
    committed: { data: { version: 3, not_published: [], totals: [], eur: { rate_type: 'EURX', state: 'ready', total: null, lines: 0, lines_without_rate: 0, companies: [] } } },
    open: { data: { version: 4, not_published: [], totals: [], eur: { rate_type: 'EURX', state: 'ready', total: null, lines: 0, lines_without_rate: 0, companies: [] } } },
  };
  const [row] = eurCompanyRows({
    companies: [{ code: 'S001', name: 'Synthetic One', currency: 'DKK', nameWithheld: false }],
    states,
    poState: { data: { rows: [{ company_code: 'S001', po_headers: 2, po_lines: 3 }] } },
    exact: true,
    format: { preferences: { display: 'exact' }, display: 'exact' },
  });
  assert.equal(row.invoicedPo[0].amount, 'EUR 10.00');
  assert.equal(row.invoicedPo[0].state, 'ready');
  assert.equal(row.invoicedNonPo[0].state, 'none');
  assert.equal(row.invoicedNonPo[0].linesWithoutRate, 1);
  assert.equal(row.invoicedNonPo[0].amount, null);
  assert.equal(row.paid[0].amount, 'EUR 4.50');
  assert.equal(row.committed, null);
  const figures = eurFigureOfRows([{ company_code: 'S001', basis: 'EUR', currency: 'EUR', total: '5.00', state: 'incomplete', lines_without_rate: 2 }], true, { preferences: { display: 'exact' }, display: 'exact' });
  assert.equal(figures[0].state, 'incomplete');
  assert.equal(figures[0].linesWithoutRate, 2);
});

test('no Compare screen file carries the old Group EUR unavailable text', () => {
  for (const file of [
    'app/dashboard/compare-common.jsx',
    'app/dashboard/compare-companies.jsx',
    'app/dashboard/compare-panels.jsx',
    'app/dashboard/compare-dialogs.jsx',
    'app/dashboard/compare-company-first.jsx',
    'app/dashboard/compare-data.js',
  ]) {
    assert.doesNotMatch(source(file), /Group EUR unavailable/i, file);
  }
});

test('Compare EUR scope band and dialogs say what the server does, with no unavailable fallback', () => {
  const render = renderCompareParts();
  const companies = [
    { code: 'S001', name: 'Synthetic One', currency: 'DKK' },
    { code: 'S002', name: 'Synthetic Two', currency: 'SEK' },
  ];
  const groups = [{ currency: 'DKK' }, { currency: 'SEK' }];
  const eurBand = render('SelectionScopeBand', {
    companies, groups, selectedCurrency: 'DKK', view: { companies: 'S001,S002', from: '', to: '' },
    companyList: { loading: false, rows: companies, error: null },
    eur: true, onGroupEurChange: () => {},
  });
  assert.match(eurBand, /Group currency EUR/);
  assert.match(eurBand, /one scale/);
  assert.doesNotMatch(eurBand, /amounts kept separate|Group EUR unavailable/i);
  assert.match(eurBand, /aria-label="Currency"/);
  assert.match(eurBand, /aria-pressed="true"[^>]*>Group EUR</);
  const plainBand = render('ScopeBand', { companies, groups, selectedCurrency: 'DKK', view: { companies: 'S001,S002' } });
  assert.doesNotMatch(plainBand, /Group EUR unavailable/i);
  assert.match(plainBand, /never converted or combined across currencies/);
  const help = render('CurrencyHelpDialog', { onClose: () => {}, eur: true });
  assert.doesNotMatch(help, /Group EUR unavailable|Unavailable — no approved/i);
  assert.match(help, /converted and totalled by the server/);
  const settings = render('DisplaySettingsDialog', { exact: true, onClose: () => {} });
  assert.doesNotMatch(settings, /Group EUR is unavailable/i);
});

test('Compare EUR financials render server totals and states with no currency chips or company-currency fallback', () => {
  const render = renderCompareParts();
  const states = {
    invoiced: { loading: false, error: null, data: {
      version: 1, readiness: 'ready', covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [],
      totals: [
        { company_code: 'S001', basis: 'EUR', currency: 'EUR', origin: 'PO', total: '10.00', lines: 1, state: 'ready', lines_without_rate: 0 },
        { company_code: 'S002', basis: 'EUR', currency: 'EUR', origin: 'PO', total: null, lines: 1, state: 'none', lines_without_rate: 1 },
      ],
      eur: {
        rate_type: 'EURX', state: 'incomplete', total: '10.00', lines: 2, lines_without_rate: 1,
        posting_date_lines: 0, used_types: [], not_converted: [
          { company_code: '', currency: 'AED', amount: '5.00', lines: 1, reason: 'no_rate' },
        ],
        companies: [
          { company_code: 'S001', state: 'ready', total: '10.00', lines: 1, lines_without_rate: 0 },
          { company_code: 'S002', state: 'none', total: null, lines: 1, lines_without_rate: 1 },
        ],
      },
    } },
    paid: { loading: true, error: null, data: null },
    committed: { loading: true, error: null, data: null },
    open: { loading: true, error: null, data: null },
  };
  const html = render('CompareEurFinancials', {
    companies: [
      { code: 'S001', name: 'Synthetic One', currency: 'DKK', nameWithheld: false },
      { code: 'S002', name: 'Synthetic Two', currency: 'SEK', nameWithheld: false },
    ],
    states,
    poState: { loading: false, error: null, data: { version: 1, rows: [] } },
    view: { companies: 'S001,S002' },
    exact: true,
    onRefresh: () => {},
    onExactChange: () => {},
    onOpenCurrencyHelp: () => {},
  });
  assert.match(html, /Simple sum of the companies\. Trade between group companies is not removed\./);
  assert.match(html, /EUR, rate type EURX, translation date/);
  assert.match(html, /Incomplete/);
  assert.match(html, /EUR 10\.00 converted\. Not converted: AED 5\.00 \(1 line\), no EURX rate for this date/);
  assert.match(html, /S001/);
  assert.match(html, /S002/);
  assert.doesNotMatch(html, /jo-moneytabs/);
  assert.doesNotMatch(html, /amounts kept separate|segments? per currency/i);
  assert.doesNotMatch(html, /Group EUR unavailable/i);
});
