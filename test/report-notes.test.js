// Standard report notes: every registered page id has a definition and calculation disclosure,
// sourced from the measure sheets, service contracts and page code, with no placeholder text.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { entries } from '../app/dashboard/registry.js';
import {
  CALCULATION_LABELS,
  NOT_AVAILABLE,
  REPORT_NOTES,
  calculationLines,
  missingNotes,
  notesFor,
} from '../app/dashboard/report-notes.js';

const registryIds = entries.map((entry) => entry.id);
const CALCULATION_KEYS = Object.keys(CALCULATION_LABELS);

function stringsOf(entry) {
  return [entry.definition, ...CALCULATION_KEYS.map((key) => entry.calculation[key])];
}

test('report-notes.js is pure data and helpers: no imports, service calls or DOM access', () => {
  const source = readFileSync(new URL('../app/dashboard/report-notes.js', import.meta.url), 'utf8');
  assert.ok(!/^\s*import\s/m.test(source), 'no import statements');
  assert.ok(!/\brequire\s*\(/.test(source), 'no require calls');
  assert.ok(!/\bfetch\s*\(/.test(source), 'no fetch calls');
  assert.ok(!/\bdocument\./.test(source), 'no document access');
  assert.ok(!/\bwindow\./.test(source), 'no window access');
  assert.ok(!/odata\/v4/.test(source), 'no service route strings');
});

test('every registry id has complete notes, and no extra ids exist', () => {
  assert.deepEqual(missingNotes(registryIds), [], 'every registered id has notes');
  assert.deepEqual(Object.keys(REPORT_NOTES).sort(), [...registryIds].sort(),
    'notes ids are exactly the registry ids');
  for (const id of registryIds) {
    const notes = notesFor(id);
    assert.ok(notes, `${id}: notesFor returns an entry`);
    assert.equal(typeof notes.definition, 'string', `${id}: definition is text`);
    assert.ok(notes.definition.trim().length > 0, `${id}: definition is not empty`);
    assert.equal(typeof notes.calculation, 'object', `${id}: calculation is an object`);
    assert.notEqual(notes.calculation, null, `${id}: calculation is not null`);
    assert.deepEqual(Object.keys(notes.calculation).sort(), [...CALCULATION_KEYS].sort(),
      `${id}: calculation has valuation, exclusions, dateRule and asOf`);
  }
});

test('definitions match the Reports library definitions word for word', () => {
  const source = readFileSync(new URL('../app/dashboard/library.jsx', import.meta.url), 'utf8');
  const block = /export const REPORT_DEFINITIONS = \{([\s\S]*?)\n\};/.exec(source);
  assert.ok(block, 'library.jsx exports REPORT_DEFINITIONS');
  const libraryDefinitions = {};
  for (const rawLine of block[1].split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^(?:'([^']+)'|([A-Za-z0-9_-]+)):\s*'((?:[^'\\]|\\.)*)',?$/.exec(line);
    assert.ok(match, `parseable library definition line: ${line}`);
    const id = match[1] ?? match[2];
    libraryDefinitions[id] = match[3].replace(/\\'/g, "'");
  }
  assert.ok(Object.keys(libraryDefinitions).length > 0, 'library definitions were parsed');
  for (const [id, definition] of Object.entries(libraryDefinitions)) {
    assert.equal(notesFor(id)?.definition, definition,
      `${id}: notes definition is the same plain-English text as library.jsx`);
  }
});

test('no note value is empty or a placeholder', () => {
  const placeholder = /^(?:tbd|todo|n\/a|na|none|null|undefined|xxx|lorem ipsum|placeholder|coming soon|\.{2,}|…|—|-)$/i;
  const forbidden = /\b(?:tbd|todo|placeholder|lorem ipsum)\b/i;
  for (const id of registryIds) {
    const entry = notesFor(id);
    for (const value of stringsOf(entry)) {
      assert.equal(typeof value, 'string', `${id}: every note value is a string`);
      assert.equal(value, value.trim(), `${id}: note value has no surrounding whitespace`);
      assert.ok(value.length > 0, `${id}: note value is not empty`);
      assert.ok(!placeholder.test(value), `${id}: note value is not a placeholder: ${value}`);
      assert.ok(!forbidden.test(value), `${id}: note value has no placeholder word: ${value}`);
    }
  }
  assert.equal(NOT_AVAILABLE, 'Not available in the repository',
    'the explicit unknown-note phrase is kept verbatim');
});

test('Received says it uses the current PO price, not the SAP-posted receipt value', () => {
  const received = notesFor('received');
  const text = stringsOf(received).join(' ');
  assert.match(text, /current PO price/i, 'mentions the current PO price');
  assert.match(text, /not the SAP-posted receipt value/i,
    'says it is not the SAP-posted receipt value');
});

test('no entry claims Group EUR', () => {
  for (const id of registryIds) {
    for (const value of stringsOf(notesFor(id))) {
      assert.ok(!/group\s*[-·]?\s*eur/i.test(value), `${id}: does not claim Group EUR: ${value}`);
      assert.ok(!/\bEUR\b/.test(value), `${id}: does not mention EUR: ${value}`);
    }
  }
});

test('notesFor returns the entry for a known id and null for anything unknown', () => {
  for (const id of registryIds) {
    assert.equal(notesFor(id), REPORT_NOTES[id], `${id}: returns its entry`);
  }
  for (const unknown of ['no-such-report', '', null, undefined, 42, {}, '#/report/invoiced']) {
    assert.equal(notesFor(unknown), null, `${String(unknown)}: unknown id returns null`);
  }
});

test('missingNotes reports the ids without notes, in first-seen order without duplicates', () => {
  assert.deepEqual(missingNotes(registryIds), [], 'no registry id is missing');
  assert.deepEqual(
    missingNotes(['invoiced', 'no-such-report', 'paid', 'another-missing', 'no-such-report']),
    ['no-such-report', 'another-missing'],
    'unknown ids are reported once in input order',
  );
  assert.deepEqual(missingNotes([]), [], 'empty list has no missing ids');
  assert.deepEqual(missingNotes(null), [], 'non-list returns []');
});

test('calculationLines returns the four labelled lines in order and [] for unknown ids', () => {
  const lines = calculationLines('invoiced');
  assert.deepEqual(lines.map((line) => line.label), ['Valuation', 'Exclusions', 'Date rule', 'As of']);
  for (const [index, key] of CALCULATION_KEYS.entries()) {
    assert.equal(lines[index].text, notesFor('invoiced').calculation[key]);
  }
  assert.deepEqual(calculationLines('no-such-report'), []);
  assert.deepEqual(calculationLines(null), []);
});
