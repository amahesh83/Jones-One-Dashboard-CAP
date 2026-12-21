// Every registered report page shows its approved decision question through
// ReportFrame. The question wording is the approved text in areas.js; the
// JSX pages are read as text, never executed (Node cannot import JSX).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { REPORT_QUESTIONS } from '../app/dashboard/areas.js';
import { pageFolders } from '../app/dashboard/pages.js';

const pagesDir = fileURLToPath(new URL('../app/dashboard/pages', import.meta.url));

test('every report page passes its approved decision question to ReportFrame', () => {
  const checked = new Set();
  for (const folder of pageFolders(pagesDir)) {
    const source = readFileSync(join(pagesDir, folder, 'index.jsx'), 'utf8');
    const at = source.indexOf('export default');
    assert.notEqual(at, -1, `${folder}: no default export`);
    const tail = source.slice(at);
    const kind = /\bkind\s*:\s*'([^']+)'/.exec(tail)?.[1];
    if (kind !== 'report') continue;
    const id = /\bid\s*:\s*'([^']+)'/.exec(tail)?.[1];
    assert.ok(id, `${folder}: report id is exported`);
    const expected = REPORT_QUESTIONS[id];
    assert.equal(typeof expected, 'string', `${id}: has an approved decision question`);
    const rendered = [...source.matchAll(/\bquestion\s*=\s*"([^"]*)"/g)].map((match) => match[1]);
    assert.deepEqual(rendered, [expected], `${id}: ReportFrame receives the approved question once`);
    checked.add(id);
  }
  assert.deepEqual([...checked].sort(), Object.keys(REPORT_QUESTIONS).sort(),
    'every approved report question is shown by its report page');
});
