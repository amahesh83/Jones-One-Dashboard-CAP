import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { switchTheme } from './theme-readiness.js';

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

const gate = () => {
  let release, started;
  return { wait: new Promise((resolve) => { release = resolve; }), started: new Promise((resolve) => { started = resolve; }), release: () => release(), start: () => started() };
};

async function mockOpenCommitment(page, {
  groups = createGroups(1),
  failNextPageOnce = false,
  failExportOnce = false,
  failRowsOnce = false,
  holdSliceContaining = null,
  summary = null,
} = {}) {
  const requests = [];
  const sliceGate = gate();
  let nextPageFailed = false;
  let exportFailed = false;
  let rowsFailed = false;
  let heldSlice = false;
  await page.route(/\/odata\/v4\/open-commitment\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    requests.push({ path, search: url.searchParams });
    if (summary && path.includes('/summary(')) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(summary) });
      return;
    }
    if (path.endsWith('/Groups')) {
      const skip = Number(url.searchParams.get('$skip') ?? 0);
      const expected = url.searchParams.get('expected_version');
      if (failNextPageOnce && !nextPageFailed && skip > 0 && expected === '8') {
        nextPageFailed = true;
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published version changed' } }) });
        return;
      }
      const top = Number(url.searchParams.get('$top') ?? 200);
      if (failRowsOnce && !rowsFailed && top === 50) {
        rowsFailed = true;
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'Unavailable', message: 'Service temporarily unavailable' } }) });
        return;
      }
      let filtered = groups;
      for (const match of (url.searchParams.get('$filter') ?? '').matchAll(/(company_code|basis|currency|category) eq '((?:[^']|'')*)'/g)) {
        const value = match[2].replaceAll("''", "'");
        filtered = filtered.filter((row) => String(row[match[1]]) === value);
      }
      if (!heldSlice && holdSliceContaining && (url.searchParams.get('$filter') ?? '').includes(holdSliceContaining)) {
        heldSlice = true;
        sliceGate.start();
        await sliceGate.wait;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ '@odata.count': filtered.length, value: filtered.slice(skip, skip + top) }) });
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
  requests.sliceGate = sliceGate;
  return requests;
}

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function openReport(page, { dates = true } = {}) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/open-commitment'; });
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  if (dates) {
    await page.getByLabel('Posted from').fill('2025-01-01');
    await page.getByLabel('Posted to').fill('2025-12-31');
  }
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page.getByRole('region', { name: 'Open Commitment report' })).toBeVisible();
}

