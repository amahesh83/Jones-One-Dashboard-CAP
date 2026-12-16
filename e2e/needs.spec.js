// ACTIVATES ON WIRING — read this first.
//
// NeedsYouPage (app/dashboard/needs.jsx) is a finished component that the shell does not mount
// yet: main.jsx still renders its placeholder section for the 'needs' nav item, and the nav
// badge does not exist. These tests are written against the post-wiring shell and FAIL until
// the wiring lands, by design (the same activates-on-wiring pattern as the Home/area specs built
// ahead of their shells). The wiring change must:
//   1. mount <NeedsYouPage view={view} onNavigate={navigate} /> for the Needs you nav item
//      (route #/needs under UI-3), replacing the placeholder section, so the component's own
//      <h1>Needs you</h1> is the only h1 on that screen; and
//   2. show the nav badge (and later Home/area panel counts) only from
//      fetchNeedsYou(view)?.count — a published count, never a design number and never a zero.
// Until then every test below fails at the panel assertions. Do not "fix" them by weakening
// assertions: wire the component, then adjust only selectors if the shell's labels move.
//
// Helper states are asserted here at component level (panel text + nav-button badge text +
// network shape), because fetchNeedsYou is a module export, not a browser global. The requests
// assertions pin the helper contract the badge will rely on: Coverage read first with the
// chosen companies and no expected_version, Groups pinned to the Coverage version, 200-row
// paging, and verbatim amount text with nulls shown as —. Route mocks follow people.spec.js.

import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const VERSION = 3;

const groupRow = (company_code, basis, currency, expected_origins, po_total, non_po_total, total_text, missing_origins) => ({
  version: VERSION, company_code, basis, currency, metric_revision: 'incomplete-origin-v1',
  expected_origins, po_total, non_po_total, total_text, missing_origins,
});

const coverageRow = (company_code, basis, currency, source_rows) => ({
  version: VERSION, company_code, basis, currency, metric_revision: 'incomplete-origin-v1',
  expected_origins: 'PO,NON_PO', source_rows, source_total_text: '0.00',
});

async function mockIncompleteOrigin(page, options = {}) {
  const requests = [];
  await page.route(/\/odata\/v4\/incomplete-origin\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    const query = url.searchParams;
    requests.push({ path, query });
    if (!path.endsWith('/Coverage') && !path.endsWith('/Groups')) return route.continue();
    if (options.unpublished) {
      return route.fulfill({ status: 424, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Incomplete-origin has not been published for this selection' } }) });
    }
    if (options.conflictOnGroups && path.endsWith('/Groups')) {
      return route.fulfill({ status: 409, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published snapshot changed' } }) });
    }
    const expected = query.get('expected_version');
    if (expected && expected !== String(VERSION)) {
      return route.fulfill({ status: 409, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published snapshot changed' } }) });
    }
    const entity = path.endsWith('/Coverage') ? options.coverage : options.groups;
    const selected = query.get('companies');
    const scoped = selected === 'all' || !selected ? entity : entity.filter((row) => selected.split(',').includes(row.company_code));
    const skip = Number(query.get('$skip') ?? 0);
    const top = Number(query.get('$top') ?? 200);
    return route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ value: scoped.slice(skip, skip + top) }) });
  });
  return { requests };
}

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function openNeeds(page, { scope = true } = {}) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  if (scope) {
    await openScope(page);
    await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
    await page.getByRole('checkbox', { name: 'S002', exact: true }).check();
    await page.getByRole('button', { name: 'Show' }).click();
  }
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Needs you', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Needs you' });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('heading', { level: 1, name: 'Needs you' })).toBeVisible();
  await expect(panel.getByRole('heading', { level: 1 })).toHaveCount(1);
  return panel;
}

async function navButtonText(page) {
  return page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Needs you', exact: true }).innerText();
}

test('without a scope, Needs you asks for a scope and checks nothing', async ({ page }) => {
  const mock = await mockIncompleteOrigin(page, { coverage: [], groups: [] });
  const panel = await openNeeds(page, { scope: false });
  await expect(panel.getByText('Action queue')).toBeVisible();
  await expect(panel.getByText(/Choose a scope to check/)).toBeVisible();
  await expect(panel.getByText(/nothing is checked and no count is shown/)).toBeVisible();
  await expect(panel.getByRole('table')).toHaveCount(0);
  expect(mock.requests.filter(({ path }) => path.includes('incomplete-origin'))).toHaveLength(0);
  expect(await navButtonText(page)).not.toMatch(/\d/);
});

