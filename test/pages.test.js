// The screen's pages are found by folder, so a new page edits no shared file.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { AREAS, areaById, areaName } from '../app/dashboard/areas.js';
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

// The exports are read as text, never executed: the pages are JSX and Node cannot import them.
const pagesDir = fileURLToPath(new URL('../app/dashboard/pages', import.meta.url));

const pageExports = () => pageFolders(pagesDir).map((folder) => {
  const source = readFileSync(join(pagesDir, folder, 'index.jsx'), 'utf8');
  const at = source.indexOf('export default');
  assert.notEqual(at, -1, `${folder}: no default export`);
  const tail = source.slice(at);
  const field = (pattern) => tail.match(pattern)?.[1] ?? null;
  const areaAt = tail.search(/\barea\s*:/);
  const area = areaAt === -1 ? undefined
    : /\barea\s*:\s*'([^']+)'/.exec(tail.slice(areaAt))?.[1]
      ?? (/\barea\s*:\s*null\b/.test(tail.slice(areaAt)) ? null : undefined);
  return {
    folder,
    id: field(/\bid\s*:\s*'([^']+)'/),
    area,
    kind: field(/\bkind\s*:\s*'([^']+)'/),
  };
});

const EXPECTED_PAGES = {
  'po-overview': { area: 'procurement', kind: 'report' },
  'po-counts': { area: 'procurement', kind: 'report' },
  received: { area: 'procurement', kind: 'report' },
  'open-commitment': { area: 'procurement', kind: 'report' },
  committed: { area: 'procurement', kind: 'report' },
  'commitment-ageing': { area: 'procurement', kind: 'report' },
  people: { area: 'procurement', kind: 'report' },
  invoiced: { area: 'payables', kind: 'report' },
  paid: { area: 'payables', kind: 'report' },
  'invoice-timing': { area: 'payables', kind: 'report' },
  'payables-ageing': { area: 'payables', kind: 'report' },
  'recoverable-money': { area: 'payables', kind: 'report' },
  intercompany: { area: 'payables', kind: 'report' },
  'down-payment-summary': { area: 'projects', kind: 'report' },
  'dpc-chain-list': { area: 'projects', kind: 'report' },
  'project-costs': { area: 'projects', kind: 'report' },
  'supplier-classes': { area: 'suppliers', kind: 'report' },
  'supplier-po-counts': { area: 'suppliers', kind: 'report' },
  'fiscal-trend': { area: 'group-finance', kind: 'report' },
  'invoiced-by-company': { area: 'group-finance', kind: 'report' },
  allocation: { area: 'group-finance', kind: 'report' },
  information: { area: null, kind: 'reference' },
  'data-feeds': { area: null, kind: 'admin' },
  snapshots: { area: null, kind: 'admin' },
  'admin-rules': { area: null, kind: 'admin' },
  'admin-settings': { area: null, kind: 'admin' },
  'users-access': { area: null, kind: 'admin' },
};

test('the area registry is exactly the five areas, in order, with the lookup', () => {
  assert.deepEqual(AREAS.map(({ id, name, order }) => ({ id, name, order })), [
    { id: 'procurement', name: 'Procurement', order: 1 },
    { id: 'payables', name: 'Finance & Payables', order: 2 },
    { id: 'projects', name: 'Projects & Margins', order: 3 },
    { id: 'suppliers', name: 'Suppliers', order: 4 },
    { id: 'group-finance', name: 'Group finance', order: 5 },
  ]);
  assert.equal(new Set(AREAS.map((area) => area.icon)).size, AREAS.length, 'every area icon is distinct');
  for (const area of AREAS) {
    assert.equal([...area.icon].length, 1, `${area.id}: icon is one glyph`);
    assert.match(area.blurb, /\.$/, `${area.id}: blurb is one sentence`);
    assert.ok(!/\d/.test(area.blurb), `${area.id}: blurb holds no data values`);
    assert.deepEqual(areaById.get(area.id), area);
    assert.equal(areaName(area.id), area.name);
    assert.equal(area.title, area.name, `${area.id}: display title matches name`);
  }
  assert.equal(areaName(null), null);
  assert.equal(areaName('no-such-area'), null);
});

test('every page export carries the exact area and kind from the map, with unique ids', () => {
  const pages = pageExports();
  assert.equal(pages.length, Object.keys(EXPECTED_PAGES).length, 'no page added or missing');
  const ids = pages.map((page) => page.id);
  assert.equal(new Set(ids).size, ids.length, 'page ids are unique');
  for (const page of pages) {
    assert.deepEqual(
      { area: page.area, kind: page.kind },
      EXPECTED_PAGES[page.id],
      `${page.folder} (${page.id}): area/kind`,
    );
  }
});

test('every report page names a known area and every admin page has no area', () => {
  const known = new Set(AREAS.map((area) => area.id));
  for (const page of pageExports()) {
    assert.ok(['report', 'admin', 'reference'].includes(page.kind), `${page.id}: kind is valid`);
    if (page.kind === 'report') assert.ok(known.has(page.area), `${page.id}: report area is registered`);
    if (page.kind === 'admin') assert.equal(page.area, null, `${page.id}: admin pages have no area`);
    if (page.kind === 'reference') assert.equal(page.area, null, `${page.id}: reference pages have no area`);
  }
});
