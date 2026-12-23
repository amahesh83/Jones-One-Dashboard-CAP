import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const overview = [
  { measure: 'invoiced', live_version: 7, live_since: '2026-12-10T08:15:00Z', previous_version: 6, rollback_targets: [6, 5], can_roll_back: true },
  { measure: 'paid', live_version: 2, live_since: null, previous_version: null, rollback_targets: [], can_roll_back: false },
];

const versions = [
  { measure: 'invoiced', version: 7, status: 'checked', problem: null, staged_at: '2026-12-10T08:10:00Z', loaded_at: null, is_live: true, is_previous: false, is_rollback_target: false },
  { measure: 'invoiced', version: 6, status: 'failed', problem: 'Invoiced, Paid', staged_at: '2026-12-09T08:10:00Z', loaded_at: '2026-12-09T07:50:00Z', is_live: false, is_previous: true, is_rollback_target: true },
];

async function mockMyAccess(page, roles = ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin']) {
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ roles }),
  }));
}

// Admin hub routes are global: no company scope is chosen (or needed) to open
// them, and the page itself states that selections do not filter it.
async function openSnapshots(page) {
  await mockMyAccess(page);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('link', { name: /History & recovery/ }).click();
  await expect(page.getByRole('heading', { name: 'Snapshots', exact: true, level: 1 })).toBeVisible();
  return page.getByRole('region', { name: 'Snapshots history' });
}

async function violations(panel) {
  return panel.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) }));
  });
}

test('shows global publication summary and only loads history for the selected measure', async ({ page }) => {
  const requests = [];
  await page.route(/\/odata\/v4\/snapshots\/overview\(\)/, async (route) => {
    requests.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: overview }) });
  });
  await page.route(/\/odata\/v4\/snapshots\/versions\(/, async (route) => {
    requests.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: versions }) });
  });

  const panel = await openSnapshots(page);
  const sections = page.getByRole('navigation', { name: 'Admin sections' });
  expect(await sections.locator('.admin-hub-tabs button').allTextContents()).toEqual(['Report rules', 'Data Feeds', 'Snapshots', 'Admin Settings', 'Users & Access']);
  const snapshotsSection = sections.getByRole('button', { name: 'Snapshots', exact: true });
  await expect(snapshotsSection).toHaveAttribute('aria-current', 'page');
  await expect(snapshotsSection).toHaveAttribute('tabindex', '0');
  await expect(sections.getByRole('button', { name: 'Data Feeds', exact: true })).toHaveAttribute('tabindex', '-1');
  await expect(page.getByRole('heading', { name: 'Snapshots', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(panel.getByText('Admin-only snapshot history. Published versions per measure.')).toBeVisible();
  await expect(panel.getByText(/Dashboard company and posting-date selections do not filter/)).toBeVisible();
  await expect(panel.getByText(/not SAP or Finance certification/)).toBeVisible();
  await expect(panel.getByText(/group names, not amounts/)).toBeVisible();
  await expect(panel.getByRole('row', { name: /invoiced 7 6 10 Dec 2026, 08:15 UTC Recovery target available \(2\) View versions for invoiced/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /paid 2 Not available Not available No earlier version View versions for paid/ })).toBeVisible();
  await expect(panel.getByRole('columnheader', { name: 'Previous' })).toBeVisible();
  await expect(panel.getByRole('columnheader', { name: 'Eligibility' })).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatch(/\/odata\/v4\/snapshots\/overview\(\)$/);
  expect(requests[0]).not.toMatch(/[?&](?:companies|date_from|date_to|\$filter)=/);

  const viewInvoiced = panel.getByRole('button', { name: 'View versions for invoiced' });
  await viewInvoiced.focus();
  await page.keyboard.press('Enter');
  const history = panel.getByRole('region', { name: 'invoiced version history table' });
  await expect(history.getByRole('row', { name: /7 checked Not available 10 Dec 2026, 08:10 UTC Not available Yes No No/ })).toBeVisible();
  await expect(history.getByRole('row', { name: /6 failed Invoiced, Paid 9 Dec 2026, 08:10 UTC 9 Dec 2026, 07:50 UTC No Yes Yes/ })).toBeVisible();
  await expect(history.getByRole('columnheader', { name: 'Previous' })).toBeVisible();
  await expect(history.getByRole('columnheader', { name: 'Recovery target' })).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[1]).toContain("measure='invoiced'");
  expect(requests[1]).not.toMatch(/[?&](?:companies|date_from|date_to|\$filter)=/);
  await expect(panel.getByRole('button', { name: 'Roll back invoiced to version 6' })).toBeVisible();
  await expect(panel.getByRole('button', { name: /Roll back paid/ })).toHaveCount(0);
  await expect(panel.getByText(/\$\s?\d|\b(?:USD|EUR|GBP)\s?\d/i)).toHaveCount(0);

  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    const table = history;
    await table.evaluate((element) => { element.scrollLeft = 0; });
    await table.focus();
    await table.press('ArrowRight');
    expect(await table.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
    await page.screenshot({ path: `test-results/snapshots-${width}-light.png` });
  }
  expect(await violations(panel)).toEqual([]);
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  expect(await violations(panel)).toEqual([]);
  await page.screenshot({ path: 'test-results/snapshots-320-dark.png' });
});

