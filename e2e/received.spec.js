import { expect, test } from '@playwright/test';
import axe from 'axe-core';

async function violations(panel) {
  return panel.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, help, nodes }) => ({
      id, impact, help, targets: nodes.map((node) => node.target),
    }));
  });
}

function event(index = 0) {
  return {
    version: 7,
    company_code: 'S001',
    document_key: String(4500000000 + index),
    line_key: '00010',
    year_key: '2025',
    receipt_key: String(5100000000 + index),
    receipt_line: '000001',
    account_assignment: '00',
    posting_date: '2025-01-15',
    amount_document: index === 0 ? '125.000000' : '-0.010000',
    currency_document: 'EUR',
    amount_local: index === 0 ? '137.500000' : '-0.011000',
    currency_local: 'USD',
    company_name: 'Synthetic company name must stay hidden',
  };
}

function createEvents(count) {
  return Array.from({ length: count }, (_, index) => event(index));
}

async function mockReceived(page, { rows = createEvents(1), failNextPageOnce = false, failExportOnce = false } = {}) {
  const requests = [];
  let nextPageFailed = false;
  let exportFailed = false;
  await page.route(/\/odata\/v4\/received\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    requests.push({ path, search: url.searchParams });
    if (path.endsWith('/Events')) {
      const skip = Number(url.searchParams.get('$skip') ?? 0);
      const expected = url.searchParams.get('expected_version');
      if (failNextPageOnce && !nextPageFailed && skip > 0 && expected === '7') {
        nextPageFailed = true;
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published version changed' } }) });
        return;
      }
      const top = Number(url.searchParams.get('$top') ?? 200);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: rows.slice(skip, skip + top) }) });
      return;
    }
    if (path.includes('/exportEvents(')) {
      if (failExportOnce && !exportFailed) {
        exportFailed = true;
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published version changed' } }) });
        return;
      }
      const xlsx = path.includes("format='xlsx'");
      await route.fulfill({ status: 200, contentType: xlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv', body: 'synthetic received export' });
      return;
    }
    await route.continue();
  });
  return requests;
}

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function openReceived(page, { dates = true } = {}) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  if (dates) {
    await page.getByLabel('Posted from').fill('2025-01-01');
    await page.getByLabel('Posted to').fill('2025-01-31');
  }
  await page.getByRole('button', { name: 'Show' }).click();
  await page.evaluate(() => { globalThis.location.hash = '#/report/received'; });
  await expect(page.getByRole('region', { name: 'Received report' })).toBeVisible();
}

