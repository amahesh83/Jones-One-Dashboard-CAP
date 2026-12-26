// The canonical report registry: one entry per page folder, with every field present and
// helpers that resolve ids, paths, areas and aliases consistently.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { AREAS } from '../app/dashboard/areas.js';
import { pageFolders } from '../app/dashboard/pages.js';
import {
  entries,
  entriesByArea,
  entryFor,
  registryById,
  resolveAlias,
} from '../app/dashboard/registry.js';

const pagesDir = fileURLToPath(new URL('../app/dashboard/pages', import.meta.url));

// JSX page modules cannot be imported in Node, so the default export fields are read as text
// (same technique as test/pages.test.js). This is what maps folder `timing` to id
// `invoice-timing` without hard-coding it here.
const folderPageExports = () => pageFolders(pagesDir).map((folder) => {
  const source = readFileSync(join(pagesDir, folder, 'index.jsx'), 'utf8');
  const at = source.indexOf('export default');
  assert.notEqual(at, -1, `${folder}: no default export`);
  const tail = source.slice(at);
  const field = (pattern) => tail.match(pattern)?.[1] ?? null;
  const id = field(/\bid\s*:\s*'([^']+)'/);
  assert.ok(id, `${folder}: default export has no id`);
  const label = field(/\btitle\s*:\s*'([^']+)'/);
  assert.ok(label, `${folder}: default export has no title`);
  const kind = field(/\bkind\s*:\s*'([^']+)'/);
  assert.ok(kind, `${folder}: default export has no kind`);
  const areaMatch = /\barea\s*:\s*(?:'([^']+)'|null)/.exec(tail);
  assert.ok(areaMatch, `${folder}: default export has no readable area`);
  const area = areaMatch[1] ?? null;
  return { folder, id, label, kind, area };
});

const REQUIRED_FIELDS = [
  'id', 'area', 'label', 'kind', 'path', 'aliases', 'roles', 'readiness', 'reason', 'owner',
  'filters', 'dateSemantics', 'asOf', 'currencyModes', 'snapshot', 'grain', 'pagingSort',
  'coverage', 'drill', 'exportFormats',
];
const DATE_SEMANTICS = new Set(['posting-date', 'event-month', 'po-document-date', 'as-of', 'data-load', 'none']);
const CURRENCY_MODES = new Set(['DOCUMENT', 'LOCAL']);
const EXPORT_FORMATS = new Set(['csv', 'xlsx']);

test('every folder from pageFolders() has exactly one entry, and every entry id has a folder', () => {
  const pages = folderPageExports();
  const folderIds = pages.map((page) => page.id);
  assert.equal(new Set(folderIds).size, folderIds.length, 'page ids are unique across folders');
  assert.equal(entries.length, pages.length, 'registry entry count matches page folder count');
  for (const { folder, id, label, kind, area } of pages) {
    const matches = entries.filter((entry) => entry.id === id);
    assert.equal(matches.length, 1, `${folder}: exactly one entry for page id ${id}`);
    const entry = matches[0];
    assert.equal(registryById.get(id), entry, `${folder}: registryById points at the entry`);
    assert.equal(entry.label, label, `${folder} (${id}): label matches the page export title`);
    assert.equal(entry.kind, kind, `${folder} (${id}): kind matches the page export kind`);
    assert.equal(entry.area, area, `${folder} (${id}): area matches the page export area`);
  }
  for (const entry of entries) {
    assert.ok(folderIds.includes(entry.id), `${entry.id}: has a page folder`);
  }
});

