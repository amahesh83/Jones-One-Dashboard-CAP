import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const feeds = [
  {
    table: 'EKKO', sap_name: 'EKKO', status: 'loaded', loads: 3, last_load_id: 'load-100',
    last_source: 'sap', last_loaded_at: '2026-12-10T11:15:00Z', rows_in_last_load: 1250,
    last_good_at: '2026-12-09T09:30:00Z', raw_row_contents: 'RAW-CONTENT-SHOULD-NEVER-RENDER',
  },
  {
    table: 'SAPPCE_TDPC01', sap_name: '/SAPPCE/TDPC01', status: 'synthetic only', loads: 2,
    last_load_id: 'load-101', last_source: 'synthetic', last_loaded_at: '2026-12-11T08:00:00Z',
    rows_in_last_load: 17, last_good_at: null,
  },
  {
    table: 'MSEG', sap_name: 'MSEG', status: 'not loaded', loads: 0, last_load_id: null,
    last_source: null, last_loaded_at: null, rows_in_last_load: null, last_good_at: null,
  },
];

async function mockFeeds(page, { response = { value: feeds }, failOnce = false } = {}) {
  const requests = [];
  let failed = false;
  await page.route(/\/odata\/v4\/feeds\/feeds\(\)/, async (route) => {
    requests.push(route.request().url());
    if (failOnce && !failed) {
      failed = true;
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic service unavailable' } }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(response) });
  });
  return requests;
}

const ADMIN_ROLES = ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'];

async function mockMyAccess(page, roles = ADMIN_ROLES) {
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ roles }),
  }));
}

async function openFeeds(page) {
  await mockMyAccess(page);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('tab', { name: 'Data catalogue' }).click();
  await expect(page.getByRole('tab', { name: 'Data catalogue' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('region', { name: 'Data Feeds catalogue' })).toBeVisible();
}

async function violations(panel) {
  return panel.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) }));
  });
}

