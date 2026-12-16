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

function currencyAt(index) {
  if (index === 0) return 'BHD';
  if (index === 1) return 'JPY';
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const value = index - 2;
  return `${letters[Math.floor(value / 676)]}${letters[Math.floor(value / 26) % 26]}${letters[value % 26]}`;
}

function group(index = 0) {
  return {
    version: 8,
    company_code: 'S001',
    category: 'PO',
    basis: index === 1 ? 'LOCAL' : 'DOCUMENT',
    currency: currencyAt(index),
    open_commitment: index === 0 ? '90.125000' : index === 1 ? '12500.000000' : `${index}.000000`,
    line_count: index === 0 ? 9 : index === 1 ? 10 : 1,
    company_name: 'Synthetic company name must stay hidden',
  };
}

function createGroups(count) {
  return Array.from({ length: count }, (_, index) => group(index));
}

async function mockOpenCommitment(page, { groups = createGroups(1), failNextPageOnce = false, failExportOnce = false } = {}) {
  const requests = [];
  let nextPageFailed = false;
  let exportFailed = false;
  await page.route(/\/odata\/v4\/open-commitment\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    requests.push({ path, search: url.searchParams });
    if (path.endsWith('/Groups')) {
      const skip = Number(url.searchParams.get('$skip') ?? 0);
      const expected = url.searchParams.get('expected_version');
      if (failNextPageOnce && !nextPageFailed && skip > 0 && expected === '8') {
        nextPageFailed = true;
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published version changed' } }) });
        return;
      }
      const top = Number(url.searchParams.get('$top') ?? 200);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: groups.slice(skip, skip + top) }) });
      return;
    }
    if (path.includes('/exportGroups(')) {
      if (failExportOnce && !exportFailed) {
        exportFailed = true;
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published version changed' } }) });
        return;
      }
      const xlsx = path.includes("format='xlsx'");
      await route.fulfill({ status: 200, contentType: xlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv', body: 'synthetic Open Commitment export' });
      return;
    }
    await route.continue();
  });
  return requests;
}

async function openReport(page, { dates = true } = {}) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  if (dates) {
    await page.getByLabel('Posted from').fill('2025-01-01');
    await page.getByLabel('Posted to').fill('2025-12-31');
  }
  await page.getByRole('button', { name: 'Show' }).click();
  await page.evaluate(() => { globalThis.location.hash = '#/report/open-commitment'; });
  await expect(page.getByRole('region', { name: 'Open Commitment report' })).toBeVisible();
}

test('Open Commitment shows exact grouped values, pages on demand and pins exports to the version', async ({ page }) => {
  const requests = await mockOpenCommitment(page, { groups: createGroups(201) });
  await openReport(page);
  const panel = page.getByRole('region', { name: 'Open Commitment report' });
  await expect(panel.getByText('Applied company scope: S001')).toBeVisible();
  await expect(panel.getByText('The global dashboard date range does not filter these groups.')).toBeVisible();
  await expect(panel.getByText('Data version 8')).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 PO DOCUMENT BHD 90.125000 9' })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 PO LOCAL JPY 12500.000000 10' })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 PO DOCUMENT AHQ 200.000000 1' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'More groups' })).toBeVisible();
  await expect(panel.getByText('Synthetic company name must stay hidden')).toHaveCount(0);

  const firstPage = requests.filter(({ path }) => path.endsWith('/Groups'));
  expect(firstPage).toHaveLength(1);
  expect(firstPage[0].search.get('companies')).toBe('S001');
  expect(firstPage[0].search.get('$select')).not.toContain('company_name');
  expect(firstPage[0].search.has('$filter')).toBe(false);
  expect(firstPage[0].search.has('expected_version')).toBe(false);

  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
  await page.screenshot({ path: 'test-results/open-commitment-report-desktop.png' });

  await panel.getByRole('button', { name: 'More groups' }).click();
  await expect(panel.getByRole('row', { name: 'S001 PO DOCUMENT AHQ 200.000000 1' })).toBeVisible();
  const pages = requests.filter(({ path }) => path.endsWith('/Groups'));
  expect(pages).toHaveLength(2);
  expect(pages[1].search.get('$skip')).toBe('200');
  expect(pages[1].search.get('expected_version')).toBe('8');

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const dimensions = await panel.evaluate((element) => ({ width: element.clientWidth, scrollWidth: element.scrollWidth }));
    expect(dimensions.scrollWidth, `Open Commitment page at ${width}px`).toBeLessThanOrEqual(dimensions.width);
    const table = panel.getByRole('region', { name: 'Open Commitment groups table' });
    expect(await table.evaluate((element) => element.scrollWidth)).toBeGreaterThan(await table.evaluate((element) => element.clientWidth));
    await table.evaluate((element) => { element.scrollLeft = 0; });
    await table.focus();
    await table.press('ArrowRight');
    expect(await table.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
    for (let step = 0; step < 10; step += 1) await table.press('ArrowRight');
    expect(await table.evaluate((element) => element.scrollLeft + element.clientWidth))
      .toBeGreaterThanOrEqual(await table.evaluate((element) => element.scrollWidth));
    await expect(panel.getByRole('columnheader', { name: 'Lines' })).toBeAttached();
  }
  expect(await violations(panel)).toEqual([]);
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  expect(await violations(panel)).toEqual([]);

  for (const [name, filename] of [['Export CSV', 'jod_open-commitment_v8.csv'], ['Export Excel', 'jod_open-commitment_v8.xlsx']]) {
    const download = page.waitForEvent('download');
    await panel.getByRole('button', { name }).click();
    expect((await download).suggestedFilename()).toBe(filename);
  }
  const exports = requests.filter(({ path }) => path.includes('/exportGroups('));
  expect(exports).toHaveLength(2);
  for (const { path } of exports) {
    expect(path).toContain("companies='S001'");
    expect(path).toContain('expected_version=8');
    expect(path).toMatch(/format='(?:csv|xlsx)'/);
    expect(path).not.toContain('date_from=');
    expect(path).not.toContain('date_to=');
  }
});

test('Open Commitment works without dashboard dates and does not imply an empty total', async ({ page }) => {
  const requests = await mockOpenCommitment(page, { groups: [] });
  await openReport(page, { dates: false });
  const panel = page.getByRole('region', { name: 'Open Commitment report' });
  await expect(panel.getByText('The global dashboard date range does not filter these groups.')).toBeVisible();
  await expect(panel.getByText('No Open Commitment groups were returned for this company scope.')).toBeVisible();
  await expect(panel.getByText('No group version was returned for this scope.')).toBeVisible();
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  const read = requests.find(({ path }) => path.endsWith('/Groups'));
  expect(read.search.get('companies')).toBe('S001');
  expect(read.search.has('$filter')).toBe(false);
});

test('a version change during paging or export withholds prior Open Commitment groups', async ({ page }) => {
  await mockOpenCommitment(page, { groups: createGroups(201), failNextPageOnce: true });
  await openReport(page);
  const panel = page.getByRole('region', { name: 'Open Commitment report' });
  await expect(panel.getByText('Data version 8')).toBeVisible();
  await panel.getByRole('button', { name: 'More groups' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous values are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Refresh report' }).click();
  await expect(panel.getByText('Data version 8')).toBeVisible();

  await page.unroute(/\/odata\/v4\/open-commitment\//);
  await mockOpenCommitment(page, { groups: createGroups(1), failExportOnce: true });
  await panel.getByRole('button', { name: 'Export CSV' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous values are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
});