test('Open Commitment shows exact grouped values, pages on demand and pins exports to the version', async ({ page }) => {
  const requests = await mockOpenCommitment(page, { groups: createGroups(201) });
  await openReport(page);
  const panel = page.getByRole('region', { name: 'Open Commitment report' });
  await expect(panel.getByText('Applied company scope: S001')).toBeVisible();
  await expect(panel.getByText('The global dashboard date range does not filter these groups.')).toBeVisible();
  await expect(panel.getByText('Data version 8')).toBeVisible();
  await expect(page.locator('.report-title-definition')).toHaveText(/The remaining obligation on each purchase order line after received and invoiced progress/);
  await expect(panel.getByText('How is this calculated?')).toHaveCount(1);
  await panel.getByText('How is this calculated?').click();
  await expect(panel.getByText('Valuation', { exact: true })).toBeVisible();
  await expect(panel.getByText(/No date dimension/)).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*PO.*DOCUMENT.*BHD.*90\.125000.*9$/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*PO.*LOCAL.*JPY.*12500\.000000.*10$/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*PO.*DOCUMENT.*AHQ.*200\.000000.*1$/ })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'View full rows table' })).toBeVisible();
  // The Overview chart itself: capped at six series, with legend, incomplete and
  // beyond-preview notes, and exact bar values (amount, currency, lines, category).
  const chart = panel.getByRole('region', { name: 'Open commitment chart' });
  await expect(chart.getByRole('figure')).toHaveCount(6);
  await expect(chart.locator('[aria-label="Bar colours"]')).toBeVisible();
  await expect(chart.getByText('Open commitment', { exact: true })).toBeVisible();
  await expect(chart.getByText('Negative amount')).toBeVisible();
  await expect(chart.getByText(/Showing up to six complete company, basis and currency series/)).toBeVisible();
  await expect(chart.getByText(/The final loaded series is omitted while more Groups may exist/)).toBeVisible();
  await expect(chart.getByText(/Additional complete loaded series are omitted from this compact preview/)).toBeVisible();
  await expect(chart.getByRole('button', { name: /Filter rows: S001, DOCUMENT basis, BHD, category PO, open commitment BHD 90\.13.*;.*exact source 90\.125000, 9 lines\. Filter rows by this company, basis, currency and category\./ })).toBeVisible();
  await expect(chart.getByRole('button', { name: /Filter rows: S001, LOCAL basis, JPY, category PO, open commitment JPY 12,500\.00;.*exact source 12500\.000000, 10 lines/ })).toBeVisible();
  await expect(chart.getByText('BHD 90.13', { exact: true })).toBeVisible();
  await expect(chart.getByText('JPY 12,500.00', { exact: true })).toBeVisible();
  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth), `Open Commitment Overview chart at ${width}px`).toBe(true);
    await expect(chart.getByRole('figure')).toHaveCount(6);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('tab', { name: 'Rows' }).click();
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  const rowsRegion = panel.getByRole('region', { name: 'Rows' });
  await expect(rowsRegion.getByText('Showing 1–50 of 201 rows')).toBeVisible();
  await expect(rowsRegion.locator('.report-rows-page-number')).toHaveText('Page 1 of 5');
  await expect(rowsRegion.getByRole('columnheader', { name: 'Open commitment' })).toHaveAttribute('aria-sort', 'descending');
  await expect(rowsRegion.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'none');
  await expect(rowsRegion.getByRole('button', { name: 'Next page' })).toBeEnabled();
  await expect(rowsRegion.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  await expect(panel.getByText('Synthetic company name must stay hidden')).toHaveCount(0);

  // Count only the report's own Groups $top=200 snapshot reads so the pinning
  // assertions below stay on the report read.
  const firstPage = requests.filter(({ path, search }) => path.endsWith('/Groups') && search.get('$top') === '200' && search.get('$skip') === '0');
  expect(firstPage).toHaveLength(1);
  expect(firstPage[0].search.get('companies')).toBe('S001');
  expect(firstPage[0].search.get('$select')).not.toContain('company_name');
  expect(firstPage[0].search.has('$filter')).toBe(false);
  expect(firstPage[0].search.has('expected_version')).toBe(false);

  expect(await violations(panel)).toEqual([]);
  await page.screenshot({ path: 'test-results/open-commitment-report-desktop.png' });

  // At desktop width the frame table genuinely fits (no horizontal scroll
  // wrapper), so its column headers stick below the top bar as the page scrolls.
  const groupsWrap = panel.getByRole('region', { name: 'Open Commitment groups table' });
  await expect(groupsWrap).not.toHaveClass(/report-frame-table-scroll-x/);
  const companyHeader = panel.getByRole('columnheader', { name: 'Company' });
  await groupsWrap.evaluate((element) => element.scrollIntoView({ block: 'start' }));
  await page.evaluate(() => globalThis.scrollBy(0, 300));
  const sticky = await companyHeader.evaluate((node) => {
    const style = globalThis.getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    const topbar = globalThis.document.querySelector('.topbar')?.getBoundingClientRect();
    return {
      position: style.position,
      top: rect.top,
      topbarBottom: topbar ? topbar.bottom : 0,
    };
  });
  expect(sticky.position).toBe('sticky');
  expect(sticky.top).toBeGreaterThanOrEqual(sticky.topbarBottom - 1);
  expect(sticky.top).toBeLessThan(sticky.topbarBottom + 40);
  await page.evaluate(() => globalThis.scrollTo(0, 0));

  // Page through to the last group (index 200) on page 5; every later page is
  // pinned to the version already on screen.
  for (const skip of [50, 100, 150, 200]) {
    const nextPage = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname.endsWith('/Groups') && url.searchParams.get('$skip') === String(skip);
    });
    await rowsRegion.getByRole('button', { name: 'Next page' }).click();
    await nextPage;
  }
  await expect(panel.getByRole('row', { name: /S001.*PO.*DOCUMENT.*AHQ.*200\.000000.*1$/ })).toBeVisible();
  const pages = requests.filter(({ path, search }) => path.endsWith('/Groups') && search.get('$skip') === '200');
  expect(pages).toHaveLength(1);
  expect(pages[0].search.get('$top')).toBe('50');
  expect(pages[0].search.get('expected_version')).toBe('8');
  expect(pages[0].search.get('$count')).toBe('true');
  await expect(rowsRegion.locator('.report-rows-page-number')).toHaveText('Page 5 of 5');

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
  await switchTheme(page, 'dark');
  expect(await violations(panel)).toEqual([]);

  await page.getByRole('tab', { name: 'Exports' }).click();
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

