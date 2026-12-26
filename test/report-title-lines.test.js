// One short plain-English sentence under every report title. The sentence is
// the existing shared report definition, so the title line, the Reports
// library and the Definition dialog cannot drift apart. JSX is read as text
// only; the pure notes helper is imported directly.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { entries } from '../app/dashboard/registry.js';
import { REPORT_NOTES, notesFor, titleLineFor } from '../app/dashboard/report-notes.js';

const registryIds = entries.map((entry) => entry.id);
const reportIds = entries.filter((entry) => entry.kind === 'report').map((entry) => entry.id);

function libraryDefinitions() {
  const source = readFileSync(new URL('../app/dashboard/library.jsx', import.meta.url), 'utf8');
  const block = /export const REPORT_DEFINITIONS = \{([\s\S]*?)\n\};/.exec(source);
  assert.ok(block, 'library.jsx exports REPORT_DEFINITIONS');
  const definitions = {};
  for (const rawLine of block[1].split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^(?:'([^']+)'|([A-Za-z0-9_-]+)):\s*'((?:[^'\\]|\\.)*)',?$/.exec(line);
    assert.ok(match, `parseable library definition line: ${line}`);
    const id = match[1] ?? match[2];
    definitions[id] = match[3].replace(/\\'/g, "'");
  }
  return definitions;
}

test('every registered page has one short plain-English title sentence from the shared notes', () => {
  const placeholder = /^(?:tbd|todo|n\/a|na|none|null|undefined|xxx|lorem ipsum|placeholder|coming soon|\.{2,}|…|—|-)$/i;
  for (const id of registryIds) {
    const line = titleLineFor(id);
    assert.equal(typeof line, 'string', `${id}: title line is text`);
    assert.equal(line, line.trim(), `${id}: title line has no surrounding whitespace`);
    assert.equal(line, notesFor(id).definition, `${id}: title line is the shared definition`);
    assert.ok(!/\n/.test(line), `${id}: title line is one line`);
    assert.ok(line.length <= 280, `${id}: title line stays short (${line.length} chars)`);
    assert.ok(line.split(/\s+/).length <= 45, `${id}: title line stays short`);
    assert.match(line, /^[A-Z].*\.$/, `${id}: title line is one sentence ending in a period`);
    assert.equal((line.match(/[.!?](\s|$)/g) ?? []).length, 1, `${id}: title line is one sentence`);
    assert.ok(!placeholder.test(line), `${id}: title line is not a placeholder`);
    assert.ok(!/\b(?:tbd|todo|placeholder|lorem ipsum)\b/i.test(line), `${id}: title line has no placeholder word`);
    assert.ok(!/group\s*[-·]?\s*eur/i.test(line), `${id}: title line does not claim Group EUR`);
    assert.ok(!/\bEUR\b/.test(line), `${id}: title line does not mention EUR`);
  }
});

test('titleLineFor returns the shared sentence for known ids and null for anything unknown', () => {
  for (const id of registryIds) {
    assert.equal(titleLineFor(id), REPORT_NOTES[id].definition, `${id}: shared definition`);
  }
  for (const unknown of ['no-such-report', '', null, undefined, 42, {}, ['invoiced']]) {
    assert.equal(titleLineFor(unknown), null, `${String(unknown)}: unknown id returns null`);
  }
});

test('report title lines and Reports library definitions do not drift', () => {
  const definitions = libraryDefinitions();
  assert.deepEqual(Object.keys(definitions).sort(), [...reportIds].sort(),
    'the library covers exactly the registered report pages');
  for (const id of reportIds) {
    assert.equal(titleLineFor(id), definitions[id], `${id}: title line equals library definition`);
    assert.equal(notesFor(id).definition, definitions[id], `${id}: shared notes equal library definition`);
  }
});

test('People uses the published document-date definition everywhere (no stale creation-date copy)', () => {
  const people = titleLineFor('people');
  assert.match(people, /document-date basis \(not a creation date\)/);
  assert.doesNotMatch(people, /created in the selected period/);
  assert.equal(libraryDefinitions().people, people);
  assert.match(notesFor('people').calculation.dateRule, /EKKO\.BEDAT/);
  const page = readFileSync(new URL('../app/dashboard/pages/people/index.jsx', import.meta.url), 'utf8');
  assert.match(page, /definition=\{PEOPLE_NOTES\.definition\}/);
  assert.doesNotMatch(page, /const PEOPLE_DEFINITION/);
  assert.doesNotMatch(page, /const PEOPLE_CALCULATION/);
});

test('the shared shell renders the sentence under the title as a paragraph, not a heading', () => {
  const main = readFileSync(new URL('../app/dashboard/main.jsx', import.meta.url), 'utf8');
  assert.match(main, /import \{ titleLineFor \} from '\.\/report-notes\.js';/);
  assert.match(main, /import \{ ReportTitleLineContext \} from '\.\/report-frame\.jsx';/);
  assert.match(main, /const selectedTitleLine = selectedPage \? titleLineFor\(selectedPage\.id\) : null;/);
  assert.match(main, /<p className="report-title-definition muted">\{selectedTitleLine\}<\/p>/);
  assert.match(main, /<ReportTitleLineContext\.Provider value=\{selectedTitleLine\}>/);
  const titleStart = main.indexOf('<div className="report-title-line">');
  const sentenceStart = main.indexOf('report-title-definition muted');
  assert.notEqual(titleStart, -1, 'shell title line exists');
  assert.notEqual(sentenceStart, -1, 'shell title sentence exists');
  assert.ok(titleStart < sentenceStart, 'sentence comes after the report title');
  assert.ok(main.slice(titleStart, sentenceStart).includes('</div>'), 'sentence sits outside the title heading row');
  assert.ok(!/<h[1-6][^>]*className="report-title-definition/.test(main), 'sentence is not a heading');

  const frame = readFileSync(new URL('../app/dashboard/report-frame.jsx', import.meta.url), 'utf8');
  assert.match(frame, /export const ReportTitleLineContext = createContext\(null\);/);
  assert.match(frame, /const shellTitleLine = useContext\(ReportTitleLineContext\);/);
  assert.match(frame, /\{showHeadDefinition && <p className="report-frame-title-definition">\{definition\}<\/p>\}/);
  const styles = readFileSync(new URL('../app/dashboard/styles.css', import.meta.url), 'utf8');
  assert.match(styles, /\.report-page-heading \.report-title-definition \{[^}]*max-width: 80ch/);
});