test('Received lists exact synthetic event rows, pins later pages and exports the visible scope', async ({ page }) => {
  const requests = await mockReceived(page, { rows: createEvents(201) });
  await openReceived(page);
  const panel = page.getByRole('region', { name: 'Received report' });
  await expect(panel.getByText('Applied scope: S001 · posting date 2025-01-01 to 2025-01-31')).toBeVisible();
  await expect(panel.getByText('Data version 7')).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 2025-01-15 4500000000 00010 2025 5100000000 000001 00 125.000000 EUR 137.500000 USD' })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 2025-01-15 4500000200 00010 2025 5100000200 000001 00 -0.010000 EUR -0.011000 USD' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'More events' })).toBeVisible();
  await expect(panel.getByText('Synthetic company name must stay hidden')).toHaveCount(0);
  await expect(panel.getByText(/total/i)).toHaveCount(0);

  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
  await page.screenshot({ path: 'test-results/received-report-desktop.png' });

  const listRequests = requests.filter(({ path }) => path.endsWith('/Events'));
  expect(listRequests).toHaveLength(1);
  expect(listRequests[0].search.get('companies')).toBe('S001');
  expect(listRequests[0].search.get('$filter')).toBe('posting_date ge 2025-01-01 and posting_date le 2025-01-31');
  expect(listRequests[0].search.get('$select')).not.toContain('company_name');
  expect(listRequests[0].search.has('expected_version')).toBe(false);
  await panel.getByRole('button', { name: 'More events' }).click();
  await expect(panel.getByRole('row', { name: 'S001 2025-01-15 4500000200 00010 2025 5100000200 000001 00 -0.010000 EUR -0.011000 USD' })).toBeVisible();
  const laterPages = requests.filter(({ path }) => path.endsWith('/Events'));
  expect(laterPages).toHaveLength(2);
  expect(laterPages[1].search.get('$skip')).toBe('200');
  expect(laterPages[1].search.get('expected_version')).toBe('7');

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const dimensions = await panel.evaluate((element) => ({ width: element.clientWidth, scrollWidth: element.scrollWidth }));
    expect(dimensions.scrollWidth, `Received page at ${width}px`).toBeLessThanOrEqual(dimensions.width);
    const table = panel.getByRole('region', { name: 'Received events table' });
    expect(await table.evaluate((element) => element.scrollWidth)).toBeGreaterThan(await table.evaluate((element) => element.clientWidth));
    await table.evaluate((element) => { element.scrollLeft = 0; });
    await table.focus();
    await table.press('ArrowRight');
    expect(await table.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
    for (let step = 0; step < 20; step += 1) await table.press('ArrowRight');
    const end = await table.evaluate((element) => element.scrollLeft + element.clientWidth);
    expect(end).toBeGreaterThanOrEqual(await table.evaluate((element) => element.scrollWidth));
    await expect(panel.getByRole('columnheader', { name: 'Local currency' })).toBeAttached();
  }

  expect(await violations(panel)).toEqual([]);
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  expect(await violations(panel)).toEqual([]);

  for (const [name, filename] of [['Export CSV', 'jod_received_v7.csv'], ['Export Excel', 'jod_received_v7.xlsx']]) {
    const download = page.waitForEvent('download');
    await panel.getByRole('button', { name }).click();
    expect((await download).suggestedFilename()).toBe(filename);
  }
  const exports = requests.filter(({ path }) => path.includes('/exportEvents('));
  expect(exports).toHaveLength(2);
  for (const { path } of exports) {
    expect(path).toContain("companies='S001'");
    expect(path).toContain('date_from=2025-01-01');
    expect(path).toContain('date_to=2025-01-31');
    expect(path).toContain('expected_version=7');
    expect(path).toMatch(/format='(?:csv|xlsx)'/);
  }
});

test('an empty Events response stays unknown and has no versioned export', async ({ page }) => {
  await mockReceived(page, { rows: [] });
  await openReceived(page);
  const panel = page.getByRole('region', { name: 'Received report' });
  await expect(panel.getByText('No receipt events were returned for this scope. This does not establish that the received total is zero.')).toBeVisible();
  await expect(panel.getByText('No event version was returned for this scope.')).toBeVisible();
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  await expect(panel.getByText('$0')).toHaveCount(0);
});

test('Received works without a date range and keeps the export dates paired', async ({ page }) => {
  const requests = await mockReceived(page, { rows: createEvents(1) });
  await openReceived(page, { dates: false });
  const panel = page.getByRole('region', { name: 'Received report' });
  await expect(panel.getByText('Applied scope: S001 · posting date all posting dates')).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 2025-01-15 4500000000 00010 2025 5100000000 000001 00 125.000000 EUR 137.500000 USD' })).toBeVisible();
  const read = requests.find(({ path }) => path.endsWith('/Events'));
  expect(read.search.has('$filter')).toBe(false);
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Export CSV' }).click();
  expect((await download).suggestedFilename()).toBe('jod_received_v7.csv');
  const exported = requests.find(({ path }) => path.includes('/exportEvents('));
  expect(exported.path).toContain("companies='S001'");
  expect(exported.path).not.toContain('date_from=');
  expect(exported.path).not.toContain('date_to=');
  expect(exported.path).toContain('expected_version=7');
});

test('a version change during pagination or export withholds the prior Received rows', async ({ page }) => {
  await mockReceived(page, { rows: createEvents(201), failNextPageOnce: true });
  await openReceived(page);
  const panel = page.getByRole('region', { name: 'Received report' });
  await expect(panel.getByText('Data version 7')).toBeVisible();
  await panel.getByRole('button', { name: 'More events' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous values are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Refresh report' }).click();
  await expect(panel.getByText('Data version 7')).toBeVisible();

  await page.unroute(/\/odata\/v4\/received\//);
  await mockReceived(page, { rows: createEvents(1), failExportOnce: true });
  const downloadButton = panel.getByRole('button', { name: 'Export CSV' });
  await downloadButton.click();
  await expect(panel.getByRole('alert')).toContainText('Previous values are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
});