// AUD-01: the figure says what it covers, with the year only when the server gives it.
for (const [title, year, text] of [
  ['with the year the server gives', '2025', 'Receipts and invoices to end of 2025, order status as copied from SAP.'],
  ['without a year when the server gives none', null, 'Order status as copied from SAP.'],
]) {
  test(`Open Commitment says what the figure covers, ${title}`, async ({ page }) => {
    await mockOpenCommitment(page, {
      summary: { version: 8, readiness: 'ready', ledger_year: year, not_published: [], totals: [] },
    });
    await openReport(page);
    const panel = page.getByRole('region', { name: 'Open Commitment report' });
    await expect(panel.getByText(text, { exact: true })).toBeVisible();
    if (!year) await expect(panel.getByText(/Receipts and invoices to end of/)).toHaveCount(0);
  });
}

test('Open Commitment works without dashboard dates and does not imply an empty total', async ({ page }) => {
  const requests = await mockOpenCommitment(page, { groups: [] });
  await openReport(page, { dates: false });
  const panel = page.getByRole('region', { name: 'Open Commitment report' });
  await expect(panel.getByText('The global dashboard date range does not filter these groups.')).toBeVisible();
  await expect(panel.getByText('No Open Commitment groups were returned for this company scope.')).toBeVisible();
  await expect(panel.getByText('No group version was returned for this scope.')).toBeVisible();
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByText('Exports are available when a group version is returned for this scope.')).toBeVisible();
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  const read = requests.find(({ path, search }) => path.endsWith('/Groups') && search.get('$top') === '200' && search.get('$skip') === '0');
  expect(read.search.get('companies')).toBe('S001');
  expect(read.search.has('$filter')).toBe(false);
});

test('a version change during paging or export withholds prior Open Commitment groups', async ({ page }) => {
  await mockOpenCommitment(page, { groups: createGroups(201), failNextPageOnce: true });
  await openReport(page);
  const panel = page.getByRole('region', { name: 'Open Commitment report' });
  await expect(panel.getByText('Data version 8')).toBeVisible();
  await page.getByRole('tab', { name: 'Rows' }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('button', { name: 'Next page' })).toBeEnabled();
  await rows.getByRole('button', { name: 'Next page' }).click();
  await expect(panel.getByRole('alert')).toContainText('The data has changed since this view was loaded. Refresh to load the latest version.');
  await expect(panel.locator('tbody tr')).toHaveCount(0);
  await expect(panel.getByRole('row', { name: /S001.*PO.*DOCUMENT.*BHD.*90\.125000.*9$/ })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(panel.getByText('Data version 8')).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*PO.*DOCUMENT.*BHD.*90\.125000.*9$/ })).toBeVisible();

  await page.unroute(/\/odata\/v4\/open-commitment\//);
  await mockOpenCommitment(page, { groups: createGroups(1), failExportOnce: true });
  await page.getByRole('tab', { name: 'Exports' }).click();
  await panel.getByRole('button', { name: 'Export CSV' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous values are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
});

test('a chart bar slice re-queries Groups on the server and clearing it restores the unfiltered groups', async ({ page }) => {
  const requests = await mockOpenCommitment(page, { groups: createGroups(3) });
  await openReport(page);
  const panel = page.getByRole('region', { name: 'Open Commitment report' });
  await expect(panel.getByText('Data version 8')).toBeVisible();
  const sliceResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/open-commitment/Groups?') && response.url().includes('$filter='));
  await panel.getByRole('button', { name: /Filter rows: S001, DOCUMENT basis, BHD, category PO/ }).click();
  const sliceUrl = new URL((await sliceResponse).url());
  expect(sliceUrl.searchParams.get('$filter')).toBe("company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'BHD' and category eq 'PO'");
  expect(sliceUrl.searchParams.get('expected_version')).toBe('8');
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*PO.*DOCUMENT.*BHD.*90\.125000.*9$/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /LOCAL JPY/ })).toHaveCount(0);
  const groupsBeforeClear = requests.filter(({ path }) => path.endsWith('/Groups')).length;
  const cleared = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname.endsWith('/Groups') && !url.searchParams.has('$filter');
  });
  await page.getByRole('button', { name: 'Clear slice filter' }).click();
  const clearedUrl = new URL((await cleared).url());
  expect(clearedUrl.searchParams.get('expected_version')).toBe('8');
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toHaveCount(0);
  await expect(panel.getByRole('row', { name: /S001.*PO.*LOCAL.*JPY.*12500\.000000.*10$/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*PO.*DOCUMENT.*BHD.*90\.125000.*9$/ })).toBeVisible();
  expect(requests.filter(({ path }) => path.endsWith('/Groups'))).toHaveLength(groupsBeforeClear + 1);
});

