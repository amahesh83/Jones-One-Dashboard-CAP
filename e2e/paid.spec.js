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

function paidRow(index = 0) {
  const samples = [
    ['2026-01', 'VENDOR_PAYMENT', 'DOCUMENT', 'BHD', '110.000000'],
    ['2026-01', 'NON_CASH_21', 'DOCUMENT', 'BHD', '0.000000'],
    ['2026-02', 'VENDOR_PAYMENT', 'DOCUMENT', 'BHD', '-110.000000'],
    ['2026-02', 'DOWN_PAYMENT', 'DOCUMENT', 'BHD', '44.000000'],
    ['2026-02', 'UNCLASSIFIED', 'DOCUMENT', 'BHD', '200.000000'],
    ['2026-01', 'VENDOR_PAYMENT', 'LOCAL', 'JPY', '1100.000000'],
  ];
  const [month, entry_class, basis, currency, amount] = samples[index] ?? [
    index % 2 ? '2026-02' : '2026-01', 'VENDOR_PAYMENT', 'DOCUMENT', 'BHD', `${index}.000000`,
  ];
  return {
    version: 9,
    company_code: 'S001',
    month,
    entry_class,
    basis,
    currency,
    source_year: '2026',
    payment_key: String(1500000001 + index),
    line_key: String((index % 999) + 1).padStart(3, '0'),
    event_key: String(5100000001 + index),
    amount,
    company_name: 'Synthetic company name must stay hidden',
  };
}

function createPaidRows(count) {
  return Array.from({ length: count }, (_, index) => paidRow(index));
}

async function mockPaid(page, { rows = createPaidRows(1), failNextPageOnce = false, failExportOnce = false, holdNextPage = false } = {}) {
  const requests = [];
  let nextPageFailed = false;
  let exportFailed = false;
  let startNextPage;
  const nextPageStarted = new Promise((resolve) => { startNextPage = resolve; });
  let releaseNextPage;
  const nextPageGate = new Promise((resolve) => { releaseNextPage = resolve; });
  await page.route(/\/odata\/v4\/paid\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    requests.push({ path, search: url.searchParams });
    if (path.endsWith('/Lines')) {
      const skip = Number(url.searchParams.get('$skip') ?? 0);
      const expected = url.searchParams.get('expected_version');
      if (skip > 0 && holdNextPage) {
        startNextPage();
        await nextPageGate;
        try {
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: rows.slice(skip, skip + 200) }) });
        } catch { /* Navigation aborted the in-flight browser request. */ }
        return;
      }
      if (failNextPageOnce && !nextPageFailed && skip > 0 && expected === '9') {
        nextPageFailed = true;
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published version changed' } }) });
        return;
      }
      const top = Number(url.searchParams.get('$top') ?? 200);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: rows.slice(skip, skip + top) }) });
      return;
    }
    if (path.includes('/exportLines(')) {
      if (failExportOnce && !exportFailed) {
        exportFailed = true;
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published version changed' } }) });
        return;
      }
      const xlsx = path.includes("format='xlsx'");
      await route.fulfill({ status: 200, contentType: xlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv', body: 'synthetic Paid export' });
      return;
    }
    await route.continue();
  });
  return { requests, nextPageStarted, releaseNextPage };
}

async function openPaid(page, { dates = true } = {}) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  if (dates) {
    await page.getByLabel('Posted from').fill('2026-01-15');
    await page.getByLabel('Posted to').fill('2026-02-20');
  }
  await page.getByRole('button', { name: 'Show' }).click();
  await page.evaluate(() => { globalThis.location.hash = '#/report/paid'; });
  await expect(page.getByRole('region', { name: 'Paid report' })).toBeVisible();
}