test('every entry carries the full shape with valid field values', () => {
  for (const entry of entries) {
    for (const field of REQUIRED_FIELDS) {
      assert.ok(Object.hasOwn(entry, field), `${entry.id}: missing field ${field}`);
    }
    assert.equal(typeof entry.id, 'string', `${entry.id}: id is a string`);
    assert.ok(entry.area === null || typeof entry.area === 'string', `${entry.id}: area is text or null`);
    assert.equal(typeof entry.label, 'string', `${entry.id}: label is a string`);
    assert.ok(entry.label.length > 0, `${entry.id}: label is not empty`);
    assert.ok(['report', 'admin', 'reference'].includes(entry.kind), `${entry.id}: kind is valid`);
    assert.equal(typeof entry.path, 'string', `${entry.id}: path is a string`);
    assert.ok(Array.isArray(entry.aliases), `${entry.id}: aliases is an array`);
    assert.ok(Array.isArray(entry.roles), `${entry.id}: roles is an array`);
    assert.ok(['ready', 'held', 'upcoming'].includes(entry.readiness), `${entry.id}: readiness is valid`);
    assert.ok(entry.reason === null || typeof entry.reason === 'string', `${entry.id}: reason is text or null`);
    assert.ok(entry.owner === null || typeof entry.owner === 'string', `${entry.id}: owner is text or null`);
    assert.ok(Array.isArray(entry.filters), `${entry.id}: filters is an array`);
    assert.ok(DATE_SEMANTICS.has(entry.dateSemantics), `${entry.id}: dateSemantics is valid`);
    assert.ok(entry.asOf === null || typeof entry.asOf === 'string', `${entry.id}: asOf is text or null`);
    assert.ok(Array.isArray(entry.currencyModes), `${entry.id}: currencyModes is an array`);
    assert.equal(typeof entry.snapshot, 'boolean', `${entry.id}: snapshot is a boolean`);
    for (const field of ['grain', 'pagingSort', 'coverage']) {
      assert.equal(typeof entry[field], 'string', `${entry.id}: ${field} is a string`);
      assert.ok(entry[field].length > 0, `${entry.id}: ${field} is not empty`);
    }
    assert.equal(typeof entry.drill, 'object', `${entry.id}: drill is an object`);
    assert.notEqual(entry.drill, null, `${entry.id}: drill is not null`);
    for (const flag of ['overview', 'chart', 'rowDetail']) {
      assert.equal(typeof entry.drill[flag], 'boolean', `${entry.id}: drill.${flag} is a boolean`);
    }
    assert.ok(Array.isArray(entry.exportFormats), `${entry.id}: exportFormats is an array`);
    for (const format of entry.exportFormats) {
      assert.ok(EXPORT_FORMATS.has(format), `${entry.id}: export format ${format} is valid`);
    }
  }
});

test('Fiscal Trend declares its shipped CSV/XLSX exports truthfully', () => {
  const entry = entryFor('fiscal-trend');
  assert.deepEqual(entry.exportFormats, ['csv', 'xlsx']);
  assert.match(entry.coverage, /exportPeriods/);
  assert.doesNotMatch(entry.coverage, /no export control|exportPeriods are unwired|not wrapped in ReportFrame/);
  assert.doesNotMatch(entry.pagingSort, /no export control/);
});