// Pilot U2: the address keeps the tab and the selection, and nothing else.
const address = (page) => page.evaluate(() => decodeURIComponent(globalThis.location.hash));
const filterOf = (response) => new URL(response.url()).searchParams.get('$filter');

test('the address keeps the tab and selection, and a reload restores them', async ({ page }) => {
  await mockOpenCommitment(page, { groups: createGroups(3) });
  await openReport(page);
  const panel = page.getByRole('region', { name: 'Open Commitment report' });
  // The click reads the slice with its category, which the address does not keep. That read is answered before the
  // reload's own read is listened for, or it could be taken for it.
  const filtered = () => page.waitForResponse((response) => response.url().includes('/odata/v4/open-commitment/Groups?') && filterOf(response) !== null);
  const clicked = filtered();
  await panel.getByRole('button', { name: /Filter rows: S001, DOCUMENT basis, BHD, category PO/ }).click();
  await clicked;
  await expect.poll(() => address(page)).toBe('#/report/open-commitment/rows?slice=company=S001;basis=DOCUMENT;currency=BHD');

  const reread = filtered();
  await page.reload();
  expect(filterOf(await reread)).toBe("company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'BHD'");
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('button', { name: 'Clear slice filter' }).click();
  await expect.poll(() => address(page)).toBe('#/report/open-commitment/rows');
  await page.getByRole('tab', { name: 'Overview' }).click();
  await expect.poll(() => address(page)).toBe('#/report/open-commitment');
});

test('only the four published age bands and known keys stay in the address', async ({ page }) => {
  await mockOpenCommitment(page, { groups: createGroups(3) });
  await openReport(page);
  for (const [given, kept] of [
    ['company=S001;ageGroup=91-plus', 'company=S001;ageGroup=91-plus'],
    ['company=S001;ageGroup=7-12;supplier=V1', 'company=S001'],
    ['company=S999;currency=JPY;ageGroup=0-30', 'currency=JPY;ageGroup=0-30'],
  ]) {
    await page.evaluate((value) => {
      globalThis.location.hash = '#/report/open-commitment/rows?slice=' + encodeURIComponent(value);
    }, given);
    await expect.poll(() => address(page)).toBe('#/report/open-commitment/rows?slice=' + kept);
  }
});

