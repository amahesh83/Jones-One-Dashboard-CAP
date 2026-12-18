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

const gate = () => {
  let release, started;
  return { wait: new Promise((resolve) => { release = resolve; }), started: new Promise((resolve) => { started = resolve; }), release: () => release(), start: () => started() };
};

async function mockOpenCommitment(page, { groups = createGroups(1), failNextPageOnce = false, failExportOnce = false, holdSliceContaining = null } = {}) {
  const requests = [];
  const sliceGate = gate();
  let nextPageFailed = false;
  let exportFailed = false;
  let heldSlice = false;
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
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: filtered.slice(skip, skip + top) }) });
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
  await openScope(page);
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
  await expect(panel.getByText(/The remaining obligation on each purchase order line after received and invoiced progress/)).toBeVisible();
  await expect(panel.getByText('How is this calculated?')).toHaveCount(1);
  await panel.getByText('How is this calculated?').click();
  await expect(panel.getByText('Valuation', { exact: true })).toBeVisible();
  await expect(panel.getByText(/No date dimension/)).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 PO DOCUMENT BHD 90.125000 9' })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 PO LOCAL JPY 12500.000000 10' })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 PO DOCUMENT AHQ 200.000000 1' })).toHaveCount(0);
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
  await expect(chart.getByRole('button', { name: 'Filter rows: S001, DOCUMENT basis, BHD, PO category, open commitment 90.125000 BHD, 9 lines. Filter rows by this company, basis, currency and category.' })).toBeVisible();
  await expect(chart.getByRole('button', { name: /Filter rows: S001, LOCAL basis, JPY, PO category, open commitment 12500[.]000000 JPY, 10 lines/ })).toBeVisible();
  await expect(chart.getByText('90.125000 BHD')).toBeVisible();
  await expect(chart.getByText('12500.000000 JPY')).toBeVisible();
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
  await expect(panel.getByRole('button', { name: 'More groups' })).toBeVisible();
  await expect(panel.getByText('Synthetic company name must stay hidden')).toHaveCount(0);

  // Home also reads open-commitment/summary after Show (Show stays on Home);
  // count only the report's own Groups $top=200 reads so the pinning
  // assertions below stay on the report read.
  const firstPage = requests.filter(({ path, search }) => path.endsWith('/Groups') && search.get('$top') === '200' && search.get('$skip') === '0');
  expect(firstPage).toHaveLength(1);
  expect(firstPage[0].search.get('companies')).toBe('S001');
  expect(firstPage[0].search.get('$select')).not.toContain('company_name');
  expect(firstPage[0].search.has('$filter')).toBe(false);
  expect(firstPage[0].search.has('expected_version')).toBe(false);

  expect(await violations(panel)).toEqual([]);
  await page.screenshot({ path: 'test-results/open-commitment-report-desktop.png' });

  await panel.getByRole('button', { name: 'More groups' }).click();
  await expect(panel.getByRole('row', { name: 'S001 PO DOCUMENT AHQ 200.000000 1' })).toBeVisible();
  const pages = requests.filter(({ path, search }) => path.endsWith('/Groups') && search.get('$top') === '200');
  expect(pages).toHaveLength(2);
  expect(pages[1].search.get('$skip')).toBe('200');
  expect(pages[1].search.get('expected_version')).toBe('8');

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
  await page.waitForFunction(() => {
    const tab = globalThis.document.querySelector('.report-frame .tab.active');
    return tab && globalThis.getComputedStyle(tab).color === 'rgb(232, 240, 251)';
  });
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
  await panel.getByRole('button', { name: 'More groups' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous values are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Refresh report' }).click();
  await expect(panel.getByText('Data version 8')).toBeVisible();

  await page.unroute(/\/odata\/v4\/open-commitment\//);
  await mockOpenCommitment(page, { groups: createGroups(1), failExportOnce: true });
  await page.getByRole('tab', { name: 'Exports' }).click();
  await panel.getByRole('button', { name: 'Export CSV' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous values are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
});

test('a chart bar slice re-queries Groups on the server and clearing it restores the snapshot groups', async ({ page }) => {
  const requests = await mockOpenCommitment(page, { groups: createGroups(3) });
  await openReport(page);
  const panel = page.getByRole('region', { name: 'Open Commitment report' });
  await expect(panel.getByText('Data version 8')).toBeVisible();
  const sliceResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/open-commitment/Groups?') && response.url().includes('$filter='));
  await panel.getByRole('button', { name: /Filter rows: S001, DOCUMENT basis, BHD, PO category/ }).click();
  const sliceUrl = new URL((await sliceResponse).url());
  expect(sliceUrl.searchParams.get('$filter')).toBe("company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'BHD' and category eq 'PO'");
  expect(sliceUrl.searchParams.get('expected_version')).toBe('8');
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 PO DOCUMENT BHD 90.125000 9' })).toBeVisible();
  await expect(panel.getByRole('row', { name: /LOCAL JPY/ })).toHaveCount(0);
  const groupsBeforeClear = requests.filter(({ path }) => path.endsWith('/Groups')).length;
  await page.getByRole('button', { name: 'Clear slice filter' }).click();
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toHaveCount(0);
  await expect(panel.getByRole('row', { name: 'S001 PO LOCAL JPY 12500.000000 10' })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 PO DOCUMENT BHD 90.125000 9' })).toBeVisible();
  expect(requests.filter(({ path }) => path.endsWith('/Groups'))).toHaveLength(groupsBeforeClear);
});

test('switching directly to a second Open Commitment chart slice clears the first slice rows while loading', async ({ page }) => {
  const requests = await mockOpenCommitment(page, { groups: createGroups(3), holdSliceContaining: "'JPY'" });
  await openReport(page);
  const panel = page.getByRole('region', { name: 'Open Commitment report' });
  await expect(panel.getByText('Data version 8')).toBeVisible();
  const firstResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/open-commitment/Groups?') && response.url().includes('$filter=') && response.url().includes('BHD'));
  await panel.getByRole('button', { name: /Filter rows: S001, DOCUMENT basis, BHD, PO category/ }).click();
  await firstResponse;
  await expect(panel.getByRole('row', { name: 'S001 PO DOCUMENT BHD 90.125000 9' })).toBeVisible();
  await page.getByRole('tab', { name: 'Overview' }).click();
  await expect(panel.getByRole('region', { name: 'Open commitment chart' }).getByRole('button', { name: /Filter rows: S001, LOCAL basis, JPY, PO category/ })).toBeVisible();
  const secondResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/open-commitment/Groups?') && response.url().includes('$filter=') && response.url().includes('JPY'));
  await panel.getByRole('button', { name: /Filter rows: S001, LOCAL basis, JPY, PO category/ }).click();
  await requests.sliceGate.started;
  const sliceRequests = requests.filter(({ path }) => path.endsWith('/Groups'));
  expect(sliceRequests.at(-1).search.get('$filter')).toContain("currency eq 'JPY'");
  await expect(page.locator('.report-frame-slice-chip')).toContainText('S001 · LOCAL · JPY · PO');
  await expect(panel.getByText('Loading filtered groups…')).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 PO DOCUMENT BHD 90.125000 9' })).toHaveCount(0);
  await expect(panel.getByRole('table')).toHaveCount(0);
  requests.sliceGate.release();
  const secondUrl = new URL((await secondResponse).url());
  expect(secondUrl.searchParams.get('$filter')).toBe("company_code eq 'S001' and basis eq 'LOCAL' and currency eq 'JPY' and category eq 'PO'");
  expect(secondUrl.searchParams.get('expected_version')).toBe('8');
  await expect(panel.getByRole('row', { name: 'S001 PO LOCAL JPY 12500.000000 10' })).toBeVisible();
  await expect(panel.getByRole('row', { name: /90[.]125000/ })).toHaveCount(0);
});
