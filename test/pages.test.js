// The screen's pages are found by folder, so a new page edits no shared file.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { pageFolders } from '../app/dashboard/pages.js';

test('every folder with an index.jsx is a page, in name order; nothing else is', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jod-pages-'));
  try {
    for (const name of ['paid', 'invoiced', 'empty']) mkdirSync(join(dir, name));
    writeFileSync(join(dir, 'paid', 'index.jsx'), '');
    writeFileSync(join(dir, 'invoiced', 'index.jsx'), '');
    writeFileSync(join(dir, 'stray.jsx'), '');
    assert.deepEqual(pageFolders(dir), ['invoiced', 'paid']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the pages in the repository include Invoiced', () => {
  assert.ok(pageFolders(fileURLToPath(new URL('../app/dashboard/pages', import.meta.url))).includes('invoiced'));
});