test('switching directly to a second Open Commitment chart slice clears the first slice rows while loading', async ({ page }) => {
  const requests = await mockOpenCommitment(page, { groups: createGroups(3), holdSliceContaining: "'JPY'" });
  await openReport(page);
  const panel = page.getByRole('region', { name: 'Open Commitment report' });
  await expect(panel.getByText('Data version 8')).toBeVisible();
  const firstResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/open-commitment/Groups?') && response.url().includes('$filter=') && response.url().includes('BHD'));
  await panel.getByRole('button', { name: /Filter rows: S001, DOCUMENT basis, BHD, category PO/ }).click();
  await firstResponse;
  await expect(panel.getByRole('row', { name: /S001.*PO.*DOCUMENT.*BHD.*90\.125000.*9$/ })).toBeVisible();
  await page.getByRole('tab', { name: 'Overview' }).click();
  await expect(panel.getByRole('region', { name: 'Open commitment chart' }).getByRole('button', { name: /Filter rows: S001, LOCAL basis, JPY, category PO/ })).toBeVisible();
  const secondResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/open-commitment/Groups?') && response.url().includes('$filter=') && response.url().includes('JPY'));
  await panel.getByRole('button', { name: /Filter rows: S001, LOCAL basis, JPY, category PO/ }).click();
  await requests.sliceGate.started;
  const sliceRequests = requests.filter(({ path }) => path.endsWith('/Groups'));
  expect(sliceRequests.at(-1).search.get('$filter')).toContain("currency eq 'JPY'");
  await expect(page.locator('.report-frame-slice-chip')).toContainText('S001 · LOCAL · JPY · PO');
  await expect(panel.getByText('Loading filtered groups…')).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*PO.*DOCUMENT.*BHD.*90\.125000.*9$/ })).toHaveCount(0);
  await expect(panel.locator('tbody tr')).toHaveCount(0);
  requests.sliceGate.release();
  const secondUrl = new URL((await secondResponse).url());
  expect(secondUrl.searchParams.get('$filter')).toBe("company_code eq 'S001' and basis eq 'LOCAL' and currency eq 'JPY' and category eq 'PO'");
  expect(secondUrl.searchParams.get('expected_version')).toBe('8');
  await expect(panel.getByRole('row', { name: /S001.*PO.*LOCAL.*JPY.*12500\.000000.*10$/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /90[.]125000/ })).toHaveCount(0);
});

test('Rows sorts Groups on the server with aria-sort and a stable tie-break', async ({ page }) => {
  const requests = await mockOpenCommitment(page, { groups: createGroups(3) });
  await openReport(page);
  const panel = page.getByRole('region', { name: 'Open Commitment report' });
  await page.getByRole('tab', { name: 'Rows' }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('row', { name: /S001.*PO.*DOCUMENT.*BHD.*90\.125000.*9$/ })).toBeVisible();
  await expect(rows.getByRole('columnheader', { name: 'Open commitment' })).toHaveAttribute('aria-sort', 'descending');
  await expect(rows.getByRole('columnheader', { name: 'Lines' })).toHaveAttribute('aria-sort', 'none');
  await expect(rows.getByText(/Company currency first\. Sorted by Open commitment, descending; ties by Company, Currency, Category\./)).toBeVisible();
  const initial = requests.filter(({ path, search }) => path.endsWith('/Groups') && search.get('$top') === '50').at(-1);
  expect(initial.search.get('$orderby')).toBe('basis desc,open_commitment desc,company_code,currency,category');
  expect(initial.search.get('$top')).toBe('50');
  expect(initial.search.get('$skip')).toBe('0');
  expect(initial.search.get('$count')).toBe('true');
  expect(initial.search.get('$select')).not.toContain('company_name');

  // A new numeric column starts descending (highest count first), then flips.
  const descending = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname.endsWith('/Groups') && url.searchParams.get('$orderby') === 'line_count desc,company_code,basis,currency,category';
  });
  await rows.getByRole('button', { name: 'Lines' }).click();
  await descending;
  await expect(rows.getByRole('columnheader', { name: 'Lines' })).toHaveAttribute('aria-sort', 'descending');
  await expect(rows.getByRole('columnheader', { name: 'Open commitment' })).toHaveAttribute('aria-sort', 'none');
  await expect(rows.getByText(/Sorted by Lines, descending; ties by Company, Basis, Currency, Category\./)).toBeVisible();

  const ascending = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname.endsWith('/Groups') && url.searchParams.get('$orderby') === 'line_count,company_code,basis,currency,category';
  });
  await rows.getByRole('button', { name: 'Lines' }).click();
  await ascending;
  await expect(rows.getByRole('columnheader', { name: 'Lines' })).toHaveAttribute('aria-sort', 'ascending');
  await expect(rows.getByText(/Sorted by Lines, ascending; ties by Company, Basis, Currency, Category\./)).toBeVisible();
});

