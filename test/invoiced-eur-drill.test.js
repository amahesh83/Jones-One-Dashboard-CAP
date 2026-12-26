// The Invoiced page holds a Home Group EUR month drill to the rate type and version the month came from.
// Synthetic answers only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { NUMBER_FORMAT_DEFAULTS } from '../app/dashboard/number-format.js';
import { eurSliceExpectation } from '../app/dashboard/pages/invoiced/view.js';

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
      not_converted: [], months: [],
    },
  },
  error: null,
  loading: false,
};
const props = (drill) => ({
  view: { companies: 'all', from: '2025-01-01', to: '2025-12-31', currency: 'company' },
  summary, reload: 0, onReload: () => {}, stale: false, onVersionChanged: () => {},
  rateChanged: false, onRateChanged: () => {},
  bounds: { from: '2025-02-01', to: '2025-02-28', noOverlap: false }, outsideMessage: null,
  slice: { month: '2025-02', company_code: 'S001' },
  preferences: NUMBER_FORMAT_DEFAULTS,
  onGroupEurChange: () => {}, onMonth: () => {}, onRows: () => {}, onExports: () => {},
  frame: { tab: 'overview' }, drill,
});

test('the slice expectation reads only the drill rate type and version', () => {
  assert.deepEqual(eurSliceExpectation('month=2025-02;company=S001;rateType=EURX;version=3'),
    { rateType: 'EURX', version: 3 });
  assert.equal(eurSliceExpectation('month=2025-02;company=S001;rateType=X;version=abc'), null);
  assert.equal(eurSliceExpectation('month=2025-02;company=S001;currency=EUR'), null);
});

test('Invoiced EUR accepts the same version and rate type and withholds another one', () => {
  const render = loadInvoicedEur();
  const accepted = render(props({ rateType: 'EURX', version: 3 }));
  assert.match(accepted, /4,321\.00/);
  assert.doesNotMatch(accepted, /Version changed/);

  for (const drill of [{ rateType: 'EURX', version: 2 }, { rateType: 'M', version: 3 }]) {
    const withheld = render(props(drill));
    assert.match(withheld, /Version changed/);
    assert.match(withheld, /Previous figures and exports are withheld/);
    assert.match(withheld, /Refresh report/);
    assert.doesNotMatch(withheld, /4,321\.00/);
    assert.doesNotMatch(withheld, /Invoiced in EUR by company/);
  }
  // Without a Home drill the page keeps its existing behaviour.
  assert.doesNotMatch(render(props(null)), /Version changed/);
});