test('an unpublished check (424) is plainly unavailable: no zero, no badge bait', async ({ page }) => {
  const mock = await mockIncompleteOrigin(page, { unpublished: true });
  const panel = await openNeeds(page);
  await expect(panel.getByText('No published exception check is available yet')).toBeVisible();
  await expect(panel.getByText(/has not been published for this company scope/)).toBeVisible();
  await expect(panel.getByText(/0 incomplete-origin groups/)).toHaveCount(0);
  await expect(panel.getByText(/need attention/)).toHaveCount(0);
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('alert')).toHaveCount(0);
  expect(await navButtonText(page)).not.toMatch(/\d/);
  const coverageReads = mock.requests.filter(({ path }) => path.endsWith('/Coverage'));
  expect(coverageReads.length).toBeGreaterThan(0);
  expect(coverageReads[0].query.get('companies')).toBe('S001,S002');
  expect(coverageReads[0].query.get('expected_version')).toBeNull();
  expect(mock.requests.filter(({ path }) => path.endsWith('/Groups'))).toHaveLength(0);
});

test('mixed versions withhold the count and ask for a refresh', async ({ page }) => {
  const coverage = [coverageRow('S001', 'DOCUMENT', 'EUR', 1)];
  const groups = [groupRow('S001', 'DOCUMENT', 'EUR', 'PO,NON_PO', null, '0.00', null, 'PO')];
  await mockIncompleteOrigin(page, { coverage, groups, conflictOnGroups: true });
  const panel = await openNeeds(page);
  await expect(panel.getByText('Needs refresh')).toBeVisible();
  await expect(panel.getByText(/version changed while this check was loading/)).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Refresh check' })).toBeVisible();
  await expect(panel.getByText(/incomplete-origin groups? needs? attention/)).toHaveCount(0);
  await expect(panel.getByRole('table')).toHaveCount(0);
  expect(await navButtonText(page)).not.toMatch(/\d/);
});

test('no versioned rows leaves publication unknown: no checked-empty, no badge count', async ({ page }) => {
  const mock = await mockIncompleteOrigin(page, { coverage: [], groups: [] });
  const panel = await openNeeds(page);
  await expect(panel.getByText(/returned no versioned rows for this scope/)).toBeVisible();
  await expect(panel.getByText(/whether a check was published is unknown/)).toBeVisible();
  await expect(panel.getByText(/No count is shown/)).toBeVisible();
  await expect(panel.getByText('Checked', { exact: true })).toHaveCount(0);
  await expect(panel.getByText('No incomplete-origin groups need attention')).toHaveCount(0);
  await expect(panel.getByText('No published exception check is available yet')).toHaveCount(0);
  await expect(panel.getByText(/0 incomplete-origin groups/)).toHaveCount(0);
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('alert')).toHaveCount(0);
  expect(await navButtonText(page)).not.toMatch(/\d/);
  const coverageReads = mock.requests.filter(({ path }) => path.endsWith('/Coverage'));
  const groupReads = mock.requests.filter(({ path }) => path.endsWith('/Groups'));
  expect(coverageReads.length).toBeGreaterThan(0);
  expect(coverageReads[0].query.get('companies')).toBe('S001,S002');
  expect(coverageReads[0].query.get('expected_version')).toBeNull();
  expect(groupReads.length).toBeGreaterThan(0);
  expect(groupReads[0].query.get('companies')).toBe('S001,S002');
  expect(groupReads[0].query.get('expected_version')).toBeNull();
});