test('Rows quick chips filter Groups on the server, apply and clear explicitly, and offer no free-text search', async ({ page }) => {
  const groups = createGroups(3);
  const requests = await mockOpenCommitment(page, { groups });
  await openReport(page);
  const panel = page.getByRole('region', { name: 'Open Commitment report' });
  await page.getByRole('tab', { name: 'Rows' }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('row', { name: /S001.*PO.*DOCUMENT.*BHD.*90\.125000.*9$/ })).toBeVisible();
  await expect(rows.getByText(/No free-text search: the service has no text-search contract for these rows/)).toBeVisible();
  await expect(rows.getByRole('searchbox')).toHaveCount(0);
  await expect(rows.getByRole('textbox')).toHaveCount(0);
  await expect(rows.getByText(/Applied filters: none\./)).toBeVisible();
  const groupsBefore = requests.filter(({ path }) => path.endsWith('/Groups')).length;

  await rows.getByRole('group', { name: 'Company filter' }).getByRole('button', { name: 'S001', exact: true }).click();
  await rows.getByRole('group', { name: 'Basis filter' }).getByRole('button', { name: 'Document', exact: true }).click();
  await rows.getByRole('group', { name: 'Currency filter' }).getByRole('button', { name: 'BHD', exact: true }).click();
  await rows.getByRole('group', { name: 'Category filter' }).getByRole('button', { name: 'PO', exact: true }).click();
  expect(requests.filter(({ path }) => path.endsWith('/Groups'))).toHaveLength(groupsBefore);

  const applied = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname.endsWith('/Groups')
      && url.searchParams.get('$filter') === "company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'BHD' and category eq 'PO'";
  });
  await rows.getByRole('button', { name: 'Apply filters' }).click();
  const appliedUrl = new URL((await applied).url());
  expect(appliedUrl.searchParams.get('companies')).toBe('S001');
  expect(appliedUrl.searchParams.get('expected_version')).toBe('8');
  expect(appliedUrl.searchParams.get('$count')).toBe('true');
  await expect(rows.getByText(/Applied filters: Company: S001 · Basis: Document · Currency: BHD · Category: PO\./)).toBeVisible();
  await expect(panel.locator('.report-frame-slice-chip')).toContainText('S001 · DOCUMENT · BHD · PO');

  const cleared = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname.endsWith('/Groups') && !url.searchParams.has('$filter');
  });
  await rows.getByRole('button', { name: 'Clear filters' }).click();
  await cleared;
  await expect(rows.getByText(/Applied filters: none\./)).toBeVisible();
  await expect(panel.locator('.report-frame-slice-chip')).toHaveCount(0);
  await expect(rows.getByRole('row', { name: /S001.*PO.*LOCAL.*JPY.*12500\.000000.*10$/ })).toBeVisible();

  await rows.getByRole('group', { name: 'Basis filter' }).getByRole('button', { name: 'Local', exact: true }).click();
  await rows.getByRole('group', { name: 'Currency filter' }).getByRole('button', { name: 'BHD', exact: true }).click();
  const empty = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname.endsWith('/Groups')
      && url.searchParams.get('$filter') === "basis eq 'LOCAL' and currency eq 'BHD'";
  });
  await rows.getByRole('button', { name: 'Apply filters' }).click();
  await empty;
  await expect(rows.getByText('No Open Commitment groups match this slice.')).toBeVisible();
  await expect(rows.getByText('0 rows in this selection.')).toBeVisible();
});