test('loading and empty overview stay distinct from zero or invented unpublished rows', async ({ page }) => {
  let release;
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const waiting = new Promise((resolve) => { release = resolve; });
  await page.route(/\/odata\/v4\/snapshots\/overview\(\)/, async (route) => {
    markStarted();
    await waiting;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: [] }) });
  });
  const panel = await openSnapshots(page);
  await expect(panel.getByRole('status')).toHaveText('Loading snapshot overview…');
  await started;
  release();
  await expect(panel.getByRole('status')).toContainText('Not loaded yet');
  await expect(panel.getByRole('status')).toContainText('no published-version rows');
  await expect(panel.getByRole('button', { name: /View versions/ })).toHaveCount(0);
  await expect(panel.getByText('$0')).toHaveCount(0);
});

test('overview and version-history errors can be retried without stale rows', async ({ page }) => {
  let overviewCalls = 0;
  let versionCalls = 0;
  await page.route(/\/odata\/v4\/snapshots\/overview\(\)/, async (route) => {
    overviewCalls += 1;
    if (overviewCalls === 1) {
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic unavailable' } }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: overview }) });
  });
  await page.route(/\/odata\/v4\/snapshots\/versions\(/, async (route) => {
    versionCalls += 1;
    if (versionCalls === 1) {
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic history unavailable' } }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: versions }) });
  });

  const panel = await openSnapshots(page);
  await expect(panel.getByRole('alert')).toContainText('Synthetic unavailable');
  await panel.getByRole('button', { name: 'Retry' }).click();
  await expect(panel.getByRole('row', { name: /invoiced 7/ })).toBeVisible();
  await panel.getByRole('button', { name: 'View versions for invoiced' }).click();
  await expect(panel.getByRole('alert')).toContainText('Synthetic history unavailable');
  await panel.getByRole('button', { name: 'Retry' }).click();
  await expect(panel.getByRole('region', { name: 'invoiced version history table' }).getByRole('row', { name: /7 checked/ })).toBeVisible();
  expect(overviewCalls).toBe(2);
  expect(versionCalls).toBe(2);
});

test('either refresh action reloads overview and history without conflicting live versions', async ({ page }) => {
  let liveVersion = 7;
  let overviewCalls = 0;
  let versionCalls = 0;
  const historyRows = () => [
    { measure: 'invoiced', version: liveVersion, status: 'checked', problem: null, staged_at: '2026-12-10T08:10:00Z', loaded_at: null, is_live: true },
    { measure: 'invoiced', version: liveVersion - 1, status: 'failed', problem: 'Invoiced', staged_at: '2026-12-09T08:10:00Z', loaded_at: null, is_live: false },
  ];
  await page.route(/\/odata\/v4\/snapshots\/overview\(\)/, async (route) => {
    overviewCalls += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      value: [{ measure: 'invoiced', live_version: liveVersion, live_since: `2026-12-${String(liveVersion).padStart(2, '0')}T08:15:00Z` }],
    }) });
  });
  await page.route(/\/odata\/v4\/snapshots\/versions\(/, async (route) => {
    versionCalls += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: historyRows() }) });
  });

  const panel = await openSnapshots(page);
  await panel.getByRole('button', { name: 'View versions for invoiced' }).click();
  let overviewRow = panel.getByRole('row', { name: /invoiced 7/ });
  let versionTable = panel.getByRole('region', { name: 'invoiced version history table' });
  await expect(versionTable.getByRole('row', { name: /7 checked/ })).toContainText('Yes');

  liveVersion = 8;
  await panel.getByRole('button', { name: 'Refresh overview' }).click();
  await expect(panel.getByRole('row', { name: /invoiced 8/ })).toBeVisible();
  versionTable = panel.getByRole('region', { name: 'invoiced version history table' });
  await expect(versionTable.getByRole('row', { name: /8 checked/ })).toContainText('Yes');
  await expect(versionTable.getByRole('row', { name: /7 failed/ })).toContainText('No');

  liveVersion = 9;
  await panel.getByRole('button', { name: 'Refresh history' }).click();
  await expect(panel.getByRole('row', { name: /invoiced 9/ })).toBeVisible();
  versionTable = panel.getByRole('region', { name: 'invoiced version history table' });
  await expect(versionTable.getByRole('row', { name: /9 checked/ })).toContainText('Yes');
  await expect(versionTable.getByRole('row', { name: /8 failed/ })).toContainText('No');
  expect(overviewCalls).toBe(3);
  expect(versionCalls).toBe(3);
  await expect(overviewRow).toHaveCount(0);
});

