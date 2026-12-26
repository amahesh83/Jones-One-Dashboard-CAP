// Open Commitment in group currency EUR: a newer version withholds the server's figures, companies, tables and
// export actions until Refresh report reads the summary again. Made-up figures only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { NUMBER_FORMAT_DEFAULTS } from '../app/dashboard/number-format.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const built = buildSync({
  stdin: {
    contents: `
      import { createElement } from 'react';
      import { renderToStaticMarkup } from 'react-dom/server';
      import OpenCommitmentEur from './app/dashboard/pages/open-commitment/eur.jsx';
      export const render = (props) => renderToStaticMarkup(createElement(OpenCommitmentEur, props));
    `,
    resolveDir: root,
    loader: 'jsx',
  },
  bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic',
});
const module_ = { exports: {} };
new Function('module', 'exports', 'require', built.outputFiles[0].text)(module_, module_.exports, createRequire(import.meta.url));
const { render } = module_.exports;

const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });
const summary = {
  readiness: 'ready', version: 5, ledger_year: '2025', key_date: '2025-12-31', not_published: [], totals: [], currency_totals: [],
  eur: {
    rate_type: 'EURX', date_rule: 'rate at key date', ...cell('incomplete', '1234.50', 4, 1), used_types: [], from_eur: [],
    companies: [
      { company_code: 'S001', ...cell('ready', '1234.50', 3) },
      { company_code: 'S002', ...cell('none', null, 1, 1) },
    ],
    not_converted: [],
  },
};
const frame = {
  ariaLabel: 'Open Commitment report', reportTitle: 'Open Commitment', eyebrow: 'Procurement / report',
  question: 'What value is still outstanding?', tab: 'overview', onTabChange: () => {},
};
const page = (overrides = {}) => render({
  companies: 'all',
  covers: (data) => `Receipts and invoices to end of ${data.ledger_year}.`,
  summary: { data: summary, error: null, loading: false },
  stale: false,
  onReload: () => {},
  onVersionChanged: () => {},
  rateChanged: false,
  onRateChanged: () => {},
  slice: null,
  preferences: NUMBER_FORMAT_DEFAULTS,
  onGroupEurChange: () => {},
  onRows: () => {},
  onExports: () => {},
  onPick: () => {},
  focusItems: false,
  onAgeGroup: () => {},
  onBack: () => {},
  frame,
  ...overrides,
});

test('the EUR view normally shows the headline, companies and groups table', () => {
  const html = page();
  assert.match(html, /Open commitment, group currency EUR/);
  assert.match(html, /EUR 1,234\.50/);
  assert.match(html, /Open commitment in EUR by company/);
  assert.match(html, /Open Commitment groups in EUR table/);
  assert.match(html, /S001/);
});

test('a version changed under EUR withholds the figures, companies, tables and export actions and offers Refresh report', () => {
  const html = page({ stale: true });
  assert.match(html, /role="alert"/);
  assert.match(html, /Version changed/);
  assert.match(html, /Previous figures are withheld/);
  assert.match(html, /<button[^>]*>Refresh report<\/button>/);
  assert.doesNotMatch(html, /1,234\.50/);
  assert.doesNotMatch(html, /S001/);
  assert.doesNotMatch(html, /Open commitment in EUR by company/);
  assert.doesNotMatch(html, /Open Commitment groups in EUR table/);
  assert.doesNotMatch(html, /Export CSV/);
  assert.doesNotMatch(html, />Export</);
});