test('registry notes state current capabilities and keep only true limitations', () => {
  const registrySource = readFileSync(new URL('../app/dashboard/registry.js', import.meta.url), 'utf8');
  assert.match(registrySource, /currency_view=EUR and the administrator rate type/);
  assert.doesNotMatch(registrySource, /no reporting-currency contract|Group EUR\s*\n\/\/ is never a mode/);

  const withGroupEur = [
    'invoiced', 'paid', 'invoice-timing', 'payables-ageing', 'committed', 'commitment-ageing', 'open-commitment',
    'received', 'po-counts', 'po-overview', 'people', 'down-payment-summary', 'dpc-chain-list', 'project-costs',
    'supplier-classes', 'supplier-po-counts', 'fiscal-trend', 'allocation',
  ];
  for (const id of withGroupEur) {
    assert.doesNotMatch(entryFor(id).coverage, /no Group EUR/i, `${id}: stale no Group EUR claim`);
  }
  for (const id of ['invoiced', 'committed', 'open-commitment', 'po-overview', 'po-counts', 'down-payment-summary', 'dpc-chain-list', 'allocation']) {
    assert.doesNotMatch(entryFor(id).coverage, /deep links not bound/, `${id}: deep links are bound`);
  }
  for (const id of ['paid', 'payables-ageing', 'people']) {
    assert.match(entryFor(id).coverage, /route tab deep links (?:are bound|is bound)/, `${id}: tab binding stated`);
  }
  for (const id of ['supplier-classes', 'supplier-po-counts', 'invoiced-by-company']) {
    assert.doesNotMatch(entryFor(id).coverage, /not wrapped in ReportFrame/, `${id}: page uses ReportFrame`);
    assert.match(entryFor(id).coverage, /inside ReportFrame|Inside ReportFrame/, `${id}: ReportFrame stated`);
  }
  assert.match(entryFor('supplier-classes').pagingSort, /loaded-row search/);
  assert.doesNotMatch(entryFor('supplier-classes').pagingSort, /No paging or text search/);
  assert.match(entryFor('supplier-po-counts').pagingSort, /\$top=1000/);
  assert.doesNotMatch(entryFor('supplier-po-counts').pagingSort, /\$top=200/);
  assert.match(entryFor('people').pagingSort, /server paging and sort/);
  assert.doesNotMatch(entryFor('people').pagingSort, /read-all loop/);

  const snapshots = entryFor('snapshots');
  assert.match(snapshots.coverage, /rollbackMeasure and republishMeasure/);
  assert.match(snapshots.pagingSort, /rollback and republish/);
  assert.doesNotMatch(snapshots.coverage, /rollback UI absent|does not call it|blocked, do not touch/);

  const projectCosts = entryFor('project-costs');
  assert.deepEqual(projectCosts.currencyModes, []);
  assert.match(projectCosts.coverage, /not a DOCUMENT\/LOCAL currency mode/);
  assert.match(projectCosts.coverage, /WBS\/element\/year aggregates, not individual postings/);

  const information = entryFor('information');
  assert.match(information.coverage, /current EUR view policy/);
  assert.doesNotMatch(information.coverage, /EUR view off/);

  // Honest limitations stay explicit where the capability really is absent.
  assert.match(entryFor('recoverable-money').coverage, /Group EUR not built/);
  assert.match(entryFor('invoiced-by-company').coverage, /Group EUR is not exposed on this page/);
  assert.match(entryFor('po-overview').coverage, /ageing line detail in Group EUR is blocked/);
});

test('every area is a real id in AREAS, and admin/reference pages have no area', () => {
  const areaIds = new Set(AREAS.map((area) => area.id));
  for (const entry of entries) {
    if (entry.area !== null) {
      assert.ok(areaIds.has(entry.area), `${entry.id}: area ${entry.area} is a registered AREAS id`);
    }
    if (entry.kind === 'report') {
      assert.ok(entry.area !== null, `${entry.id}: report has an area`);
      assert.ok(areaIds.has(entry.area), `${entry.id}: report area is a real AREAS id`);
    }
    if (entry.kind === 'admin' || entry.kind === 'reference') {
      assert.equal(entry.area, null, `${entry.id}: ${entry.kind} page has no area`);
    }
  }
});

test('ids and paths are unique and aliases resolve back to their entry', () => {
  const ids = entries.map((entry) => entry.id);
  const paths = entries.map((entry) => entry.path);
  assert.equal(new Set(ids).size, ids.length, 'entry ids are unique');
  assert.equal(new Set(paths).size, paths.length, 'entry paths are unique');
  for (const entry of entries) {
    assert.equal(resolveAlias(entry.id), entry, `${entry.id}: id resolves to its entry`);
    assert.equal(resolveAlias(entry.path), entry, `${entry.id}: path resolves to its entry`);
    assert.equal(entryFor(entry.id), entry, `${entry.id}: entryFor returns the entry`);
    for (const alias of entry.aliases) {
      assert.equal(resolveAlias(alias), entry, `${entry.id}: alias ${alias} resolves to its entry`);
    }
  }
});

test('admin pages use the #/admin path and reports use #/report', () => {
  for (const entry of entries) {
    if (entry.kind === 'admin') {
      assert.equal(entry.path, `#/admin/${entry.id}`, `${entry.id}: admin path`);
    } else {
      assert.equal(entry.path, `#/report/${entry.id}`, `${entry.id}: report/reference path`);
    }
    assert.ok(!entry.aliases.includes(entry.path), `${entry.id}: canonical path is not also an alias`);
  }
});

