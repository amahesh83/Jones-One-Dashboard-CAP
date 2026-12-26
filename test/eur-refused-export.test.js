// Refused EUR export (409 VersionChanged) on Invoiced and Committed withholds the EUR figures until refresh.
// Synthetic answers only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { eurDataForVersion, isEurVersionChanged } from '../app/dashboard/eur-refused-export.js';
import { NUMBER_FORMAT_DEFAULTS } from '../app/dashboard/number-format.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadInvoicedEur() {
  const built = buildSync({
    stdin: {
      contents: `
        import { createElement } from 'react';
        import { renderToStaticMarkup } from 'react-dom/server';
        import InvoicedEur from './app/dashboard/pages/invoiced/eur.jsx';
        export const render = (props) => renderToStaticMarkup(createElement(InvoicedEur, props));
      `,
      resolveDir: root,
      loader: 'jsx',
    },
    bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', logLevel: 'silent',
  });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(
    module_, module_.exports, createRequire(import.meta.url),
  );
  return module_.exports.render;
}

const cell = (state, total, lines) => ({ state, total, lines, lines_without_rate: 0 });
const summary = {
  data: {
    version: 3, readiness: 'ready', covered_from: '2025-01-01', covered_to: '2025-12-31',
    not_published: [], migration_entries: [],
    totals: [{ company_code: 'S001', basis: 'EUR', currency: 'EUR', origin: 'PO', ...cell('ready', '4321.00', 3) }],
    eur: {
      rate_type: 'EURX', date_rule: 'translation date', posting_date_lines: 0, oldest_rate: '2025-01-02',
      used_types: [], from_eur: [], ...cell('ready', '4321.00', 3),
      companies: [{ company_code: 'S001', ...cell('ready', '4321.00', 3) }],
      not_converted: [],
    },
  },
  error: null,
  loading: false,
};
const view = { companies: 'all', from: '2025-01-01', to: '2025-12-31', currency: 'company' };
const props = ({ stale = false, tab = 'overview' } = {}) => ({
  view, summary, reload: 0, onReload: () => {}, stale, onVersionChanged: () => {},
  rateChanged: false, onRateChanged: () => {},
  bounds: { from: null, to: null, noOverlap: false }, outsideMessage: null, slice: null,
  preferences: NUMBER_FORMAT_DEFAULTS,
  onGroupEurChange: () => {}, onMonth: () => {}, onRows: () => {}, onExports: () => {},
  frame: { tab },
});

test('a VersionChanged refusal withholds EUR and varies from RateTypeChanged', () => {
  assert.equal(isEurVersionChanged({ status: 409, code: 'VersionChanged' }), true);
  assert.equal(isEurVersionChanged({ status: 409 }), true);
  assert.equal(isEurVersionChanged({ code: 'VersionChanged' }), true);
  assert.equal(isEurVersionChanged({ status: 409, code: 'RateTypeChanged' }), false);
  assert.equal(isEurVersionChanged({ status: 424, code: 'EurNotAvailable' }), false);
  assert.equal(isEurVersionChanged({ status: 500 }), false);
  assert.equal(isEurVersionChanged(null), false);
  const answer = { eur: { total: '1.00' } };
  assert.equal(eurDataForVersion(true, true, answer), null);
  assert.equal(eurDataForVersion(false, true, answer), answer);
  assert.equal(eurDataForVersion(true, false, answer), answer);
});

test('a withheld Invoiced EUR screen shows no figures, companies or export buttons and offers Refresh report', () => {
  const render = loadInvoicedEur();
  const withheldOverview = render(props({ stale: true }));
  assert.match(withheldOverview, /Version changed/);
  assert.match(withheldOverview, /Previous figures and exports are withheld/);
  assert.match(withheldOverview, /<button[^>]*>Refresh report<\/button>/);
  assert.doesNotMatch(withheldOverview, /4,321\.00/);
  assert.doesNotMatch(withheldOverview, /Invoiced in EUR by company/);

  const withheldExports = render(props({ stale: true, tab: 'exports' }));
  assert.match(withheldExports, /Previous figures and exports are withheld/);
  assert.doesNotMatch(withheldExports, /Export CSV|Export Excel/);

  const liveOverview = render(props());
  assert.match(liveOverview, /4,321\.00/);
  assert.match(liveOverview, /Invoiced in EUR by company/);
  assert.doesNotMatch(liveOverview, /Version changed/);

  const liveExports = render(props({ tab: 'exports' }));
  assert.match(liveExports, /Export CSV/);
  assert.match(liveExports, /Export Excel/);
});

test('both EUR screens route VersionChanged from exports and row reads into the withholding path', () => {
  const read = (relative) => readFileSync(new URL(`../app/dashboard/${relative}`, import.meta.url), 'utf8');
  const invoiced = read('pages/invoiced/eur.jsx');
  assert.match(invoiced, /else if \(isEurVersionChanged\(error\)\) onVersionChanged\(\)/);
  assert.match(invoiced, /else if \(isEurVersionChanged\(failure\)\) onVersionChanged\?\.\(\)/);
  assert.match(invoiced, /isEurVersionChanged\(months\.error\) \|\| isEurVersionChanged\(classes\.error\)/);
  assert.match(invoiced, /retryLabel="Refresh report"/);
  const invoicedPage = read('pages/invoiced/index.jsx');
  assert.match(invoicedPage, /stale=\{eurStale\}/);
  assert.match(invoicedPage, /onVersionChanged=\{\(\) => setEurChangedAt\(eurAsked\)\}/);
  const committed = read('pages/committed/index.jsx');
  assert.match(committed, /const eurData = eurDataForVersion\(groupEur, versionChanged, eurSummary\.data\)/);
  assert.match(committed, /if \(failure\.code === 'RateTypeChanged' \|\| isEurVersionChanged\(failure\)\) handleError\(failure\)/);
  assert.match(committed, /Previous figures, rows and actions are withheld/);
});