test('Paid keeps exact event classes and currencies, applies month scope, pages and exports by shown version', async ({ page }) => {
  const { requests } = await mockPaid(page, { rows: createPaidRows(201) });
  await openPaid(page);
  const panel = page.getByRole('region', { name: 'Paid report' });
  await expect(panel.getByText('Applied company scope: S001')).toBeVisible();
  await expect(panel.getByText('Applied month scope: 2026-01 through 2026-02')).toBeVisible();
  await expect(panel.getByText('Data version 9')).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 2026-01 VENDOR_PAYMENT DOCUMENT BHD 2026 1500000001 001 5100000001 110.000000' })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 2026-01 NON_CASH_21 DOCUMENT BHD 2026 1500000002 002 5100000002 0.000000' })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 2026-02 VENDOR_PAYMENT DOCUMENT BHD 2026 1500000003 003 5100000003 -110.000000' })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 2026-02 DOWN_PAYMENT DOCUMENT BHD 2026 1500000004 004 5100000004 44.000000' })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 2026-01 VENDOR_PAYMENT LOCAL JPY 2026 1500000006 006 5100000006 1100.000000' })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 2026-02 VENDOR_PAYMENT DOCUMENT BHD 2026 1500000201 201 5100000201 200.000000' })).toHaveCount(0);
  await expect(panel.getByText('Synthetic company name must stay hidden')).toHaveCount(0);
  await expect(panel.getByText(/PAID_NET/)).toHaveCount(0);

  const firstPage = requests.filter(({ path }) => path.endsWith('/Lines'));
  expect(firstPage).toHaveLength(1);
  expect(firstPage[0].search.get('companies')).toBe('S001');
  expect(firstPage[0].search.get('$filter')).toBe("month ge '2026-01' and month le '2026-02'");
  expect(firstPage[0].search.get('$select')).not.toContain('company_name');
  expect(firstPage[0].search.has('expected_version')).toBe(false);

  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
  await page.screenshot({ path: 'test-results/paid-report-desktop.png' });
  await panel.getByRole('button', { name: 'More rows' }).click();
  await expect(panel.getByRole('row', { name: 'S001 2026-01 VENDOR_PAYMENT DOCUMENT BHD 2026 1500000201 201 5100000201 200.000000' })).toBeVisible();
  const pages = requests.filter(({ path }) => path.endsWith('/Lines'));
  expect(pages).toHaveLength(2);
  expect(pages[1].search.get('$skip')).toBe('200');
  expect(pages[1].search.get('expected_version')).toBe('9');

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const dimensions = await panel.evaluate((element) => ({ width: element.clientWidth, scrollWidth: element.scrollWidth }));
    expect(dimensions.scrollWidth, `Paid page at ${width}px`).toBeLessThanOrEqual(dimensions.width);
    const table = panel.getByRole('region', { name: 'Paid rows table' });
    expect(await table.evaluate((element) => element.scrollWidth)).toBeGreaterThan(await table.evaluate((element) => element.clientWidth));
    await table.evaluate((element) => { element.scrollLeft = 0; });
    await table.focus();
    await table.press('ArrowRight');
    expect(await table.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
    for (let step = 0; step < 20; step += 1) await table.press('ArrowRight');
    expect(await table.evaluate((element) => element.scrollLeft + element.clientWidth))
      .toBeGreaterThanOrEqual(await table.evaluate((element) => element.scrollWidth));
    await expect(panel.getByRole('columnheader', { name: 'Amount' })).toBeAttached();
  }
  expect(await violations(panel)).toEqual([]);
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  expect(await violations(panel)).toEqual([]);

  for (const [name, filename] of [['Export CSV', 'jod_paid_v9.csv'], ['Export Excel', 'jod_paid_v9.xlsx']]) {
    const download = page.waitForEvent('download');
    await panel.getByRole('button', { name }).click();
    expect((await download).suggestedFilename()).toBe(filename);
  }
  const exports = requests.filter(({ path }) => path.includes('/exportLines('));
  expect(exports).toHaveLength(2);
  for (const { path } of exports) {
    expect(path).toContain("companies='S001'");
    expect(path).toContain("date_from='2026-01'");
    expect(path).toContain("date_to='2026-02'");
    expect(path).toContain('expected_version=9');
    expect(path).toMatch(/format='(?:csv|xlsx)'/);
  }
});

test('Paid shows all months only when no date range is selected and does not invent an export period', async ({ page }) => {
  const { requests } = await mockPaid(page, { rows: createPaidRows(1) });
  await openPaid(page, { dates: false });
  const panel = page.getByRole('region', { name: 'Paid report' });
  await expect(panel.getByText('Applied month scope: All available months (no dashboard date range selected)')).toBeVisible();
  await expect(panel.getByText('Select a dashboard date range to enable month-scoped CSV and Excel exports.')).toBeVisible();
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  const read = requests.find(({ path }) => path.endsWith('/Lines'));
  expect(read.search.get('companies')).toBe('S001');
  expect(read.search.has('$filter')).toBe(false);
});

test('an empty Paid response is distinct from an observed zero-valued row', async ({ page }) => {
  const { requests } = await mockPaid(page, { rows: [] });
  await openPaid(page);
  const panel = page.getByRole('region', { name: 'Paid report' });
  await expect(panel.getByText('No Paid rows were returned for this scope. This does not mean that a zero amount was observed.')).toBeVisible();
  await expect(panel.getByText('No Paid row version was returned for this scope.')).toBeVisible();
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  await expect(panel.getByText('$0')).toHaveCount(0);
  expect(requests.filter(({ path }) => path.endsWith('/Lines'))).toHaveLength(1);
});

test('Paid withholds stale rows and exports after a version conflict', async ({ page }) => {
  await mockPaid(page, { rows: createPaidRows(201), failNextPageOnce: true });
  await openPaid(page);
  const panel = page.getByRole('region', { name: 'Paid report' });
  await expect(panel.getByText('Data version 9')).toBeVisible();
  await panel.getByRole('button', { name: 'More rows' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous rows are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Refresh report' }).click();
  await expect(panel.getByText('Data version 9')).toBeVisible();

  await page.unroute(/\/odata\/v4\/paid\//);
  await mockPaid(page, { rows: createPaidRows(1), failExportOnce: true });
  await panel.getByRole('button', { name: 'Export CSV' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous rows are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
});

test('leaving Paid aborts a pending later-page request', async ({ page }) => {
  await page.addInitScript(() => {
    globalThis.paidAbortedOffsets = [];
    const originalFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = (input, options) => {
      if (typeof input === 'string' && input.startsWith('odata/v4/paid/Lines?')) {
        const offset = new URL(input, globalThis.location.href).searchParams.get('$skip');
        if (offset !== '0') options?.signal?.addEventListener('abort', () => globalThis.paidAbortedOffsets.push(offset), { once: true });
      }
      return originalFetch(input, options);
    };
  });
  const mock = await mockPaid(page, { rows: createPaidRows(201), holdNextPage: true });
  await openPaid(page);
  const panel = page.getByRole('region', { name: 'Paid report' });
  await expect(panel.getByRole('button', { name: 'More rows' })).toBeVisible();
  await panel.getByRole('button', { name: 'More rows' }).click();
  await mock.nextPageStarted;
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Home' }).click();
  await expect.poll(() => page.evaluate(() => globalThis.paidAbortedOffsets)).toEqual(['200']);
  mock.releaseNextPage();
});