test('catalogue shows metadata only, truthful statuses, searchable fields, and keyboard access', async ({ page }) => {
  const requests = await mockFeeds(page);
  await openFeeds(page);
  await expect(page.getByRole('heading', { name: 'Data Feeds', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  const adminSections = page.getByRole('navigation', { name: 'Admin sections' });
  await expect(adminSections.getByRole('button', { name: 'Data Feeds', exact: true })).toHaveAttribute('aria-current', 'page');
  const panel = page.getByRole('region', { name: 'Data Feeds catalogue' });
  await expect(panel.getByRole('columnheader', { name: 'Stored table' })).toBeVisible();
  await expect(panel.getByRole('row', { name: /SAPPCE_TDPC01 \/SAPPCE\/TDPC01 Synthetic only/ })).toBeVisible();
  const tablePanel = panel.getByRole('region', { name: 'Data feed catalogue table' });
  await expect(tablePanel.getByText('Loaded from a real load')).toBeVisible();
  await expect(tablePanel.getByRole('row', { name: /EKKO EKKO Loaded from a real load 3 load-100 sap 2026-12-10T11:15:00Z 1250 2026-12-09T09:30:00Z/ })).toBeVisible();
  await expect(tablePanel.getByText('Synthetic only')).toBeVisible();
  await expect(tablePanel.getByText('Not loaded')).toBeVisible();
  await expect(panel.getByRole('row', { name: /MSEG MSEG Not loaded 0 Not available/ })).toBeVisible();
  await expect(panel.getByText('1250')).toBeVisible();
  await expect(panel.getByText('2026-12-09T09:30:00Z')).toBeVisible();
  await expect(panel.getByText(/checked version means its control totals matched/)).toBeVisible();
  await expect(panel.getByText(/Status reflects the newest load containing rows/)).toBeVisible();
  await expect(panel.getByText(/dashboard company and date selections do not filter/)).toBeVisible();
  await expect(panel.getByText(/approved, planned or prohibited/)).toBeVisible();
  await expect(panel.getByText('RAW-CONTENT-SHOULD-NEVER-RENDER')).toHaveCount(0);
  await expect(panel.getByText(/company scope|posting date/i)).toHaveCount(0);
  expect(requests).toHaveLength(1);
  const requestUrl = new URL(requests[0]);
  expect(requestUrl.pathname).toMatch(/\/odata\/v4\/feeds\/feeds\(\)$/);
  expect(requestUrl.search).toBe('');

  const search = panel.getByRole('searchbox', { name: /Search stored name/ });
  for (const phrase of ['Loaded from a real load', 'real load']) {
    await search.fill(phrase);
    await expect(panel.getByRole('row')).toHaveCount(2);
    await expect(panel.getByRole('row', { name: /EKKO/ })).toBeVisible();
  }
  await search.fill('TDPC01');
  await expect(panel.getByRole('row')).toHaveCount(2);
  await expect(panel.getByRole('row', { name: /SAPPCE_TDPC01/ })).toBeVisible();
  await search.fill('load-100');
  await expect(panel.getByRole('row')).toHaveCount(2);
  await expect(panel.getByRole('row', { name: /EKKO/ })).toBeVisible();
  await search.fill('1250');
  await expect(panel.getByRole('row')).toHaveCount(2);
  await expect(panel.getByRole('row', { name: /EKKO/ })).toBeVisible();
  await search.fill('');
  const status = panel.getByLabel('Load status');
  await status.selectOption('not loaded');
  await expect(panel.getByRole('row')).toHaveCount(2);
  await expect(panel.getByRole('row', { name: /MSEG/ })).toBeVisible();
  await status.selectOption('all');
  await status.focus();
  await page.keyboard.press('Shift+Tab');
  expect(await search.evaluate((element) => element === element.ownerDocument.activeElement)).toBe(true);
  await page.keyboard.press('Tab');
  expect(await status.evaluate((element) => element === element.ownerDocument.activeElement)).toBe(true);

  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
  const table = tablePanel;
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await table.evaluate((element) => { element.scrollLeft = 0; });
    await table.focus();
    await table.press('ArrowRight');
    expect(await table.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
    await expect(panel.getByRole('columnheader', { name: 'Last load in a checked version' })).toBeAttached();
    await page.screenshot({ path: `test-results/data-feeds-${width}-light.png` });
  }
  expect(await violations(panel)).toEqual([]);
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  expect(await violations(panel)).toEqual([]);
  await page.screenshot({ path: 'test-results/data-feeds-320-dark.png' });
});

test('loading and empty catalogue states do not fabricate table availability or zero counts', async ({ page }) => {
  let release;
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const waiting = new Promise((resolve) => { release = resolve; });
  await page.route(/\/odata\/v4\/feeds\/feeds\(\)/, async (route) => {
    markStarted();
    await waiting;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: [] }) });
  });
  await mockMyAccess(page);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('tab', { name: 'Data catalogue' }).click();
  const panel = page.getByRole('region', { name: 'Data Feeds catalogue' });
  await expect(panel.getByRole('status')).toHaveText('Loading feed catalogue…');
  await started;
  release();
  await expect(panel.getByRole('status')).toContainText('No feed catalogue entries were returned');
  await expect(panel.getByRole('status')).toContainText('unknown');
  await expect(panel.getByText('$0')).toHaveCount(0);
});

test('load errors have a retry action and recover cleanly', async ({ page }) => {
  const requests = await mockFeeds(page, { failOnce: true });
  await openFeeds(page);
  const panel = page.getByRole('region', { name: 'Data Feeds catalogue' });
  await expect(panel.getByRole('alert')).toContainText('could not be loaded');
  await panel.getByRole('button', { name: 'Retry' }).click();
  await expect(panel.getByRole('row', { name: /EKKO/ })).toBeVisible();
  expect(requests).toHaveLength(2);
});
