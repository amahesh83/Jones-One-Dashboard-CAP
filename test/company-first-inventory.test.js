// Company First inventory acceptance guard (lane D / package 0).
// Asserts the frozen baseline contract: 27 registered entries (21 business
// reports including Allocation, Recoverable money and the draft project margin, one
// reference page and five admin pages), the Allocation metadata/route/navigation wiring and that
// admin/reference routes are preserved with no duplicate routes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { AREAS, REPORT_QUESTIONS, areaById, areaTitle } from '../app/dashboard/areas.js';
import { pageFolders } from '../app/dashboard/pages.js';
import { entries, entriesByArea, entryFor, registryById, resolveAlias } from '../app/dashboard/registry.js';
import { ADMIN_ROUTE_ALIASES, canonicalAdminId, hashForPage, parseHash } from '../app/dashboard/router.js';

const pagesDir = fileURLToPath(new URL('../app/dashboard/pages', import.meta.url));
const appDir = fileURLToPath(new URL('../app/dashboard/', import.meta.url));

const REPORT_IDS = [
  'invoiced', 'paid', 'invoice-timing', 'payables-ageing', 'recoverable-money', 'intercompany',
  'committed', 'commitment-ageing', 'open-commitment', 'received', 'po-counts', 'po-overview', 'people',
  'down-payment-summary', 'dpc-chain-list', 'project-costs',
  'supplier-classes', 'supplier-po-counts',
  'fiscal-trend', 'invoiced-by-company', 'allocation',
];
const REFERENCE_IDS = ['information'];
const ADMIN_IDS = ['data-feeds', 'snapshots', 'admin-rules', 'admin-settings', 'users-access'];

const pageSource = (folder) => readFileSync(join(pagesDir, folder, 'index.jsx'), 'utf8');

test('registry freezes 27 entries: 21 business reports including Allocation, Recoverable money and draft project margin, one reference and five admin pages', () => {
  assert.equal(entries.length, 27);
  assert.equal(registryById.size, 27);
  assert.deepEqual(entries.filter((entry) => entry.kind === 'report').map((entry) => entry.id), REPORT_IDS);
  assert.deepEqual(entries.filter((entry) => entry.kind === 'reference').map((entry) => entry.id), REFERENCE_IDS);
  assert.deepEqual(entries.filter((entry) => entry.kind === 'admin').map((entry) => entry.id), ADMIN_IDS);
  assert.equal(new Set(entries.map((entry) => entry.id)).size, entries.length, 'ids are unique');
  assert.equal(new Set(entries.map((entry) => entry.path)).size, entries.length, 'canonical paths are unique');

  const areaIds = new Set(AREAS.map((area) => area.id));
  assert.equal(areaIds.size, AREAS.length);
  assert.deepEqual(AREAS.map((area) => area.order), [1, 2, 3, 4, 5]);
  for (const entry of entries) {
    if (entry.kind === 'report') {
      assert.ok(areaIds.has(entry.area), `${entry.id}: report area is registered`);
    } else {
      assert.equal(entry.area, null, `${entry.id}: non-report has no area`);
    }
    assert.equal(entryFor(entry.id), entry);
  }
});

test('Allocation keeps its complete contract metadata, page export and route resolution', () => {
  const allocation = entryFor('allocation');
  assert.ok(allocation, 'allocation entry exists');
  assert.deepEqual({
    id: allocation.id,
    area: allocation.area,
    label: allocation.label,
    kind: allocation.kind,
    path: allocation.path,
    aliases: allocation.aliases,
    roles: allocation.roles,
    readiness: allocation.readiness,
    reason: allocation.reason,
    filters: allocation.filters,
    dateSemantics: allocation.dateSemantics,
    asOf: allocation.asOf,
    currencyModes: allocation.currencyModes,
    snapshot: allocation.snapshot,
    drill: allocation.drill,
    exportFormats: allocation.exportFormats,
  }, {
    id: 'allocation',
    area: 'group-finance',
    label: 'Allocation',
    kind: 'report',
    path: '#/report/allocation',
    aliases: [],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    filters: ['company_code', 'basis', 'currency', 'category'],
    dateSemantics: 'none',
    asOf: null,
    currencyModes: ['DOCUMENT', 'LOCAL'],
    snapshot: true,
    drill: { overview: false, chart: false, rowDetail: false },
    exportFormats: ['csv', 'xlsx'],
  });
  assert.ok(typeof allocation.owner === 'string' || allocation.owner === null);
  for (const field of ['grain', 'pagingSort', 'coverage']) {
    assert.equal(typeof allocation[field], 'string', `allocation.${field} is text`);
    assert.ok(allocation[field].trim().length > 0, `allocation.${field} is recorded`);
  }

  assert.ok(pageFolders(pagesDir).includes('allocation'), 'allocation page folder exists');
  const source = pageSource('allocation');
  assert.match(source, /export default \{ id: 'allocation', title: 'Allocation', order: \d+, area: 'group-finance', kind: 'report', Page \};/);
  for (const wiring of ['ReportFrame', 'ReportRows', 'readAllocation', 'export${entity}', 'filterOptions']) {
    assert.ok(source.includes(wiring), `allocation page wires ${wiring}`);
  }

  assert.equal(hashForPage(allocation), '#/report/allocation');
  assert.equal(resolveAlias('#/report/allocation'), allocation);
  assert.equal(resolveAlias('#/report/allocation/rows'), allocation);
  assert.equal(resolveAlias('#/report/allocation/exports'), allocation);
  assert.deepEqual(parseHash('#/report/allocation'), { name: 'report', id: 'allocation', tab: null, slice: null });
  assert.deepEqual(parseHash('#/report/allocation/rows'), { name: 'report', id: 'allocation', tab: 'rows', slice: null });
});

