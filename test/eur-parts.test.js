// The shared screen parts of the group currency EUR view. All figures are made up.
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
      import { EurAmount, EurLabelLine, EurSwitch } from './app/dashboard/eur-parts.jsx';
      export const render = (name, props) => renderToStaticMarkup(createElement({ EurAmount, EurLabelLine, EurSwitch }[name], props));
    `,
    resolveDir: root,
    loader: 'jsx',
  },
  bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic',
});
const module_ = { exports: {} };
new Function('module', 'exports', 'require', built.outputFiles[0].text)(module_, module_.exports, createRequire(import.meta.url));
const { render } = module_.exports;
const button = (html, text) => html.match(new RegExp(`<button[^>]*>${text}</button>`))[0];

test('Group EUR cannot be chosen until the server has it, and says why', () => {
  const off = render('EurSwitch', { value: 'company' });
  assert.match(button(off, 'Group EUR'), /disabled=""/);
  assert.match(button(off, 'Company currency'), /aria-pressed="true"/);
  assert.match(off, /EUR is available after the next load/);
  assert.doesNotMatch(off, /Document currency/);
  const on = render('EurSwitch', { value: 'eur', available: true, allowDocument: true });
  assert.doesNotMatch(button(on, 'Group EUR'), /disabled/);
  assert.match(button(on, 'Group EUR'), /aria-pressed="true"/);
  assert.match(on, /Document currency/);
  assert.doesNotMatch(on, /after the next load/);
});

test('the label line shows rate type and date rule, or nothing', () => {
  assert.match(render('EurLabelLine', { reportId: 'committed', rateType: 'EURX' }), />EUR, rate type EURX, order date</);
  assert.equal(render('EurLabelLine', { reportId: 'committed' }), '');
});

test('an incomplete amount says so, and a missing or unknown one is never a figure', () => {
  assert.match(render('EurAmount', { amount: 'EUR 12.00' }), />EUR 12\.00</);
  const incomplete = render('EurAmount', { state: 'incomplete', amount: 'EUR 12.00', onWhy: () => {} });
  assert.match(incomplete, />EUR 12\.00</);
  assert.match(incomplete, /<button type="button">Incomplete<\/button>/);
  assert.match(render('EurAmount', { state: 'no-rate', amount: 'EUR 0.00' }), />No EUR rate</);
  assert.doesNotMatch(render('EurAmount', { state: 'no-rate', amount: 'EUR 0.00' }), /0\.00/);
  assert.match(render('EurAmount', { state: 'not-available', amount: 'EUR 12.00' }), /^<span class="eur-state">EUR is available/);
  assert.match(render('EurAmount', { state: 'held-back', amount: 'EUR 12.00' }), /held back: a check failed/);
  for (const props of [{ state: 'ready' }, { state: 'loading', amount: 'EUR 12.00' }]) {
    assert.match(render('EurAmount', props), /<span>—<\/span>/);
    assert.doesNotMatch(render('EurAmount', props), /12\.00/);
  }
});
