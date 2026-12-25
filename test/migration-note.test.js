// The note about entries moved from the old system, on the Invoiced screens. All figures are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const built = buildSync({
  stdin: {
    contents: `import { renderToStaticMarkup } from 'react-dom/server';
      import { MigrationNote } from './app/dashboard/migration-note.jsx';
      export const render = (props) => renderToStaticMarkup(<MigrationNote {...props} />);`,
    resolveDir: root,
    loader: 'jsx',
  },
  bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', write: false, logLevel: 'silent',
});
const module_ = { exports: {} };
new Function('module', 'exports', 'require', built.outputFiles[0].text)(module_, module_.exports, createRequire(import.meta.url));
const text = (props) => module_.exports.render(props).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const entry = (company_code, basis, total, extra = {}) => ({ company_code, basis, currency: 'DKK', lines: 2, total, ...extra });

test('no field, or no row for the basis and companies shown, means no note', () => {
  assert.equal(module_.exports.render({ entries: undefined }), '');
  assert.equal(module_.exports.render({ entries: [] }), '');
  assert.equal(module_.exports.render({ entries: [entry('T001', 'DOCUMENT', '5.00')] }), '');
  assert.equal(module_.exports.render({ entries: [entry('T001', 'LOCAL', '5.00')], companies: ['T002'] }), '');
});

test('the note gives the company, the amount and the lines', () => {
  const note = text({ entries: [entry('T001', 'LOCAL', '1234.50'), entry('T002', 'LOCAL', '-7.00', { lines: 1 })] });
  assert.match(note, /^Includes entries moved over from the old system: T001 DKK.1,234\.50 \(2 lines\) · T002 DKK.\(7\.00\) \(1 line\)\.$/);
});

test('in EUR a missing rate is said, and never shown as zero', () => {
  const entries = [
    { company_code: 'T001', basis: 'EUR', currency: 'EUR', lines: 3, lines_without_rate: 3 },
    { company_code: 'T002', basis: 'EUR', currency: 'EUR', lines: 4, lines_without_rate: 1, total: '10.00' },
  ];
  const note = text({ entries, basis: 'EUR' });
  assert.match(note, /T001 no EUR rate \(3 lines\)/);
  assert.match(note, /T002 EUR.10\.00 \(4 lines, 1 without a rate\)/);
  assert.doesNotMatch(note, /0\.00 \(3/);
});

test('many companies are folded into one line', () => {
  const entries = ['T001', 'T002', 'T003', 'T004'].map((code) => entry(code, 'LOCAL', '1.00'));
  const html = module_.exports.render({ entries });
  assert.match(html, /^<details/);
  assert.match(html, /<summary>Includes entries moved over from the old system, in 4 companies<\/summary>/);
});
