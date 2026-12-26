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

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Exact accessible row name for the typed amount column: the identifier cells
// stay verbatim and the amount carries its explicit currency, basis, company,
// effective event month, display status and exact source value.
function paidRowName({
  month = 'Jan 2026', entryClass = 'VENDOR_PAYMENT', basis = 'DOCUMENT', currency = 'BHD',
  sourceYear = '2026', paymentKey = '1500000001', lineKey = '001', eventKey = '5100000001',
  display = 'BHD 110.00', source = '110.000000', status = 'Published',
} = {}) {
  return new RegExp(
    `^S001 ${escapeRegExp(month)} ${escapeRegExp(entryClass)} ${escapeRegExp(basis)} ${escapeRegExp(currency)} `
    + `${escapeRegExp(sourceYear)} ${escapeRegExp(paymentKey)} ${escapeRegExp(lineKey)} ${escapeRegExp(eventKey)} `
    + `Amount: ${escapeRegExp(display)}; currency ${escapeRegExp(currency)}; company S001; basis ${escapeRegExp(basis)}; `
    + `effective ${escapeRegExp(month)}; status ${escapeRegExp(status)}; exact source ${escapeRegExp(source)}`,
  );
}

function createPaidRows(count) {
  return Array.from({ length: count }, (_, index) => paidRow(index));
}

async function mockPaid(page, { rows = createPaidRows(1), failNextPageOnce = false, failExportOnce = false, holdNextPage = false, summary = null } = {}) {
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
      let filtered = rows;
      const filter = url.searchParams.get('$filter');
      if (filter) {
        for (const predicate of filter.split(' and ')) {
          const match = /^(\w+) (eq|ge|le) '([^']*)'$/.exec(predicate.trim());
          if (!match) continue;
          const [, field, op, value] = match;
          filtered = filtered.filter((row) => (op === 'eq'
            ? String(row[field]) === value
            : op === 'ge' ? String(row[field]) >= value : String(row[field]) <= value));
        }
      }
      const top = Number(url.searchParams.get('$top') ?? 200);
      if (skip > 0 && holdNextPage) {
        startNextPage();
        await nextPageGate;
        try {
          await route.fulfill({
            status: 200, contentType: 'application/json',
            body: JSON.stringify({ '@odata.count': filtered.length, value: filtered.slice(skip, skip + top) }),
          });
        } catch { /* Navigation aborted the in-flight browser request. */ }
        return;
      }
      if (failNextPageOnce && !nextPageFailed && skip > 0 && expected === '9') {
        nextPageFailed = true;
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published version changed' } }) });
        return;
      }
      await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ '@odata.count': filtered.length, value: filtered.slice(skip, skip + top) }),
      });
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
    if (path.includes('/summary(') && summary) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(summary) });
      return;
    }
    await route.continue();
  });
  return { requests, nextPageStarted, releaseNextPage };
}

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function openPaid(page, { dates = true, allCompanies = false } = {}) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/paid'; });
  await openScope(page);
  if (allCompanies) {
    await page.getByLabel('All companies I can access').check();
  } else {
    await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  }
  if (dates) {
    await page.getByLabel('Posted from').fill('2026-01-15');
    await page.getByLabel('Posted to').fill('2026-02-20');
  }
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page.getByRole('region', { name: 'Paid report' })).toBeVisible();
}

async function applyPaidSlice(page, rowsRegion) {
  await rowsRegion.getByRole('group', { name: 'Company filter' }).getByRole('button', { name: 'S001', exact: true }).click();
  await rowsRegion.getByRole('group', { name: 'Basis filter' }).getByRole('button', { name: 'Document' }).click();
  await rowsRegion.getByRole('group', { name: 'Currency filter' }).getByRole('button', { name: 'BHD', exact: true }).click();
  await rowsRegion.getByRole('group', { name: 'Entry class filter' }).getByRole('button', { name: 'VENDOR_PAYMENT' }).click();
}