test('every non-ready entry has a non-empty reason and owner', () => {
  for (const entry of entries) {
    if (entry.readiness === 'ready') continue;
    assert.equal(typeof entry.reason, 'string', `${entry.id}: non-ready entry has a reason string`);
    assert.ok(entry.reason.trim().length > 0, `${entry.id}: non-ready reason is not empty`);
    assert.equal(typeof entry.owner, 'string', `${entry.id}: non-ready entry has an owner`);
    assert.ok(entry.owner.trim().length > 0, `${entry.id}: non-ready owner is not empty`);
  }
});

test('no entry lists a group or EUR currency mode, and modes stay within the server contract', () => {
  for (const entry of entries) {
    assert.ok(Array.isArray(entry.currencyModes), `${entry.id}: currencyModes is an array`);
    for (const mode of entry.currencyModes) {
      assert.ok(CURRENCY_MODES.has(mode), `${entry.id}: ${mode} is DOCUMENT or LOCAL only`);
      assert.ok(!/group|eur/i.test(mode), `${entry.id}: no group/EUR mode`);
    }
    assert.equal(new Set(entry.currencyModes).size, entry.currencyModes.length,
      `${entry.id}: currencyModes has no duplicates`);
  }
});

test('helpers behave: unknown ids, area grouping and alias resolution', () => {
  assert.ok(registryById instanceof Map, 'registryById is a Map');
  assert.equal(registryById.size, entries.length, 'registryById has one entry per id');
  assert.equal(entryFor('no-such-page'), null, 'unknown id returns null');
  assert.equal(entryFor(null), null, 'null id returns null');
  assert.equal(entryFor('#/report/invoiced'), null, 'entryFor is by id, not path');
  assert.equal(resolveAlias('no-such-page'), null, 'unknown id resolves to null');
  assert.equal(resolveAlias(''), null, 'empty string resolves to null');
  assert.equal(resolveAlias(null), null, 'null resolves to null');
  assert.equal(resolveAlias('#/report/no-such-page'), null, 'unknown path resolves to null');

  for (const area of AREAS) {
    const grouped = entriesByArea(area.id);
    assert.deepEqual(grouped, entries.filter((entry) => entry.area === area.id),
      `${area.id}: entriesByArea returns that area's entries in registry order`);
    assert.ok(grouped.every((entry) => entry.area === area.id), `${area.id}: only that area`);
  }
  assert.deepEqual(entriesByArea('no-such-area'), [], 'unknown area returns []');
  assert.deepEqual(entriesByArea(''), [], 'empty area returns []');
  assert.deepEqual(entriesByArea(null), [], 'null area returns []');

  const information = entryFor('information');
  assert.equal(information.aliases.includes('#/information'), true, 'Information keeps its nav alias');
  assert.equal(resolveAlias('#/information'), information, '#/information resolves to Information');
  assert.equal(resolveAlias('#/report/information'), information, 'canonical Information path resolves');
  assert.equal(resolveAlias('#/report/invoiced/rows'), entryFor('invoiced'),
    '/rows subpath resolves to the report entry');
  assert.equal(resolveAlias('#/report/invoiced?slice=x'), entryFor('invoiced'),
    '?slice= query resolves to the report entry');
  assert.equal(resolveAlias('invoiced?slice=x'), entryFor('invoiced'),
    'bare id with ?slice= query resolves the same way as the path form');
  assert.equal(resolveAlias('invoiced/rows'), entryFor('invoiced'),
    'bare id with /rows subpath resolves the same way as the path form');
  assert.equal(resolveAlias('#/report/invoiced/rows?slice=x'), entryFor('invoiced'),
    'report subpath and query together resolve to the report entry');
  assert.equal(resolveAlias('#/admin/data-feeds'), entryFor('data-feeds'),
    'admin path resolves to the admin entry');
  assert.equal(resolveAlias('#/admin/data-feeds/rows'), null,
    'report-only /rows subpath never resolves to an admin entry');
  assert.equal(resolveAlias('#/admin/data-feeds/exports'), null,
    'report-only /exports subpath never resolves to an admin entry');
});