test('only the confirmed rollback pair is sent; a publication after preflight requires fresh confirmation', async ({ page }) => {
  let live = 7;
  let publishDuringToken = false;
  let tokenRequests = 0;
  const posts = [];
  await page.route(/\/odata\/v4\/snapshots\/overview\(\)$/, (route) => route.fulfill({ json: { value: [
    { ...overview[0], live_version: live, previous_version: live - 1, rollback_targets: [live - 1] },
  ] } }));
  await page.route(/\/odata\/v4\/snapshots\/$/, async (route) => {
    expect(route.request().headers()['x-csrf-token']).toBe('Fetch');
    tokenRequests += 1;
    if (publishDuringToken) live = 9;
    await route.fulfill({ json: {}, headers: { 'x-csrf-token': 'synthetic-token' } });
  });
  await page.route(/\/odata\/v4\/snapshots\/rollbackMeasure$/, async (route) => {
    const req = route.request();
    expect(req.method()).toBe('POST');
    expect(req.headers()['x-csrf-token']).toBe('synthetic-token');
    const pair = req.postDataJSON();
    posts.push(pair);
    if (pair.expected_live_version !== live || pair.expected_target_version !== live - 1) {
      await route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'Version changed' } } });
      return;
    }
    live = pair.expected_target_version;
    await route.fulfill({ status: 204 });
  });

  const panel = await openSnapshots(page);
  const rollback = (target) => panel.getByRole('button', { name: `Roll back invoiced to version ${target}` });
  const dialog = page.getByRole('dialog', { name: 'Confirm rollback for invoiced' });
  const confirm = dialog.getByRole('button', { name: 'Confirm rollback' });
  await rollback(6).click();
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(rollback(6)).toBeFocused();

  await rollback(6).click();
  live = 8;
  await confirm.click();
  await expect(panel.getByRole('alert')).toContainText('No rollback was sent');
  expect(tokenRequests).toBe(0);
  expect(posts).toEqual([]);

  await page.setViewportSize({ width: 320, height: 650 });
  await rollback(7).click();
  await expect(dialog).toContainText('Move the live version from 8 to 7');
  await page.addScriptTag({ content: axe.source });
  expect(await violations(dialog)).toEqual([]);
  publishDuringToken = true;
  await confirm.click();
  await expect(panel.getByRole('alert')).toContainText('The rollback was not applied');
  await expect(dialog).toBeHidden();
  await expect(panel.getByRole('heading', { name: 'Published snapshots' })).toBeFocused();
  expect(posts).toEqual([{ measure: 'invoiced', expected_live_version: 8, expected_target_version: 7 }]);
  await expect(panel.getByRole('row', { name: /invoiced 9 8/ })).toBeVisible();

  publishDuringToken = false;
  await rollback(8).click();
  await confirm.click();
  await expect(panel.getByRole('status').filter({ hasText: /rolled back invoiced/ })).toContainText('from version 9 to 8');
  expect(posts).toHaveLength(2);
  expect(posts[1]).toEqual({ measure: 'invoiced', expected_live_version: 9, expected_target_version: 8 });
  await expect(panel.getByRole('row', { name: /invoiced 8 7/ })).toBeVisible();
});
