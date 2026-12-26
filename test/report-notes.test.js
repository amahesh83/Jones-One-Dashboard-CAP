// Standard report notes: every registered page id has a definition and calculation disclosure,
// sourced from the measure sheets, service contracts and page code, with no placeholder text.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { entries } from '../app/dashboard/registry.js';
import {
  CALCULATION_LABELS,
  CURRENCY_BASIS_OPTIONS,
  DATE_SEMANTICS_LABELS,
  GROUP_EUR_NOTE,
  NOT_AVAILABLE,
  REPORT_NOTES,
  SERVICE_STATE_INFO,
  barWidthPercent,
  basisControl,
  calculationLines,
  coverageStateLabel,
  dateSemanticsFor,
  missingNotes,
  notesFor,
  serviceStateFor,
  shareWidthPercent,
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

test('Intercompany says migration entries stay in Invoiced and a changed list shows after the next load', () => {
  const text = stringsOf(notesFor('intercompany')).join(' ');
  assert.match(text, /Migration entries are open items carried over from another system, not trade of the year/i);
  assert.match(text, /they stay in Invoiced/i);
  assert.match(text, /changed list of migration document types shows after the next load/i);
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

test('dateSemanticsFor applies only paired, valid inclusive bounds', () => {
  assert.equal(DATE_SEMANTICS_LABELS['posting-date'], 'Posting date');
  assert.equal(DATE_SEMANTICS_LABELS['po-document-date'], 'PO document date');
  assert.equal(DATE_SEMANTICS_LABELS['event-month'], 'Event month');

  const posting = dateSemanticsFor('posting-date', { from: '2026-01-01', to: '2026-01-31' });
  assert.equal(posting.id, 'posting-date');
  assert.equal(posting.applied, true);
  assert.equal(posting.text, 'Posting date · 2026-01-01 to 2026-01-31 inclusive');
  assert.match(posting.note, /inclusive/i);

  const poDoc = dateSemanticsFor('po-document-date', { from: '2026-02-01', to: '2026-02-28' });
  assert.equal(poDoc.applied, true);
  assert.equal(poDoc.text, 'PO document date · 2026-02-01 to 2026-02-28 inclusive');
  const eventMonth = dateSemanticsFor('event-month', { from: '2026-01-01', to: '2026-03-31' });
  assert.equal(eventMonth.applied, true);
  assert.match(eventMonth.text, /^Event month · 2026-01-01 to 2026-03-31 inclusive$/);

  // Unpaired, reversed and malformed ranges are never applied.
  for (const options of [
    { from: '2026-01-01' },
    { to: '2026-01-31' },
    { from: '2026-02-01', to: '2026-01-01' },
    { from: '2026-02-30', to: '2026-03-01' },
    { from: '2026-1-1', to: '2026-01-31' },
  ]) {
    const result = dateSemanticsFor('posting-date', options);
    assert.equal(result.applied, false, JSON.stringify(options));
    assert.match(result.text, /Not applied/);
  }

  // No range selected: "All dates" and no date filter sent.
  const allDates = dateSemanticsFor('posting-date', {});
  assert.equal(allDates.applied, false);
  assert.equal(allDates.text, 'Posting date · All dates');

  // As-of and date-free reports never claim the dashboard dates applied.
  const asOf = dateSemanticsFor('as-of', { asOf: '2026-03-31', from: '2026-01-01', to: '2026-01-31' });
  assert.equal(asOf.applied, false);
  assert.equal(asOf.text, 'As-of snapshot · 2026-03-31');
  assert.match(asOf.note, /not applied/i);
  const none = dateSemanticsFor('none', { from: '2026-01-01', to: '2026-01-31' });
  assert.equal(none.applied, false);
  assert.equal(none.text, 'No dashboard date filter');
  assert.match(none.note, /not applied/i);
  const fiscal = dateSemanticsFor('none', { fiscalYear: '2026' });
  assert.equal(fiscal.text, 'No dashboard date filter · fiscal year 2026');
  assert.equal(dateSemanticsFor('none', { fiscalYear: 2026 }).text, 'No dashboard date filter · fiscal year 2026');

  // Unknown basis is reported as undeclared, not guessed.
  for (const input of [undefined, null, '', 'fiscal-period', 42]) {
    const unknown = dateSemanticsFor(input, { from: '2026-01-01', to: '2026-01-31' });
    assert.equal(unknown.id, null);
    assert.equal(unknown.applied, false);
    assert.match(unknown.text, /No date basis is declared/);
  }
});

test('basisControl offers Company and Document only, never Group EUR', () => {
  assert.deepEqual(CURRENCY_BASIS_OPTIONS.map((option) => option.value), ['company', 'document']);
  assert.deepEqual(CURRENCY_BASIS_OPTIONS.map((option) => option.label), ['Company', 'Document']);

  const both = basisControl({ currencyModes: ['DOCUMENT', 'LOCAL'], value: 'document' });
  assert.equal(both.kind, 'segmented');
  assert.equal(both.value, 'document');
  assert.deepEqual(both.options.map((option) => option.label), ['Company', 'Document']);
  assert.ok(!both.options.some((option) => /eur|group/i.test(`${option.value} ${option.label}`)));
  assert.match(both.note, /Group EUR is unavailable/);
  assert.equal(basisControl({ currencyModes: ['DOCUMENT', 'LOCAL'], value: 'DOCUMENT' }).value, 'document');
  assert.equal(basisControl({ currencyModes: ['DOCUMENT', 'LOCAL'], value: 'LOCAL' }).value, 'company');
  assert.equal(basisControl({ currencyModes: ['DOCUMENT', 'LOCAL'], value: 'LOCAL' }).options.length, 2);
  assert.equal(basisControl({ currencyModes: ['DOCUMENT', 'LOCAL'] }).value, 'company');

  const docOnly = basisControl({ currencyModes: ['DOCUMENT'] });
  assert.equal(docOnly.kind, 'tag');
  assert.equal(docOnly.label, 'Document currency');
  const localOnly = basisControl({ currencyModes: ['LOCAL'] });
  assert.equal(localOnly.kind, 'tag');
  assert.equal(localOnly.label, 'Company currency');
  const none = basisControl({ currencyModes: [] });
  assert.equal(none.kind, 'none');
  assert.equal(none.value, null);
  assert.match(none.label, /Currency does not apply/);
  assert.equal(basisControl({ currencyModes: ['GROUP_EUR'] }).kind, 'none');
  const stated = basisControl({ stated: { label: 'Two currencies', note: 'Which is which.' } });
  assert.deepEqual([stated.kind, stated.label, stated.note, stated.options], ['tag', 'Two currencies', 'Which is which.', []]);
  assert.match(GROUP_EUR_NOTE, /never converted or combined/);
});

test('serviceStateFor words every state distinctly and never guesses', () => {
  const states = Object.keys(SERVICE_STATE_INFO);
  const texts = states.map((state) => serviceStateFor(state).text);
  assert.equal(new Set(texts).size, states.length, 'every state has distinct wording');

  const zero = serviceStateFor('zero');
  const unpublished = serviceStateFor('unpublished');
  const noActivity = serviceStateFor('no-activity');
  assert.notEqual(zero.text, unpublished.text);
  assert.notEqual(zero.text, noActivity.text);
  assert.equal(unpublished.text, 'Not published for this selection. Missing publication is not an empty result and does not mean zero.');
  assert.equal(serviceStateFor('valid-zero').id, 'zero');
  assert.equal(serviceStateFor('not-published').id, 'unpublished');
  assert.equal(serviceStateFor('incomplete').id, 'partial');

  const held = serviceStateFor('held', { lastGoodVersion: 7, lastGoodAt: '2026-12-20T06:00:00Z' });
  assert.equal(held.text, 'Latest refresh held — showing version 7 (2026-12-20T06:00:00Z).');
  assert.equal(serviceStateFor('held').text, 'Latest refresh held — showing the last good version.');
  assert.equal(serviceStateFor('partial', { reporting: 2, total: 3 }).text, 'Incomplete coverage: reporting 2 of 3.');
  assert.equal(serviceStateFor('ready', { version: 12 }).text, 'Published data · version 12.');

  const changed = serviceStateFor('version-changed');
  assert.equal(changed.role, 'alert');
  assert.equal(changed.retryable, true);
  assert.equal(serviceStateFor('error').retryable, true);
  assert.equal(serviceStateFor('error', { message: 'Custom wording.' }).text, 'Custom wording.');

  for (const unknown of [undefined, null, '', 'ready-ish', 'something']) {
    const result = serviceStateFor(unknown);
    assert.equal(result.id, 'unknown');
    assert.equal(result.text, 'No published status is reported for this selection.');
  }
});

test('coverageStateLabel and chart geometry helpers stay bounded', () => {
  assert.equal(coverageStateLabel('ready'), 'Published');
  assert.equal(coverageStateLabel('zero'), 'Published zero');
  assert.equal(coverageStateLabel('wrong-period'), 'Outside selected period');
  assert.equal(coverageStateLabel('unpublished'), 'Unpublished');
  assert.equal(coverageStateLabel('something'), 'Unknown status');
  assert.equal(coverageStateLabel(null), 'Unknown status');

  assert.equal(barWidthPercent(5, 10), 50);
  assert.equal(barWidthPercent(20, 10), 100);
  assert.equal(barWidthPercent(0, 10), 0);
  assert.equal(barWidthPercent(-3, 10), 0);
  assert.equal(barWidthPercent(3, 0), 0);
  assert.equal(barWidthPercent('x', 10), 0);
  assert.equal(barWidthPercent(NaN, 10), 0);
  assert.equal(shareWidthPercent(0.25), 25);
  assert.equal(shareWidthPercent(2), 100);
  assert.equal(shareWidthPercent(-1), 0);
  assert.equal(shareWidthPercent('x'), 0);
});

test('the shared report shell exports its published interface', () => {
  const frame = readFileSync(new URL('../app/dashboard/report-frame.jsx', import.meta.url), 'utf8');
  assert.match(frame, /export const REPORT_TABS/);
  assert.match(frame, /export function ReportFrame\(/);
  assert.match(frame, /export function ReportSegmented\(/);
  assert.match(frame, /export function ReportChart\(/);
  for (const prop of [
    'backLabel', 'onTogglePin', 'definitionDetails', 'dateSemantics', 'serviceState',
    'companySelector', 'onBasisChange', 'question', 'explanation', 'coverage',
    'sliceChips', 'search', 'chart', 'figure', 'resultCount', 'exportAction',
    'explore', 'onOpenFullPage', 'fullPageDetail',
  ]) {
    assert.match(frame, new RegExp(`\\b${prop}\\b`), `ReportFrame accepts ${prop}`);
  }
  assert.match(frame, /onSliceChange\(null\)/);
  assert.match(frame, /How is this calculated\?/);

  // Back links navigate by href only; onBack is for the button path, so a
  // link never fires the callback as well as navigating.
  assert.match(frame, /<a className="btn ghost sm report-frame-back" href=\{backHref\}>/);
  assert.ok(!/href=\{backHref\}[^>]*onClick/.test(frame), 'header back link does not call onBack');
  assert.match(frame, /<a className="btn ghost sm report-frame-back" href=\{detail\.backHref\}>/);
  assert.ok(!/href=\{detail\.backHref\}[^>]*onClick/.test(frame), 'detail back link does not call onBack');

  // Full-page detail keeps the report mounted (hidden) and restores the
  // remembered trigger and scroll position through the shared helpers.
  assert.match(frame, /hidden=\{detailOpen \|\| undefined\}/);
  assert.match(frame, /captureDetailReturn\(/);
  assert.match(frame, /planDetailRestore\(/);
  assert.match(frame, /window\.scrollTo\(0, restore\.scrollY\)/);
  assert.match(frame, /restore\.focus\?\.focus\?\.\(\)/);

  const status = readFileSync(new URL('../app/dashboard/report-status.jsx', import.meta.url), 'utf8');
  assert.match(status, /export function UnpublishedStatus\(/);
  assert.match(status, /export function ReportState\(/);
  assert.match(status, /export function CoverageList\(/);
  assert.match(status, /Not published for this selection\. Missing publication is not an empty result and does not mean zero\./);
});
