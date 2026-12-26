// Paid and Received in group currency EUR when nothing is published for the selection. Made-up answers only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const built = buildSync({
  stdin: {
    contents: `
      import { createElement } from 'react';
      import { renderToStaticMarkup } from 'react-dom/server';
      import PaidEur from './app/dashboard/pages/paid/eur.jsx';
      import ReceivedEur from './app/dashboard/pages/received/eur.jsx';
      export const paid = (props) => renderToStaticMarkup(createElement(PaidEur, props));
      export const received = (props) => renderToStaticMarkup(createElement(ReceivedEur, props));
    `,
    resolveDir: root,
    loader: 'jsx',
  },
  bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', loader: { '.js': 'jsx' },
});
const module_ = { exports: {} };
new Function('module', 'exports', 'require', built.outputFiles[0].text)(module_, module_.exports, createRequire(import.meta.url));
const { paid, received } = module_.exports;

const noop = () => {};
const NOTHING_PUBLISHED = 'Nothing is published for this selection, so there is no EUR view.';
const SOURCE_NOT_PUBLISHED = Object.freeze({ status: 424, code: 'SourceNotPublished', message: 'Synthetic: nothing published' });
const common = {
  view: { companies: 'all' }, reload: 0, onReload: noop, rateChanged: false, onRateChanged: noop,
  slice: null, preferences: undefined, onGroupEurChange: noop, onRows: noop, onExports: noop,
};
const screens = [
  {
    name: 'Paid',
    render: (error) => paid({
      ...common, period: null,
      summary: { loading: false, data: null, error },
      frame: { ariaLabel: 'Paid report', reportTitle: 'Paid' },
    }),
    figureHeading: 'Paid, group currency EUR',
    errorText: 'Paid in EUR could not be loaded',
  },
  {
    name: 'Received',
    render: (error) => received({
      ...common,
      totals: { loading: false, data: null, error },
      frame: { ariaLabel: 'Received report', reportTitle: 'Received' },
    }),
    figureHeading: 'Received, group currency EUR',
    errorText: 'Received in EUR could not be loaded',
  },
];

for (const screen of screens) {
  test(`${screen.name} in EUR says when nothing is published, shows no figure and keeps the way back`, () => {
    const html = screen.render(SOURCE_NOT_PUBLISHED);
    assert.ok(html.includes(NOTHING_PUBLISHED));
    assert.match(html, /No figure is shown in Group EUR/);
    assert.match(html, /<button[^>]*>Show company currency<\/button>/);
    assert.ok(html.includes('class="report-state-panel" data-state="unsupported"'));
    assert.ok(!html.includes('class="report-state-panel" data-state="error"'));
    assert.ok(!html.includes(screen.figureHeading));
    assert.ok(!html.includes('class="eur-amount"'));
    assert.doesNotMatch(html, /could not be loaded/i);
    assert.doesNotMatch(html, /EUR could not be checked/);
    assert.doesNotMatch(html, /0\.00/);
  });

  test(`${screen.name} in EUR keeps EUR refusals and service failures distinct from nothing published`, () => {
    for (const [code, expected] of [
      ['EurNotAvailable', 'EUR is available after the next load'],
      ['EurHeldBack', 'EUR is held back: a check failed'],
    ]) {
      const html = screen.render({ status: 424, code, message: 'Synthetic refusal' });
      assert.ok(html.includes(expected));
      assert.ok(!html.includes(NOTHING_PUBLISHED));
      assert.ok(!html.includes(screen.errorText));
    }
    const failed = screen.render({ status: 500, code: 'SERVICE_ERROR', message: 'Synthetic failure' });
    assert.ok(failed.includes(screen.errorText));
    assert.ok(!failed.includes(NOTHING_PUBLISHED));
  });
}