test('Paid keeps exact event classes and currencies, applies month scope, pages and exports by shown version', async ({ page }) => {
  const { requests } = await mockPaid(page, { rows: createPaidRows(201) });
  await openPaid(page);
  const panel = page.getByRole('region', { name: 'Paid report' });
  await expect(panel.getByText('Applied company scope: S001')).toBeVisible();
  await expect(panel.getByText('Applied month scope: Jan 2026 through Feb 2026')).toBeVisible();
  await expect(panel.getByText('Data version 9', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Paid', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.locator('.report-title-definition')).toHaveText(/Supplier cash payments from cleared payment documents/);
  await expect(panel.getByText('How is this calculated?')).toHaveCount(1);
  await panel.getByText('How is this calculated?').click();
  await expect(panel.getByText('Valuation', { exact: true })).toBeVisible();
  await expect(panel.getByText(/ZR clearing groups/)).toBeVisible();
  await expect(panel.getByText('Date rule', { exact: true })).toBeVisible();
  await expect(panel.getByText('As of', { exact: true })).toBeVisible();
  await expect(panel.getByText('Data version 9.', { exact: true })).toBeVisible();
  await expect(panel.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
  await expect(panel.getByRole('row', { name: paidRowName() })).toBeVisible();
  await expect(panel.getByRole('row', { name: paidRowName({ entryClass: 'NON_CASH_21', paymentKey: '1500000002', lineKey: '002', eventKey: '5100000002', display: 'BHD 0.00', source: '0.000000', status: 'Published zero' }) })).toBeVisible();
  await expect(panel.getByRole('row', { name: paidRowName({ month: 'Feb 2026', paymentKey: '1500000003', lineKey: '003', eventKey: '5100000003', display: 'BHD (110.00)', source: '-110.000000' }) })).toBeVisible();
  await expect(panel.getByRole('row', { name: paidRowName({ month: 'Feb 2026', entryClass: 'DOWN_PAYMENT', paymentKey: '1500000004', lineKey: '004', eventKey: '5100000004', display: 'BHD 44.00', source: '44.000000' }) })).toBeVisible();
  await expect(panel.getByRole('row', { name: paidRowName({ basis: 'LOCAL', currency: 'JPY', paymentKey: '1500000006', lineKey: '006', eventKey: '5100000006', display: 'JPY 1,100.00', source: '1100.000000' }) })).toBeVisible();
  await expect(panel.getByRole('row', { name: paidRowName({ paymentKey: '1500000201', lineKey: '201', eventKey: '5100000201', display: 'BHD 200.00', source: '200.000000' }) })).toHaveCount(0);
  await expect(panel.getByText('Synthetic company name must stay hidden')).toHaveCount(0);
  await expect(panel.getByText(/PAID_NET/)).toHaveCount(0);

  const firstPage = requests.filter(({ path }) => path.endsWith('/Lines'));
  expect(firstPage).toHaveLength(1);
  expect(firstPage[0].search.get('companies')).toBe('S001');
  expect(firstPage[0].search.get('$filter')).toBe("month ge '2026-01' and month le '2026-02'");
  // The query never asks for withheld name fields: no $select is sent, and
  // company_name appears in no request parameter.
  expect(firstPage[0].search.has('$select')).toBe(false);
  expect(decodeURIComponent(firstPage[0].search.toString())).not.toContain('company_name');
  expect(firstPage[0].search.get('$orderby')).toBe('basis desc,month desc,company_code,currency,entry_class,source_year,payment_key,line_key,event_key');
  expect(firstPage[0].search.has('expected_version')).toBe(false);

  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
  await page.screenshot({ path: 'test-results/paid-report-desktop.png' });
  await panel.getByRole('tab', { name: 'Rows' }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  await expect(rows.getByLabel('Rows per page')).toBeVisible();
  await expect(rows.getByText('Showing 1–50 of 201 rows')).toBeVisible();
  await rows.getByLabel('Rows per page').selectOption('100');
  await expect(rows.getByText('Showing 1–100 of 201 rows')).toBeVisible();
  await rows.getByRole('button', { name: 'Next page' }).click();
  await expect(rows.getByText('Showing 101–200 of 201 rows')).toBeVisible();
  await rows.getByRole('button', { name: 'Next page' }).click();
  await expect(panel.getByRole('row', { name: paidRowName({ paymentKey: '1500000201', lineKey: '201', eventKey: '5100000201', display: 'BHD 200.00', source: '200.000000' }) })).toBeVisible();
  const skip200 = requests.filter(({ path, search }) => path.endsWith('/Lines') && search.get('$skip') === '200');
  expect(skip200).toHaveLength(1);
  expect(skip200[0].search.get('$top')).toBe('100');
  expect(skip200[0].search.get('$filter')).toBe("month ge '2026-01' and month le '2026-02'");
  expect(skip200[0].search.get('expected_version')).toBe('9');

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
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('button', { name: 'Switch to light theme' })).toBeVisible();
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await page.evaluate(async () => {
    await new Promise((resolve) => {
      globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve));
    });
    while (globalThis.document.getAnimations()
      .some((animation) => animation.playState === 'running' || animation.playState === 'pending')) {
      await new Promise((resolve) => globalThis.requestAnimationFrame(resolve));
    }
  });
  expect(await violations(panel)).toEqual([]);

  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  await panel.getByRole('tab', { name: 'Exports' }).click();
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
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  await panel.getByRole('tab', { name: 'Exports' }).click();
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
  await expect(panel.getByText('Data version 9', { exact: true })).toBeVisible();
  await panel.getByRole('tab', { name: 'Rows' }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('button', { name: 'Next page' })).toBeEnabled();
  await rows.getByRole('button', { name: 'Next page' }).click();
  const alert = rows.getByRole('alert');
  await expect(alert).toContainText('The data has changed since this view was loaded. Refresh to load the latest version.');
  await expect(rows.locator('tbody tr')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  await expect(panel.getByText('Data version —', { exact: true })).toBeVisible();
  await alert.getByRole('button', { name: 'Refresh' }).click();
  await expect(panel.getByText('Data version 9', { exact: true })).toBeVisible();

  await page.unroute(/\/odata\/v4\/paid\//);
  await mockPaid(page, { rows: createPaidRows(1), failExportOnce: true });
  await panel.getByRole('tab', { name: 'Exports' }).click();
  await panel.getByRole('button', { name: 'Export CSV' }).click();
  const stale = panel.locator('.report-state-panel[data-state="stale"]');
  await expect(stale).toBeVisible();
  await expect(stale).toContainText('Previous rows are withheld pending refresh');
  await expect(stale.getByRole('button', { name: 'Refresh report' })).toBeVisible();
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
  await panel.getByRole('tab', { name: 'Rows' }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('button', { name: 'Next page' })).toBeVisible();
  await rows.getByRole('button', { name: 'Next page' }).click();
  await mock.nextPageStarted;
  try {
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Home' }).click();
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
    await expect.poll(() => page.evaluate(() => globalThis.paidAbortedOffsets)).toEqual(['50']);
  } finally {
    mock.releaseNextPage();
  }
});

test('Paid tabs, server slice and row drawer', async ({ page }) => {
  await mockPaid(page, { rows: createPaidRows(6) });
  await openPaid(page);
  const panel = page.getByRole('region', { name: 'Paid report' });
  await expect(panel.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);

  // Quick chips set the slice and re-query Lines on the server with $filter.
  await panel.getByRole('tab', { name: 'Rows' }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('group', { name: 'Company filter' }).getByRole('button', { name: 'S001', exact: true })).toBeVisible();
  const sliceChip = rows.getByRole('group', { name: 'Entry class filter' }).getByRole('button', { name: 'VENDOR_PAYMENT' });
  await sliceChip.focus();
  await expect(sliceChip).toBeFocused();
  await applyPaidSlice(page, rows);
  const slicedResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/paid/Lines?')
    && new URL(response.url()).searchParams.get('$filter')?.includes("entry_class eq 'VENDOR_PAYMENT'"));
  await rows.getByRole('button', { name: 'Apply filters' }).click();
  const filter = new URL((await slicedResponse).url()).searchParams.get('$filter');
  expect(filter).toContain("month ge '2026-01'");
  expect(filter).toContain("month le '2026-02'");
  expect(filter).toContain("company_code eq 'S001'");
  expect(filter).toContain("basis eq 'DOCUMENT'");
  expect(filter).toContain("currency eq 'BHD'");
  expect(filter).toContain("entry_class eq 'VENDOR_PAYMENT'");
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();
  await expect(panel.getByRole('row', { name: /VENDOR_PAYMENT DOCUMENT BHD/ }).first()).toBeVisible();
  await expect(panel.getByRole('row', { name: /NON_CASH_21/ })).toHaveCount(0);

  // Keyboard: a row button opens the drawer; Esc closes it and returns focus.
  // The open drawer passes axe in both themes, with its facts heading at h3.
  const rowButton = panel.getByRole('row', { name: paidRowName() })
    .getByRole('button', { name: 'View details for payment 1500000001 line 001', exact: true });
  await rowButton.click();
  const dialog = page.getByRole('dialog', { name: 'Paid line details' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Line facts', level: 3 })).toBeVisible();
  await page.addScriptTag({ content: axe.source });
  expect(await violations(dialog)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(rowButton).toBeFocused();
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await rowButton.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Line facts', level: 3 })).toBeVisible();
  expect(await violations(dialog)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(rowButton).toBeFocused();

  // Clearing the slice restores the month-only Lines query.
  const clearedResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/paid/Lines?')
    && !new URL(response.url()).searchParams.get('$filter')?.includes('entry_class eq'));
  await panel.getByRole('button', { name: 'Clear slice filter' }).click();
  expect(new URL((await clearedResponse).url()).searchParams.get('$filter')).toBe("month ge '2026-01' and month le '2026-02'");
  await expect(panel.getByRole('button', { name: 'Clear slice filter' })).toHaveCount(0);
  await expect(panel.getByRole('row', { name: /NON_CASH_21/ })).toBeVisible();

  await panel.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByRole('button', { name: 'Export CSV' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Export Excel' })).toBeVisible();
  await panel.getByRole('tab', { name: 'Overview' }).click();
  await expect(panel.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
});

test('Paid load-more under a slice keeps the slice $filter and pinned version', async ({ page }) => {
  const { requests } = await mockPaid(page, { rows: createPaidRows(205) });
  await openPaid(page);
  const panel = page.getByRole('region', { name: 'Paid report' });
  await panel.getByRole('tab', { name: 'Rows' }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('group', { name: 'Company filter' }).getByRole('button', { name: 'S001', exact: true })).toBeVisible();
  await applyPaidSlice(page, rows);
  const slicedResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/paid/Lines?')
    && new URL(response.url()).searchParams.get('$filter')?.includes("entry_class eq 'VENDOR_PAYMENT'")
    && new URL(response.url()).searchParams.get('$skip') === '0');
  await rows.getByRole('button', { name: 'Apply filters' }).click();
  await slicedResponse;
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  const lastRow = paidRowName({ paymentKey: '1500000205', lineKey: '205', eventKey: '5100000205', display: 'BHD 204.00', source: '204.000000' });
  await expect(panel.getByRole('row', { name: lastRow })).toHaveCount(0);

  const resizeResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/paid/Lines?')
    && new URL(response.url()).searchParams.get('$top') === '100'
    && new URL(response.url()).searchParams.get('$skip') === '0');
  await rows.getByLabel('Rows per page').selectOption('100');
  await resizeResponse;
  const page2Response = page.waitForResponse((response) => response.url().includes('/odata/v4/paid/Lines?')
    && new URL(response.url()).searchParams.get('$skip') === '100');
  await rows.getByRole('button', { name: 'Next page' }).click();
  await page2Response;
  const moreResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/paid/Lines?')
    && new URL(response.url()).searchParams.get('$skip') === '200');
  await rows.getByRole('button', { name: 'Next page' }).click();
  await moreResponse;
  await expect(panel.getByRole('row', { name: lastRow })).toBeVisible();

  const pages = requests.filter(({ path, search }) => path.endsWith('/Lines') && search.get('$skip') === '200');
  expect(pages).toHaveLength(1);
  expect(pages[0].search.get('expected_version')).toBe('9');
  const filter = pages[0].search.get('$filter');
  expect(filter).toContain("month ge '2026-01'");
  expect(filter).toContain("month le '2026-02'");
  expect(filter).toContain("company_code eq 'S001'");
  expect(filter).toContain("basis eq 'DOCUMENT'");
  expect(filter).toContain("currency eq 'BHD'");
  expect(filter).toContain("entry_class eq 'VENDOR_PAYMENT'");
});

test('Paid Rows sorts on the server with aria-sort and pages with a truthful total', async ({ page }) => {
  const { requests } = await mockPaid(page, { rows: createPaidRows(120) });
  await openPaid(page);
  const panel = page.getByRole('region', { name: 'Paid report' });
  await panel.getByRole('tab', { name: 'Rows' }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  await expect(rows.getByText('Showing 1–50 of 120 rows')).toBeVisible();
  // AUD-20: with more pages, the search says it covers only the rows on this one.
  const searched = rows.locator('.report-rows-search-hint');
  await expect(searched).toHaveText('Searches only the 50 rows on this page, not all 120.');
  await expect(rows.locator('.report-rows-page-number')).toHaveText('Page 1 of 3');
  await expect(rows.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  await expect(rows.getByRole('button', { name: 'Next page' })).toBeEnabled();
  const initial = requests.filter(({ path }) => path.endsWith('/Lines')).at(-1);
  expect(initial.search.get('companies')).toBe('S001');
  expect(initial.search.get('$orderby')).toBe('basis desc,month desc,company_code,currency,entry_class,source_year,payment_key,line_key,event_key');
  expect(initial.search.get('$top')).toBe('50');
  expect(initial.search.get('$skip')).toBe('0');
  expect(initial.search.get('$count')).toBe('true');
  expect(initial.search.get('expected_version')).toBe('9');
  await expect(rows.getByRole('columnheader', { name: 'Month' })).toHaveAttribute('aria-sort', 'descending');
  await expect(rows.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'none');
  await expect(rows.getByText(/Sorted by Month, descending/)).toBeVisible();

  const monthAsc = page.waitForResponse((response) => response.url().includes('/odata/v4/paid/Lines?')
    && new URL(response.url()).searchParams.get('$orderby') === 'month,company_code,basis,currency,entry_class,source_year,payment_key,line_key,event_key');
  await rows.getByRole('button', { name: 'Month' }).click();
  await monthAsc;
  await expect(rows.getByRole('columnheader', { name: 'Month' })).toHaveAttribute('aria-sort', 'ascending');
  await expect(rows.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'none');
  await expect(rows.getByText(/Sorted by Month, ascending/)).toBeVisible();

  const monthDesc = page.waitForResponse((response) => response.url().includes('/odata/v4/paid/Lines?')
    && new URL(response.url()).searchParams.get('$orderby') === 'basis desc,month desc,company_code,currency,entry_class,source_year,payment_key,line_key,event_key');
  await rows.getByRole('button', { name: 'Month' }).click();
  await monthDesc;
  await expect(rows.getByRole('columnheader', { name: 'Month' })).toHaveAttribute('aria-sort', 'descending');
  await expect(rows.getByText(/Sorted by Month, descending/)).toBeVisible();

  const page2Response = page.waitForResponse((response) => response.url().includes('/odata/v4/paid/Lines?')
    && new URL(response.url()).searchParams.get('$skip') === '50');
  await rows.getByRole('button', { name: 'Next page' }).click();
  await page2Response;
  await expect(rows.getByText('Showing 51–100 of 120 rows')).toBeVisible();
  await expect(rows.locator('.report-rows-page-number')).toHaveText('Page 2 of 3');
  const page3Response = page.waitForResponse((response) => response.url().includes('/odata/v4/paid/Lines?')
    && new URL(response.url()).searchParams.get('$skip') === '100');
  await rows.getByRole('button', { name: 'Next page' }).click();
  await page3Response;
  await expect(rows.getByText('Showing 101–120 of 120 rows')).toBeVisible();
  await expect(searched).toHaveText('Searches only the 20 rows on this page, not all 120.');
  await expect(rows.locator('.report-rows-page-number')).toHaveText('Page 3 of 3');
  await expect(rows.getByRole('button', { name: 'Next page' })).toBeDisabled();
  await expect(rows.getByRole('button', { name: 'Previous page' })).toBeEnabled();

  const resizeResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/paid/Lines?')
    && new URL(response.url()).searchParams.get('$top') === '25');
  await rows.getByLabel('Rows per page').selectOption('25');
  await resizeResponse;
  await expect(rows.getByText('Showing 1–25 of 120 rows')).toBeVisible();
  await expect(rows.locator('.report-rows-page-number')).toHaveText('Page 1 of 5');
  expect(requests.at(-1).search.get('$skip')).toBe('0');
});

test('Paid Rows quick chips and currency filter apply on the server, clear, and offer no free-text search', async ({ page }) => {
  const rowsData = [
    { ...paidRow(0), company_code: 'S001', entry_class: 'VENDOR_PAYMENT', basis: 'DOCUMENT', currency: 'BHD' },
    { ...paidRow(1), company_code: 'S002', entry_class: 'NON_CASH_21', basis: 'LOCAL', currency: 'JPY' },
    { ...paidRow(2), company_code: 'S001', entry_class: 'VENDOR_PAYMENT', basis: 'LOCAL', currency: 'JPY' },
  ];
  const { requests } = await mockPaid(page, { rows: rowsData });
  await openPaid(page, { allCompanies: true });
  const panel = page.getByRole('region', { name: 'Paid report' });
  await panel.getByRole('tab', { name: 'Rows' }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  await expect(rows.locator('.report-rows-search-hint')).toHaveText('Searches all 3 rows.');
  await expect(rows.getByLabel('Search loaded rows')).toBeVisible();
  await expect(rows.getByRole('searchbox')).toHaveCount(1);
  await expect(rows.getByText('Showing 1–3 of 3 rows')).toBeVisible();
  const before = requests.filter(({ path }) => path.endsWith('/Lines')).length;

  await applyPaidSlice(page, rows);
  expect(requests.filter(({ path }) => path.endsWith('/Lines')).length).toBe(before);
  const applied = page.waitForResponse((response) => response.url().includes('/odata/v4/paid/Lines?')
    && new URL(response.url()).searchParams.get('$filter')
      === "month ge '2026-01' and month le '2026-02' and company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'BHD' and entry_class eq 'VENDOR_PAYMENT'");
  await rows.getByRole('button', { name: 'Apply filters' }).click();
  const appliedUrl = new URL((await applied).url());
  expect(appliedUrl.searchParams.get('companies')).toBe('all');
  await expect(rows.getByText(/Applied filters: Company: S001 · Basis: Document · Currency: BHD · Entry class: VENDOR_PAYMENT\./)).toBeVisible();
  await expect(rows.getByRole('group', { name: 'Currency filter' }).getByRole('button', { name: 'BHD', exact: true })).toHaveAttribute('aria-pressed', 'true');

  const cleared = page.waitForResponse((response) => response.url().includes('/odata/v4/paid/Lines?')
    && new URL(response.url()).searchParams.get('$filter') === "month ge '2026-01' and month le '2026-02'");
  await rows.getByRole('button', { name: 'Clear filters' }).click();
  await cleared;
  await expect(rows.getByText(/Applied filters: none\./)).toBeVisible();
  await expect(rows.getByRole('group', { name: 'Company filter' }).getByRole('button', { name: 'S001', exact: true })).toHaveAttribute('aria-pressed', 'false');

  await rows.getByRole('group', { name: 'Basis filter' }).getByRole('button', { name: 'Local' }).click();
  await rows.getByRole('group', { name: 'Currency filter' }).getByRole('button', { name: 'JPY', exact: true }).click();
  const local = page.waitForResponse((response) => response.url().includes('/odata/v4/paid/Lines?')
    && new URL(response.url()).searchParams.get('$filter') === "month ge '2026-01' and month le '2026-02' and basis eq 'LOCAL' and currency eq 'JPY'");
  await rows.getByRole('button', { name: 'Apply filters' }).click();
  const localUrl = new URL((await local).url());
  expect(localUrl.searchParams.get('$filter')).not.toContain('currency_document');
  expect(localUrl.searchParams.get('$filter')).not.toContain('currency_local');
});

test('Paid Rows request errors are shown in the table and Retry recovers', async ({ page }) => {
  const rowsData = createPaidRows(2);
  let calls = 0;
  await page.route(/\/odata\/v4\/paid\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    if (!path.endsWith('/Lines')) return route.continue();
    calls += 1;
    if (calls === 2) {
      return route.fulfill({
        status: 503, contentType: 'application/json',
        body: JSON.stringify({ error: { message: 'Service temporarily unavailable', code: 'Unavailable' } }),
      });
    }
    const skip = Number(url.searchParams.get('$skip') ?? 0);
    const top = Number(url.searchParams.get('$top') ?? 50);
    return route.fulfill({ json: { '@odata.count': rowsData.length, value: rowsData.slice(skip, skip + top) } });
  });
  await openPaid(page);
  const panel = page.getByRole('region', { name: 'Paid report' });
  await expect(panel.getByRole('row', { name: paidRowName() })).toBeVisible();
  await panel.getByRole('tab', { name: 'Rows' }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  const alert = rows.getByRole('alert');
  await expect(alert).toContainText('Paid rows could not be loaded: Service temporarily unavailable.');
  await expect(rows.locator('tbody tr')).toHaveCount(0);
  await alert.getByRole('button', { name: 'Retry rows' }).click();
  await expect(rows.getByRole('row', { name: paidRowName() })).toBeVisible();
  await expect(rows.getByRole('alert')).toHaveCount(0);
  await expect(rows.getByText('Showing 1–2 of 2 rows')).toBeVisible();
});

test('a late Lines response from the previous sort cannot overwrite the new sort', async ({ page }) => {
  await page.addInitScript(() => {
    globalThis.paidAbortedOrders = [];
    const originalFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = (input, options) => {
      if (typeof input === 'string' && input.startsWith('odata/v4/paid/Lines?')) {
        const order = new URL(input, globalThis.location.href).searchParams.get('$orderby');
        if (order?.startsWith('month,')) {
          options?.signal?.addEventListener('abort', () => globalThis.paidAbortedOrders.push(order), { once: true });
        }
      }
      return originalFetch(input, options);
    };
  });
  const rowsData = createPaidRows(6);
  let startHeld;
  const heldStarted = new Promise((resolve) => { startHeld = resolve; });
  let releaseHeld;
  const heldGate = new Promise((resolve) => { releaseHeld = resolve; });
  await page.route(/\/odata\/v4\/paid\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    if (!path.endsWith('/Lines')) return route.continue();
    const skip = Number(url.searchParams.get('$skip') ?? 0);
    const top = Number(url.searchParams.get('$top') ?? 50);
    const order = url.searchParams.get('$orderby') ?? '';
    if (order.startsWith('month,')) {
      startHeld();
      await heldGate;
      try {
        await route.fulfill({
          json: {
            '@odata.count': 1,
            value: [{ ...rowsData[0], payment_key: '9999999999', line_key: '999', event_key: '9999999999' }],
          },
        });
      } catch { /* Navigation aborted the in-flight browser request. */ }
      return;
    }
    await route.fulfill({ json: { '@odata.count': rowsData.length, value: rowsData.slice(skip, skip + top) } });
  });
  await openPaid(page);
  const panel = page.getByRole('region', { name: 'Paid report' });
  await panel.getByRole('tab', { name: 'Rows' }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('columnheader', { name: 'Month' })).toHaveAttribute('aria-sort', 'descending');
  // Default is month descending; the first click starts the older ascending response.
  const monthDescAgain = page.waitForResponse((response) => response.url().includes('/odata/v4/paid/Lines?')
    && new URL(response.url()).searchParams.get('$orderby')?.startsWith('basis desc,month desc'));
  await rows.getByRole('button', { name: 'Month' }).click();
  await heldStarted;
  await rows.getByRole('button', { name: 'Month' }).click();
  await monthDescAgain;
  await expect.poll(() => page.evaluate(() => globalThis.paidAbortedOrders.length)).toBeGreaterThan(0);
  releaseHeld();
  await expect(panel.getByText('9999999999')).toHaveCount(0);
  await expect(panel.getByRole('row', { name: paidRowName() })).toBeVisible();
});

test('Paid target report shell: back link, question, date semantics, coverage, chart drill, loaded search and Continue exploring', async ({ page }) => {
  const summary = {
    version: 9, readiness: 'ready', covered_from: '2026-01', covered_to: '2026-02', not_published: [],
    totals: [
      { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', total: '110.000000', lines: 2 },
      { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', total: '1100.000000', lines: 1 },
    ],
  };
  const { requests } = await mockPaid(page, { rows: createPaidRows(3), summary });
  await openPaid(page);
  const panel = page.getByRole('region', { name: 'Paid report' });
  await expect(panel.getByRole('link', { name: /Finance & Payables/ })).toHaveAttribute('href', '#/area/payables');
  await expect(panel.getByRole('heading', { name: 'Which payments were released?' })).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Supplier payment lines by company' })).toBeVisible();
  await expect(panel.getByText('Event month · 15 Jan 2026 to 20 Feb 2026 inclusive')).toBeVisible();
  await expect(panel.getByRole('button', { name: '1 / 1 reporting' })).toBeVisible();
  await expect(panel.getByText('3 payment event rows in this selection')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
  await expect(panel.locator('.paid-figure')).toContainText('Net Paid is withheld');
  await expect(panel.locator('.paid-figure')).toContainText('Version 9');
  await expect(panel.getByRole('heading', { name: 'Continue exploring' })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Invoiced' })).toHaveAttribute('href', '#/report/invoiced');
  await expect(panel.getByRole('link', { name: 'Payables Ageing' })).toHaveAttribute('href', '#/report/payables-ageing');

  await panel.locator('.report-frame-company').click();
  await expect(page.getByRole('dialog', { name: 'Report scope' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Report scope' })).toHaveCount(0);

  const drill = page.waitForResponse((response) => response.url().includes('/odata/v4/paid/Lines?')
    && new URL(response.url()).searchParams.get('$filter')?.includes("company_code eq 'S001'")
    && new URL(response.url()).searchParams.get('$filter')?.includes("basis eq 'DOCUMENT'")
    && new URL(response.url()).searchParams.get('$filter')?.includes("currency eq 'BHD'"));
  // The company currency leads the chart (AUD-76); the document group is picked by its name.
  await expect(panel.locator('.report-chart-bar').first()).toContainText('Local');
  await panel.locator('.report-chart-bar').filter({ hasText: 'S001 · Document · BHD' }).click();
  const drillUrl = new URL((await drill).url());
  expect(drillUrl.searchParams.get('$filter')).toContain("company_code eq 'S001'");
  expect(drillUrl.searchParams.get('$filter')).toContain("basis eq 'DOCUMENT'");
  expect(drillUrl.searchParams.get('$filter')).toContain("currency eq 'BHD'");
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  const sliceChips = panel.locator('.report-frame-slice-chip');
  await expect(sliceChips.filter({ hasText: 'Company: S001' })).toBeVisible();
  await expect(sliceChips.filter({ hasText: 'Basis: Document' })).toBeVisible();
  await expect(sliceChips.filter({ hasText: 'Currency: BHD' })).toBeVisible();

  const rows = panel.getByRole('region', { name: 'Rows' });
  await expect(rows.locator('.report-rows-search-hint')).toHaveText('Searches all 3 rows.');
  const search = rows.getByLabel('Search loaded rows');
  await search.fill('no-such-payment');
  await expect(rows.getByText('No loaded rows match this search. Search loaded rows only.')).toBeVisible();
  await search.fill('');
  await expect(rows.getByRole('row', { name: /VENDOR_PAYMENT DOCUMENT BHD/ }).first()).toBeVisible();
  expect(requests.some(({ path }) => path.includes('/summary('))).toBe(true);
});

// AUD-77: the report shows the Paid figure Home shows, from the service's own totals, and says it is not net.
const totalsSummary = (version) => ({
  version, readiness: 'ready', covered_from: '2026-01', covered_to: '2026-02', not_published: [],
  totals: [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', total: '110.000000', lines: 2 },
    { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', total: '1100.000000', lines: 1 },
  ],
});

test('Paid shows the service total in the chosen currency, with its definition and Net Paid withheld', async ({ page }) => {
  await mockPaid(page, { rows: createPaidRows(3), summary: totalsSummary(9) });
  await openPaid(page);
  const figure = page.getByRole('region', { name: 'Paid report' }).locator('.paid-figure');
  const totals = figure.getByRole('list', { name: 'Paid by company and currency' });
  await expect(totals.getByRole('listitem')).toHaveCount(1);
  await expect(totals).toContainText('S001 · Local');
  await expect(totals).toContainText(/JPY 1,100/);
  await expect(figure).toContainText('Gross vendor payment amounts');
  await expect(figure).toContainText('the same figure as Paid on Home');
  await expect(figure).toContainText('Net Paid is withheld');
});

test('Paid shows no total from a summary of another version', async ({ page }) => {
  await mockPaid(page, { rows: createPaidRows(3), summary: totalsSummary(8) });
  await openPaid(page);
  const panel = page.getByRole('region', { name: 'Paid report' });
  await expect(panel.getByText('3 payment event rows in this selection')).toBeVisible();
  const figure = panel.locator('.paid-figure');
  await expect(figure.getByRole('listitem')).toHaveCount(0);
  await expect(figure).toContainText('Paid is shown when the Paid summary matches the row version.');
});
