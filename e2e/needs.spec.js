// NeedsYouPage (app/dashboard/needs.jsx) is wired in the shell at #/needs as
// the Action centre: the component's own <h1>Action centre</h1> is the page
// heading, and the nav badge shows only a published fetchNeedsYou(view)
// count — never a design number and never a zero. The badge number is
// aria-hidden; the nav button's accessible name carries the count words, so
// the helpers below match the button by a /^Action centre/ name.
//
// Helper states are asserted here at component level (panel text + nav-button badge text +
// network shape), because fetchNeedsYou is a module export, not a browser global. The requests
// assertions pin the helper contract the badge relies on: Coverage read first with the
// chosen companies and no expected_version, Groups pinned to the Coverage version, 200-row
// paging, and verbatim amount text with nulls shown as —. Route mocks follow people.spec.js.

import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { sayOriginPublished, stopRoutes } from './origin-published.js';

test.afterEach(stopRoutes);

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
  if (!options.unpublished) await sayOriginPublished(page);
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
  if (await scopeButton.count()) {
    const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
    await scopeButton.click();
    await expect(scopePopover).toBeVisible();
    await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
    return;
  }
  // Home now uses the compact Report filters bar and its Dashboard filters dialog
  // instead of the top-bar scope popover; both paths set the same shell scope.
  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.filter-dialog-form')).toHaveCount(1);
}

async function openNeeds(page, { scope = true } = {}) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  if (scope) {
    await openScope(page);
    await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
    await page.getByRole('checkbox', { name: 'S002', exact: true }).check();
    const show = page.getByRole('button', { name: 'Show' });
    if (await show.count()) {
      await show.click();
    } else {
      await page.getByRole('button', { name: 'Apply filters' }).click();
      await expect(page.getByRole('dialog', { name: 'Dashboard filters' })).toHaveCount(0);
    }
  }
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: /^Action centre\b/ }).click();
  const panel = page.getByRole('region', { name: 'Action centre' });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('heading', { level: 1, name: 'Action centre' })).toBeVisible();
  await expect(panel.getByRole('heading', { level: 1 })).toHaveCount(1);
  return panel;
}

async function navButtonText(page) {
  return page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: /^Action centre\b/ }).innerText();
}

test('without a scope, Action centre asks for a scope and checks nothing', async ({ page }) => {
  const mock = await mockIncompleteOrigin(page, { coverage: [], groups: [] });
  const panel = await openNeeds(page, { scope: false });
  await expect(panel.getByText('Action queue')).toBeVisible();
  await expect(panel.getByText(/Choose a scope to check/)).toBeVisible();
  await expect(panel.getByText(/nothing is checked and no count is shown/)).toBeVisible();
  await expect(panel.getByRole('table')).toHaveCount(0);
  // Without roles from the shell (viewer-only fail-safe), the analyst-only project
  // margin category is withheld rather than listed as awaiting data.
  await expect(panel.getByText('Projects losing margin')).toHaveCount(0);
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
  await expect(panel.locator('.needs-version').getByText(`Data version ${VERSION}`)).toBeVisible();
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
  await expect(panel.locator('.needs-version').getByText(`Data version ${VERSION}`)).toBeVisible();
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

  // The badge shows this published count only, from fetchNeedsYou's returned-row count:
  // the visible number is aria-hidden and the button's accessible name carries the words.
  expect(await navButtonText(page)).toMatch(/\b2\b/);
  await expect(page.getByRole('navigation', { name: 'Primary' })
    .getByRole('button', { name: 'Action centre, 2 incomplete-origin groups' })).toBeVisible();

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

  await expect(panel.getByText('Projects losing margin')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Open Invoiced report' }).click();
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();

  // The category task itself opens the explicit Invoiced destination and moves focus to the
  // report heading; the shell keeps the applied company scope.
  await page.evaluate(() => { globalThis.location.hash = '#/needs'; });
  const needsAgain = page.getByRole('region', { name: 'Action centre' });
  await expect(needsAgain).toBeVisible();
  await needsAgain.getByRole('button', { name: /Unresolved invoice origins/ }).click();
  const invoicedHeading = page.getByRole('heading', { name: 'Invoiced', exact: true });
  await expect(invoicedHeading).toBeVisible();
  await expect(invoicedHeading).toBeFocused();
});
