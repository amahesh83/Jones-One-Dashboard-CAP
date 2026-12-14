import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const settings = [
  {
    name: 'timing.overdue_tolerance_days', group: 'Delivery timing',
    label: 'Days a delivery may be late before it counts as overdue',
    help: 'A delivery is overdue only when it is later than this many whole days. Equal is not overdue. 0 to 30.',
    value: '5', default_value: '3', is_default: false, changed_by: 'PRIVATE-SYNTHETIC-CHANGED-BY', changed_at: '2026-12-01T09:00:00Z',
  },
  {
    name: 'committed.categories', group: 'Committed', label: 'Order types that count as committed',
    help: 'Purchase orders always make sense here; scheduling agreements can be added.',
    value: '["PO"]', default_value: '["PO"]', is_default: true, changed_by: 'PRIVATE-SYNTHETIC-CHANGED-BY', changed_at: null,
  },
];

async function mockSettings(page, { response = { value: settings }, failOnce = false } = {}) {
  const requests = [];
  let failed = false;
  await page.route(/\/odata\/v4\/settings\/list\(\)$/, async (route) => {
    requests.push(route.request().url());
    if (failOnce && !failed) {
      failed = true;
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic settings service unavailable' } }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(response) });
  });
  return requests;
}

async function openAdminSettings(page, dates = false) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  if (dates) {
    await page.getByLabel('Posted from').fill('2026-01-01');
    await page.getByLabel('Posted to').fill('2026-01-31');
  }
  await page.getByRole('button', { name: 'Show' }).click();
  await page.getByRole('navigation', { name: 'Registered reports' }).getByRole('button', { name: 'Admin Settings', exact: true }).click();
  return page.getByRole('region', { name: 'Admin Settings catalogue' });
}

async function violations(panel) {
  return panel.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) }));
  });
}

test('catalogue shows returned setting groups and exact current/default values without write affordances', async ({ page }) => {
  const requests = await mockSettings(page);
  const panel = await openAdminSettings(page, true);
  await expect(panel.getByText('Admin-only settings · read-only')).toBeVisible();
  await expect(panel.getByText(/Dashboard company and posting-date selections do not filter/)).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Delivery timing' })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Delivery timing' })).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Committed', exact: true })).toBeVisible();

  const changed = panel.locator('.admin-setting-card').filter({ hasText: 'timing.overdue_tolerance_days' });
  await expect(changed.getByRole('heading', { name: 'Days a delivery may be late before it counts as overdue' })).toBeVisible();
  await expect(changed.getByText('A delivery is overdue only when it is later than this many whole days. Equal is not overdue. 0 to 30.')).toBeVisible();
  await expect(changed.getByText('5', { exact: true })).toBeVisible();
  await expect(changed.getByText('3', { exact: true })).toBeVisible();
  await expect(changed.getByText('Changed', { exact: true })).toBeVisible();
  await expect(changed.getByText('2026-12-01T09:00:00Z')).toBeVisible();

  const defaulted = panel.locator('.admin-setting-card').filter({ hasText: 'committed.categories' });
  await expect(defaulted.getByText('["PO"]', { exact: true })).toHaveCount(2);
  await expect(defaulted.getByText('Using default', { exact: true })).toBeVisible();
  await expect(defaulted.getByText('Not available', { exact: true })).toBeVisible();
  await expect(panel.getByText('PRIVATE-SYNTHETIC-CHANGED-BY')).toHaveCount(0);
  await expect(panel.locator('form, input, select, textarea')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /\b(?:set|reset|save|apply|update)\b/i })).toHaveCount(0);

  expect(requests).toHaveLength(1);
  expect(new URL(requests[0]).pathname).toBe('/odata/v4/settings/list()');
  expect(new URL(requests[0]).search).toBe('');

  const refresh = panel.getByRole('button', { name: 'Refresh settings' });
  let releaseRefresh;
  let markRefreshStarted;
  const refreshStarted = new Promise((resolve) => { markRefreshStarted = resolve; });
  const refreshWaiting = new Promise((resolve) => { releaseRefresh = resolve; });
  await page.unroute(/\/odata\/v4\/settings\/list\(\)$/);
  await page.route(/\/odata\/v4\/settings\/list\(\)$/, async (route) => {
    requests.push(route.request().url());
    markRefreshStarted();
    await refreshWaiting;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: settings }) });
  });
  await refresh.focus();
  await page.keyboard.press('Enter');
  await refreshStarted;
  await expect(panel.getByRole('status')).toHaveText('Loading settings…');
  await expect(refresh).toBeFocused();
  releaseRefresh();
  await expect(panel.locator('.admin-setting-card')).toHaveCount(2);
  await expect(refresh).toBeFocused();
  expect(requests).toHaveLength(2);

  await page.addScriptTag({ content: axe.source });
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await panel.evaluate((element) => element.ownerDocument.documentElement.scrollWidth <= element.ownerDocument.documentElement.clientWidth)).toBe(true);
      expect(await violations(panel)).toEqual([]);
      await page.screenshot({ path: `test-results/admin-settings-${theme}-${width}.png`, fullPage: true });
    }
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to light theme' }).click();
  }
});

test('loading and empty responses do not invent setting rows or values', async ({ page }) => {
  let release;
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const waiting = new Promise((resolve) => { release = resolve; });
  await page.route(/\/odata\/v4\/settings\/list\(\)$/, async (route) => {
    markStarted();
    await waiting;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: [] }) });
  });
  const panel = await openAdminSettings(page);
  await expect(panel.getByRole('status')).toHaveText('Loading settings…');
  await started;
  release();
  await expect(panel.getByRole('status')).toContainText('No settings were returned');
  await expect(panel.getByRole('status')).toContainText('unknown');
  await expect(panel.getByText('$0')).toHaveCount(0);
  await expect(panel.locator('.admin-setting-card')).toHaveCount(0);
});

test('ordinary service errors show retry and recover without write requests', async ({ page }) => {
  const requests = await mockSettings(page, { failOnce: true });
  const settingsRequests = [];
  page.on('request', (request) => {
    if (request.url().includes('/odata/v4/settings/')) settingsRequests.push(request.url());
  });
  const panel = await openAdminSettings(page);
  await expect(panel.getByRole('alert')).toContainText('Synthetic settings service unavailable');
  await panel.getByRole('button', { name: 'Retry' }).click();
  await expect(panel.locator('.admin-setting-card')).toHaveCount(2);
  expect(requests).toHaveLength(2);
  expect(settingsRequests.every((url) => url.includes('/list()'))).toBe(true);
});