test('area and library navigation include Allocation exactly once with all 21 reports covered', () => {
  const groupFinance = areaById.get('group-finance');
  assert.equal(areaTitle('group-finance'), 'Group finance');
  assert.deepEqual(groupFinance.reportIds, ['invoiced-by-company', 'fiscal-trend', 'allocation']);
  assert.equal(REPORT_QUESTIONS.allocation, 'Which account assignments receive each planned order?');

  const areaReportIds = AREAS.flatMap((area) => area.reportIds);
  assert.equal(new Set(areaReportIds).size, areaReportIds.length, 'each report appears in one area only');
  assert.deepEqual([...areaReportIds].sort(), [...REPORT_IDS].sort());
  for (const area of AREAS) {
    for (const id of area.reportIds) {
      assert.equal(entryFor(id)?.kind, 'report', `${area.id} lists a registered report: ${id}`);
      assert.equal(entryFor(id)?.area, area.id, `${area.id} lists a report of its own area: ${id}`);
    }
    assert.deepEqual(entriesByArea(area.id).map((entry) => entry.id).sort(), [...area.reportIds].sort());
  }

  const library = readFileSync(join(appDir, 'library.jsx'), 'utf8');
  assert.match(library, /allocation: 'Selected planned purchase order line amounts/);
  assert.match(library, /allocation: 'Which account assignments receive each planned order\?'/);
  assert.match(library, /'group-finance': \['invoiced-by-company', 'fiscal-trend', 'allocation'\]/);

  const main = readFileSync(join(appDir, 'main.jsx'), 'utf8');
  assert.match(main, /const pagesByArea = orderedAreas\.map/, 'navigation derives reports from the registry/areas');
  assert.doesNotMatch(main, /allocation/i, 'shell navigation has no separate Allocation allow-list to drift');
});

test('admin and reference routes are preserved with aliases and every canonical path resolves', () => {
  const information = entryFor('information');
  assert.equal(information.kind, 'reference');
  assert.equal(information.path, '#/report/information');
  assert.deepEqual(information.aliases, ['#/information']);
  assert.equal(resolveAlias('#/information'), information);
  assert.equal(resolveAlias('#/report/information'), information);

  assert.equal(ADMIN_ROUTE_ALIASES['settings-admin'], 'admin-settings');
  assert.equal(canonicalAdminId('settings-admin'), 'admin-settings');
  assert.equal(resolveAlias('#/admin/settings-admin'), entryFor('admin-settings'));
  for (const id of ADMIN_IDS) {
    const entry = entryFor(id);
    assert.equal(entry.kind, 'admin');
    assert.equal(entry.path, `#/admin/${id}`);
    assert.equal(resolveAlias(entry.path), entry);
    assert.equal(hashForPage(entry), entry.path);
  }

  const canonicalPaths = new Set(entries.map((entry) => entry.path));
  for (const entry of entries) {
    assert.equal(resolveAlias(entry.path), entry, `${entry.id}: canonical path resolves`);
    for (const alias of entry.aliases) {
      assert.ok(!canonicalPaths.has(alias), `${entry.id}: alias ${alias} is not a canonical duplicate`);
      assert.equal(resolveAlias(alias), entry, `${entry.id}: alias ${alias} resolves`);
    }
  }
});