test('a published check with no groups is checked-empty, not unavailable', async ({ page }) => {
  const coverage = [
    coverageRow('S001', 'DOCUMENT', 'EUR', 1),
    coverageRow('S002', 'DOCUMENT', 'USD', 3),
  ];
  const mock = await mockIncompleteOrigin(page, { coverage, groups: [] });
  const panel = await openNeeds(page);
  await expect(panel.getByText('Checked', { exact: true })).toBeVisible();
  await expect(panel.getByText('No incomplete-origin groups need attention')).toBeVisible();
  await expect(panel.getByText(/returned no incomplete-origin groups for this scope/)).toBeVisible();
  await expect(panel.getByText(/different from the check being unavailable/)).toBeVisible();
  await expect(panel.getByText(`Data version ${VERSION}`)).toBeVisible();
  await expect(panel.getByText(/1 source row/)).toBeVisible();
  await expect(panel.getByText(/3 source rows/)).toBeVisible();
  await expect(panel.getByText(/0 incomplete-origin groups/)).toHaveCount(0);
  await expect(panel.getByText('No published exception check is available yet')).toHaveCount(0);
  await expect(panel.getByRole('table')).toHaveCount(0);
  expect(await navButtonText(page)).not.toMatch(/\d/);
  const groupReads = mock.requests.filter(({ path }) => path.endsWith('/Groups'));
  expect(groupReads.length).toBeGreaterThan(0);
  expect(groupReads[0].query.get('companies')).toBe('S001,S002');
  expect(groupReads[0].query.get('expected_version')).toBe(String(VERSION));
});

test('a published check with groups counts returned rows and shows verbatim totals', async ({ page }) => {
  const coverage = [
    coverageRow('S001', 'DOCUMENT', 'EUR', 1),
    coverageRow('S002', 'DOCUMENT', 'USD', 3),
  ];
  const groups = [
    groupRow('S001', 'DOCUMENT', 'EUR', 'PO,NON_PO', null, '0.00', null, 'PO'),
    groupRow('S002', 'DOCUMENT', 'USD', 'PO,NON_PO', '12.34', null, null, 'NON_PO'),
  ];
  const mock = await mockIncompleteOrigin(page, { coverage, groups });
  const panel = await openNeeds(page);

  await expect(panel.getByText('2 incomplete-origin groups need attention')).toBeVisible();
  await expect(panel.getByText('Needs attention')).toBeVisible();
  await expect(panel.getByText(`Data version ${VERSION}`)).toBeVisible();
  await expect(panel.getByText(/1 source row/)).toBeVisible();
  await expect(panel.getByText(/3 source rows/)).toBeVisible();

  const table = panel.getByRole('region', { name: 'Incomplete-origin groups table' });
  for (const name of [
    'Company Basis Currency Missing origins Expected origins PO total Non-PO total Combined total',
    'S001 DOCUMENT EUR PO PO,NON_PO — 0.00 —',
    'S002 DOCUMENT USD NON_PO PO,NON_PO 12.34 — —',
  ]) await expect(table.getByRole('row', { name })).toBeVisible();
  await expect(table.locator('tbody tr')).toHaveCount(2);
  await expect(table.locator('tfoot')).toHaveCount(0);
  await expect(panel.getByText('incomplete-origin-v1')).toHaveCount(0);

  // The badge shows this published count only, from fetchNeedsYou's returned-row count.
  expect(await navButtonText(page)).toMatch(/\b2\b/);

  const coverageReads = mock.requests.filter(({ path }) => path.endsWith('/Coverage'));
  const groupReads = mock.requests.filter(({ path }) => path.endsWith('/Groups'));
  expect(coverageReads.length).toBeGreaterThan(0);
  expect(groupReads.length).toBeGreaterThan(0);
  expect(coverageReads[0].query.get('companies')).toBe('S001,S002');
  expect(coverageReads[0].query.get('expected_version')).toBeNull();
  expect(coverageReads[0].query.get('$top')).toBe('200');
  expect(coverageReads[0].query.get('$select')).not.toMatch(/name|row_key/i);
  expect(groupReads[0].query.get('companies')).toBe('S001,S002');
  expect(groupReads[0].query.get('expected_version')).toBe(String(VERSION));
  expect(groupReads[0].query.get('$top')).toBe('200');
  expect(groupReads[0].query.get('$select')).toContain('po_total');
  expect(groupReads[0].query.get('$select')).not.toMatch(/name|row_key/i);
  expect(groupReads.every(({ query }) => query.get('expected_version') === String(VERSION))).toBe(true);

  await page.addScriptTag({ content: axe.source });
  const violations = await panel.evaluate(async (el) => (await el.ownerDocument.defaultView.axe.run(el))
    .violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) })));
  expect(violations).toEqual([]);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await table.evaluate((el) => el.scrollWidth)).toBeGreaterThan(await table.evaluate((el) => el.clientWidth));
  await table.focus();
  await table.press('ArrowRight');
  expect(await table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);

  await panel.getByRole('button', { name: 'Open Invoiced report' }).click();
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
});