test('Rows request errors stay per request and Retry recovers', async ({ page }) => {
  await mockOpenCommitment(page, { groups: createGroups(1), failRowsOnce: true });
  await openReport(page);
  const panel = page.getByRole('region', { name: 'Open Commitment report' });
  const rows = panel.getByRole('region', { name: 'Rows' });
  const alert = rows.getByRole('alert');
  await expect(alert).toContainText('Open Commitment groups could not be loaded: Service temporarily unavailable.');
  await expect(rows.getByRole('row', { name: /S001.*PO.*DOCUMENT.*BHD.*90\.125000.*9$/ })).toHaveCount(0);
  await alert.getByRole('button', { name: 'Retry rows' }).click();
  await expect(rows.getByRole('row', { name: /S001.*PO.*DOCUMENT.*BHD.*90\.125000.*9$/ })).toBeVisible();
  await expect(rows.getByRole('alert')).toHaveCount(0);
  await expect(rows.getByText('Showing 1–1 of 1 rows')).toBeVisible();
});
test('Open Commitment chart keeps missing, denied, partial, invalid and error states distinct and never appends an empty exact source', async ({ page }) => {
  const groups = [
    { version: 8, company_code: 'S001', category: 'VALID', basis: 'DOCUMENT', currency: 'EUR', open_commitment: '90.125000', line_count: 9 },
    { version: 8, company_code: 'S001', category: 'MISSING', basis: 'DOCUMENT', currency: 'EUR', open_commitment: null, line_count: 1 },
    { version: 8, company_code: 'S001', category: 'DENIED', basis: 'DOCUMENT', currency: 'EUR', open_commitment: '5.000000', line_count: 1, state: 'denied' },
    { version: 8, company_code: 'S001', category: 'PARTIAL', basis: 'DOCUMENT', currency: 'EUR', open_commitment: '10.000000', line_count: 2, open_commitment_state: 'partial', open_commitment_reason: 'December pending' },
    { version: 8, company_code: 'S001', category: 'INVALID', basis: 'DOCUMENT', currency: 'EUR', open_commitment: 'not-a-decimal', line_count: 1 },
    { version: 8, company_code: 'S001', category: 'ERROR', basis: 'DOCUMENT', currency: 'EUR', open_commitment: '2.000000', line_count: 1, state: 'error', open_commitment_reason: 'Service unavailable' },
  ];
  await mockOpenCommitment(page, { groups });
  await openReport(page);
  const panel = page.getByRole('region', { name: 'Open Commitment report' });
  const chart = panel.getByRole('region', { name: 'Open commitment chart' });
  await expect(chart.getByRole('figure')).toHaveCount(1);
  await expect(chart.getByText('EUR 90.13', { exact: true })).toBeVisible();
  await expect(chart.getByText('No value', { exact: true })).toBeVisible();
  await expect(chart.getByText('Access denied', { exact: true })).toBeVisible();
  await expect(chart.locator('.open-commitment-chart-amount .report-number-state-note').filter({ hasText: 'Partial data: December pending' })).toBeVisible();
  await expect(chart.getByText('Invalid value', { exact: true })).toBeVisible();
  await expect(chart.getByText('Could not load', { exact: true })).toBeVisible();
  await expect(chart.getByText('Not available')).toHaveCount(0);
  const chartText = await chart.innerText();
  expect(chartText).not.toMatch(/exact source (null|undefined)/i);

  const buttons = await chart.locator('.open-commitment-chart-bar-button').evaluateAll((nodes) => nodes.map((node) => ({
    name: node.getAttribute('aria-label') ?? '',
    title: node.getAttribute('title'),
  })));
  expect(buttons).toHaveLength(6);
  for (const button of buttons) {
    expect(button.name).not.toMatch(/exact source (null|undefined)/i);
    expect(button.title ?? '').not.toMatch(/exact source (null|undefined)/i);
  }
  const denied = buttons.find((button) => button.name.startsWith('Access denied'));
  expect(denied).toBeTruthy();
  expect(denied.name).not.toContain('S001');
  expect(denied.name).not.toContain('EUR');
  expect(denied.title).toBeNull();
  const missing = buttons.find((button) => button.name.includes('category MISSING'));
  expect(missing.name).toContain('No value was returned for this figure');
  expect(missing.title ?? '').not.toContain('exact source');
  const valid = buttons.find((button) => button.name.includes('category VALID'));
  expect(valid.name).toContain('exact source 90.125000');
  expect(valid.title).toContain('exact source 90.125000');
  await page.addScriptTag({ content: axe.source });
  const violations = await panel.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, nodes }) => ({ id, impact, targets: nodes.map((node) => node.target) }));
  });
  expect(violations).toEqual([]);
});
