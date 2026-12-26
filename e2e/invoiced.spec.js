// Smoke test: choose companies, see the card, its standard notes and calculation, the rows, and export them.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// These tests exercise explicit Company currency; save that explicit choice ('0') before the app loads.
// The fresh-browser Group EUR default is covered by home-next-default-eur.spec.js.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { globalThis.sessionStorage.setItem('jod-group-eur', '0'); });
});

async function violations(panel) {
  return panel.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, help, nodes }) => ({
      id, impact, help, targets: nodes.map((node) => node.target),
    }));
  });
}

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

test('card, explanation, rows and export', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });

  // Nothing is chosen until the user chooses.
  await openScope(page);
  await expect(page.getByRole('button', { name: 'Show' })).toBeDisabled();
  await page.getByLabel('All companies I can access').check();
  await page.getByRole('button', { name: 'Show' }).click();

  const card = page.getByRole('region', { name: 'Invoiced', exact: true });
  await expect(card.getByRole('cell', { name: 'BHD' }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Invoiced', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.locator('.report-title-definition')).toHaveText(/PO and non-PO origins stay separate/);
  await expect(card.getByText('How is this calculated?')).toHaveCount(1);
  await card.getByText('How is this calculated?').click();
  await expect(card.getByText(/Data version 1,/)).toBeVisible();
  await expect(card.getByText('Valuation', { exact: true })).toBeVisible();
  await expect(card.getByText(/down payments are not invoices/i)).toBeVisible();
  await expect(card.getByText('Date rule', { exact: true })).toBeVisible();
  await expect(card.getByText('As of', { exact: true })).toBeVisible();

  const rows = page.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('row')).toHaveCount(6); // the heading and five lines
  // The paged rows table no longer tells users to focus and scroll it.
  await expect(rows.getByText(/Focus and scroll this table/)).toHaveCount(0);

  // The rows wrapper is a keyboard-focusable scroll region at narrow widths;
  // it never adds a vertical scrollbar duplicating the page scroll.
  const rowsTable = page.getByRole('region', { name: 'Invoiced rows table' });
  for (const width of [680, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await rowsTable.evaluate((element) => { element.scrollLeft = 0; });
    await rowsTable.focus();
    await expect(rowsTable).toBeFocused();
    await rowsTable.press('ArrowRight');
    const dimensions = await rowsTable.evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      scrollLeft: element.scrollLeft,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
    }));
    expect(dimensions.scrollHeight, `invoiced rows vertical fit at ${width}px`)
      .toBeLessThanOrEqual(dimensions.clientHeight + 1);
    if (width === 320) expect(dimensions.scrollWidth).toBeGreaterThan(dimensions.clientWidth);
    if (dimensions.scrollWidth > dimensions.clientWidth) {
      expect(dimensions.scrollLeft, `invoiced rows scroll at ${width}px`).toBeGreaterThan(0);
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });

  // Exports live only on the Exports tab, not on Overview.
  await expect(page.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Exports' }).click();
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const exportDialog = page.getByRole('dialog', { name: 'Export Invoiced' });
  await expect(exportDialog).toBeVisible();
  const download = page.waitForEvent('download');
  await exportDialog.getByRole('button', { name: 'Download CSV' }).click();
  expect((await download).suggestedFilename()).toBe('jod_invoiced_v1.csv');
  await expect(exportDialog).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('tabs switch panels, a bar slice filters rows on the server, and the drawer closes with Esc', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await openScope(page);
  await page.getByLabel('All companies I can access').check();
  await page.getByRole('button', { name: 'Show' }).click();

  const card = page.getByRole('region', { name: 'Invoiced', exact: true });
  await expect(card.getByRole('heading', { name: 'Invoiced by company' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);

  // Only the mounted (active) panel is referenced by its tab.
  const overviewPanelId = await page.getByRole('tab', { name: 'Overview' }).getAttribute('aria-controls');
  expect(overviewPanelId).toBeTruthy();
  await expect(page.locator(`#${overviewPanelId}`)).toBeVisible();
  for (const name of ['Rows', 'Exports']) {
    await expect(page.getByRole('tab', { name })).not.toHaveAttribute('aria-controls', /.+/);
  }

  // A company bar sets a slice and re-queries Lines on the server with $filter.
  // Predicate on the sliced $filter (GET, company + currency + origin) so the
  // still-in-flight initial unfiltered Overview Lines response cannot satisfy it.
  const slicedResponse = page.waitForResponse((response) => {
    if (response.request().method() !== 'GET' || !response.url().includes('/odata/v4/invoiced/Lines?')) return false;
    const filter = new URL(response.url()).searchParams.get('$filter') ?? '';
    return filter.includes('company_code eq')
      && /currency_(document|local) eq '[A-Z]{3}'/.test(filter)
      && filter.includes('origin eq');
  });
  await card.locator('button.company-bar-row').first().click();
  const filter = new URL((await slicedResponse).url()).searchParams.get('$filter');
  expect(filter).toContain('company_code eq');
  expect(filter).toMatch(/currency_(document|local) eq '[A-Z]{3}'/);
  expect(filter).toContain('origin eq');
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-controls', /-panel-rows$/);
  await expect(page.getByRole('tab', { name: 'Overview' })).not.toHaveAttribute('aria-controls', /.+/);
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Rows' }).getByRole('row').first()).toBeVisible();

  // Keyboard: a row button opens the drawer; Tab cycles inside it (never
  // behind the backdrop), Esc closes it and returns focus to the row.
  const rowButton = page.getByRole('region', { name: 'Rows' })
    .getByRole('button', { name: /View details for document/ }).first();
  await rowButton.click();
  const dialog = page.getByRole('dialog', { name: 'Invoice line details' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toBeFocused();
  const closeButton = dialog.getByRole('button', { name: 'Close row details' });
  await page.keyboard.press('Tab');
  await expect(closeButton).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(closeButton).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(closeButton).toBeFocused();

  // The open drawer passes axe in both themes.
  await page.addScriptTag({ content: axe.source });
  expect(await violations(dialog)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(rowButton).toBeFocused();
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await rowButton.click();
  await expect(dialog).toBeVisible();
  expect(await violations(dialog)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(rowButton).toBeFocused();

  // Clearing the slice restores the unfiltered Lines query. Predicate on the
  // absence of the slice predicates so it cannot match a sliced response.
  const clearedResponse = page.waitForResponse((response) => {
    if (response.request().method() !== 'GET' || !response.url().includes('/odata/v4/invoiced/Lines?')) return false;
    const filter = new URL(response.url()).searchParams.get('$filter') ?? '';
    return !filter.includes('company_code eq') && !filter.includes('origin eq');
  });
  await page.getByRole('button', { name: 'Clear slice filter' }).click();
  expect(new URL((await clearedResponse).url()).searchParams.get('$filter')).toBeNull();
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export Excel' })).toBeVisible();
  await page.getByRole('tab', { name: 'Overview' }).click();
  await expect(card.getByRole('heading', { name: 'Invoiced by company' })).toBeVisible();
});

test('a direct month slice link shows the month chip, filters rows and Clear month keeps the company scope', async ({ page }) => {
  const linesUrls = [];
  const summaryUrls = [];
  page.on('request', (request) => {
    if (request.url().includes('/odata/v4/invoiced/Lines?')) linesUrls.push(request.url());
    if (request.url().includes('/odata/v4/invoiced/summary(')) summaryUrls.push(request.url());
  });
  await page.goto('/#/report/invoiced/rows?slice=month%3D2026-01');
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByLabel('Posted from').fill('2026-01-01');
  await page.getByLabel('Posted to').fill('2026-02-28');
  await page.getByRole('button', { name: 'Show' }).click();

  const scope = page.getByRole('region', { name: 'Applied scope' });
  const monthChip = page.locator('.invoiced-month-chip');
  await expect(monthChip).toBeVisible();
  await expect(monthChip).toContainText('January 2026');
  await expect(monthChip.getByRole('button', { name: 'Clear month' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(scope).toContainText('Applied company scope: S001');
  await expect(scope).toContainText('Applied invoice posting-date range: 1 Jan 2026 to 28 Feb 2026 (inclusive)');
  await expect(scope).toContainText('Currency basis: Document and local, shown separately per currency.');

  const rows = page.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('cell', { name: 'S001', exact: true }).first()).toBeVisible();
  // The month slice narrows the server filter to January only inside the global range.
  await expect.poll(() => linesUrls.some((url) => new URL(url).searchParams.get('$filter')
    === 'posting_date ge 2026-01-01 and posting_date le 2026-01-31')).toBe(true);
  const filteredUrl = new URL(linesUrls.find((url) => new URL(url).searchParams.get('$filter')
    === 'posting_date ge 2026-01-01 and posting_date le 2026-01-31'));
  expect(filteredUrl.searchParams.get('companies')).toBe('S001');
  expect(filteredUrl.searchParams.get('expected_version')).toMatch(/^\d+$/);
  await expect.poll(() => summaryUrls.length).toBe(1);
  expect(summaryUrls[0]).toContain('date_from=2026-01-01');
  expect(summaryUrls[0]).toContain('date_to=2026-02-28');
  await expect.poll(() => page.evaluate(() => decodeURIComponent(globalThis.location.hash)))
    .toBe('#/report/invoiced/rows?slice=month=2026-01');

  const cleared = page.waitForResponse((response) => {
    if (response.request().method() !== 'GET' || !response.url().includes('/odata/v4/invoiced/Lines?')) return false;
    return new URL(response.url()).searchParams.get('$filter')
      === 'posting_date ge 2026-01-01 and posting_date le 2026-02-28';
  });
  await monthChip.getByRole('button', { name: 'Clear month' }).click();
  const clearedUrl = new URL((await cleared).url());
  expect(clearedUrl.searchParams.get('companies')).toBe('S001');
  expect(clearedUrl.searchParams.get('$filter')).toBe('posting_date ge 2026-01-01 and posting_date le 2026-02-28');
  await expect(page.locator('.invoiced-month-chip')).toHaveCount(0);
  // Company scope, global posting period and currency basis are untouched.
  await expect(scope).toContainText('Applied company scope: S001');
  await expect(scope).toContainText('Applied invoice posting-date range: 1 Jan 2026 to 28 Feb 2026 (inclusive)');
  await expect(scope).toContainText('Currency basis: Document and local, shown separately per currency.');
  await expect.poll(() => summaryUrls.length).toBe(1);
  await expect.poll(() => page.evaluate(() => globalThis.location.hash)).toBe('#/report/invoiced/rows');
  await expect(rows.getByRole('cell', { name: 'S001', exact: true }).first()).toBeVisible();
});

test('browser Back and Forward restore the report tab, slice chip and filtered rows', async ({ page }) => {
  await page.goto('/#/report/invoiced/rows?slice=month%3D2026-01');
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();

  const monthChip = page.locator('.invoiced-month-chip');
  const rows = page.getByRole('region', { name: 'Rows' });
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(monthChip).toContainText('January 2026');
  await expect(rows.getByRole('cell', { name: 'S001', exact: true }).first()).toBeVisible();

  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(page.getByRole('tab', { name: 'Exports' })).toHaveAttribute('aria-selected', 'true');
  await expect(monthChip).toContainText('January 2026');
  await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => decodeURIComponent(globalThis.location.hash)))
    .toBe('#/report/invoiced/exports?slice=month=2026-01');

  const restoredLines = page.waitForResponse((response) => response.request().method() === 'GET'
    && response.url().includes('/odata/v4/invoiced/Lines?')
    && new URL(response.url()).searchParams.get('$filter') === 'posting_date ge 2026-01-01 and posting_date le 2026-01-31');
  await page.goBack();
  await restoredLines;
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(monthChip).toContainText('January 2026');
  await expect(rows.getByRole('cell', { name: 'S001', exact: true }).first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => decodeURIComponent(globalThis.location.hash)))
    .toBe('#/report/invoiced/rows?slice=month=2026-01');

  await page.goForward();
  await expect(page.getByRole('tab', { name: 'Exports' })).toHaveAttribute('aria-selected', 'true');
  await expect(monthChip).toContainText('January 2026');
  await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => decodeURIComponent(globalThis.location.hash)))
    .toBe('#/report/invoiced/exports?slice=month=2026-01');
});

// scope.jsx marks each date input required while the other has a value, so the
// shell cannot submit a one-sided posting-date range; only complete pairs reach postingBounds.
test('a month slice outside the global posting-date range shows an honest no-match state without widening the scope', async ({ page }) => {
  const linesRequests = [];
  const summaryUrls = [];
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, async (route) => {
    summaryUrls.push(route.request().url());
    await route.fulfill({ json: {
      readiness: 'ready', version: 12, covered_from: '2026-01-01', covered_to: '2026-03-31', not_published: [],
      totals: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '10.000000', lines: 1 }],
    } });
  });
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({
    json: { version: 12, not_published: [], groups: [] },
  }));
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, (route) => {
    linesRequests.push(route.request().url());
    return route.fulfill({ json: { value: [] } });
  });
  await page.goto('/#/report/invoiced/rows?slice=month%3D2026-01');
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByLabel('Posted from').fill('2026-02-01');
  await page.getByLabel('Posted to').fill('2026-02-28');
  await page.getByRole('button', { name: 'Show' }).click();

  await expect(page.locator('.invoiced-month-chip')).toContainText('January 2026');
  const rows = page.getByRole('region', { name: 'Rows' });
  await expect(rows.getByText('No invoice lines: January 2026 is outside the selected posting-date range 1 Feb 2026 to 28 Feb 2026. The scope is not widened.')).toBeVisible();
  await expect.poll(() => summaryUrls.length).toBe(1);
  expect(summaryUrls[0]).toContain('date_from=2026-02-01');
  expect(summaryUrls[0]).toContain('date_to=2026-02-28');
  expect(summaryUrls[0]).not.toContain('2026-01-01');
  expect(linesRequests).toEqual([]);
});

test('a late Lines response from the previous slice cannot overwrite the new slice', async ({ page }) => {
  let releaseOld;
  let startOld;
  let oldFinished;
  const oldGate = new Promise((resolve) => { releaseOld = resolve; });
  const oldStarted = new Promise((resolve) => { startOld = resolve; });
  const oldHandlerFinished = new Promise((resolve) => { oldFinished = resolve; });
  const row = (document_key) => ({
    company_code: 'S001', posting_date: '2026-01-15', document_key, line_key: '1',
    net_document: '10.00', currency_document: 'BHD', net_local: '1.00', currency_local: 'BHD',
  });
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => route.fulfill({ json: {
    readiness: 'ready', version: 13, covered_from: '2026-01-01', covered_to: '2026-03-31', not_published: [],
    totals: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '10.00', lines: 1 }],
  } }));
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({
    json: { version: 13, not_published: [], groups: [] },
  }));
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, async (route) => {
    const filter = new URL(route.request().url()).searchParams.get('$filter') ?? '';
    if (filter.includes('2026-01-01')) {
      startOld();
      await oldGate;
      try {
        await route.fulfill({ json: { value: [row('OLD-LATE-ROW')] } });
      } catch { /* the obsolete request is expected to be aborted when the slice changes */ }
      oldFinished();
      return;
    }
    await route.fulfill({ json: { value: [row('NEW-ROW')] } });
  });
  await page.goto('/#/report/invoiced/rows?slice=month%3D2026-01');
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
  await oldStarted;

  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced/rows?slice=month%3D2026-03'; });
  const rows = page.getByRole('region', { name: 'Rows' });
  await expect(page.locator('.invoiced-month-chip')).toContainText('March 2026');
  await expect(rows.getByRole('cell', { name: 'NEW-ROW', exact: true })).toBeVisible();
  releaseOld();
  await oldHandlerFinished;
  await expect(rows.getByText('OLD-LATE-ROW')).toHaveCount(0);
  await expect(rows.getByRole('cell', { name: 'NEW-ROW', exact: true })).toBeVisible();
});

test('Rows sorts on the server with aria-sort and pages with a truthful total and page count', async ({ page }) => {
  const summary = {
    readiness: 'ready', version: 31, covered_from: '2026-01-01', covered_to: '2026-03-31', not_published: [],
    totals: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '10.00', lines: 120 }],
  };
  const lines = Array.from({ length: 120 }, (_, index) => ({
    company_code: 'S001', posting_date: '2026-02-03', document_key: `DOC-${String(index + 1).padStart(3, '0')}`,
    line_key: '1', origin: 'PO', net_document: '10.00', currency_document: 'BHD', net_local: '20.00', currency_local: 'BHD',
  }));
  const requests = [];
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => route.fulfill({ json: summary }));
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({ json: { version: 31, not_published: [], groups: [] } }));
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const top = Number(url.searchParams.get('$top'));
    const skip = Number(url.searchParams.get('$skip'));
    return route.fulfill({ json: { '@odata.count': lines.length, value: lines.slice(skip, skip + top) } });
  });
  await page.goto('/#/report/invoiced/rows');
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();

  const rows = page.getByRole('region', { name: 'Rows' });
  await expect(rows.getByText('Showing 1–50 of 120 rows')).toBeVisible();
  await expect(rows.locator('.report-rows-page-number')).toHaveText('Page 1 of 3');
  await expect(rows.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  await expect(rows.getByRole('button', { name: 'Next page' })).toBeEnabled();

  // At desktop width the table fits, so it has no horizontal scroll region;
  // its column headers stick below the top bar while the page scrolls.
  const rowsTableRegion = rows.getByRole('region', { name: 'Invoiced rows table' });
  await expect(rowsTableRegion).not.toHaveClass(/report-rows-scroll-x/);
  const companyHeader = rows.getByRole('columnheader', { name: 'Company' });
  await rowsTableRegion.evaluate((element) => element.scrollIntoView({ block: 'start' }));
  await page.evaluate(() => globalThis.scrollBy(0, 300));
  const sticky = await companyHeader.evaluate((node) => {
    const style = globalThis.getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    const topbar = globalThis.document.querySelector('.topbar')?.getBoundingClientRect();
    return {
      position: style.position,
      top: rect.top,
      topbarBottom: topbar ? topbar.bottom : 0,
      backgroundColor: style.backgroundColor,
    };
  });
  expect(sticky.position).toBe('sticky');
  expect(sticky.top).toBeGreaterThanOrEqual(sticky.topbarBottom - 1);
  expect(sticky.top).toBeLessThan(sticky.topbarBottom + 40);
  expect(sticky.backgroundColor).toMatch(/^rgb\(/);
  await page.evaluate(() => globalThis.scrollTo(0, 0));
  expect(requests[0].searchParams.get('$orderby')).toBe('posting_date desc,company_code,document_key,line_key');
  expect(requests[0].searchParams.get('$top')).toBe('50');
  expect(requests[0].searchParams.get('$skip')).toBe('0');
  expect(requests[0].searchParams.get('$count')).toBe('true');
  await expect(rows.getByRole('columnheader', { name: 'Posted' })).toHaveAttribute('aria-sort', 'descending');
  await expect(rows.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'none');
  await expect(rows.getByText(/Sorted by Posted, descending/)).toBeVisible();
  await expect(rows.getByLabel('Sort by')).toHaveValue('posting_date:desc');

  const ascResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/Lines?')
    && new URL(response.url()).searchParams.get('$orderby') === 'posting_date,company_code,document_key,line_key');
  await rows.getByRole('button', { name: 'Posted' }).click();
  await ascResponse;
  await expect(rows.getByRole('columnheader', { name: 'Posted' })).toHaveAttribute('aria-sort', 'ascending');
  await expect(rows.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'none');
  await expect(rows.getByText(/Sorted by Posted, ascending/)).toBeVisible();

  const descResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/Lines?')
    && new URL(response.url()).searchParams.get('$orderby') === 'posting_date desc,company_code,document_key,line_key');
  await rows.getByRole('button', { name: 'Posted' }).click();
  await descResponse;
  await expect(rows.getByRole('columnheader', { name: 'Posted' })).toHaveAttribute('aria-sort', 'descending');
  await expect(rows.getByText(/Sorted by Posted, descending/)).toBeVisible();

  const page2Response = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/Lines?')
    && new URL(response.url()).searchParams.get('$skip') === '50');
  await rows.getByRole('button', { name: 'Next page' }).click();
  await page2Response;
  await expect(rows.getByText('Showing 51–100 of 120 rows')).toBeVisible();
  await expect(rows.locator('.report-rows-page-number')).toHaveText('Page 2 of 3');
  const page3Response = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/Lines?')
    && new URL(response.url()).searchParams.get('$skip') === '100');
  await rows.getByRole('button', { name: 'Next page' }).click();
  await page3Response;
  await expect(rows.getByText('Showing 101–120 of 120 rows')).toBeVisible();
  await expect(rows.locator('.report-rows-page-number')).toHaveText('Page 3 of 3');
  await expect(rows.getByRole('button', { name: 'Next page' })).toBeDisabled();
  await expect(rows.getByRole('button', { name: 'Previous page' })).toBeEnabled();

  const resizeResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/Lines?')
    && new URL(response.url()).searchParams.get('$top') === '25');
  await rows.getByLabel('Rows per page').selectOption('25');
  await resizeResponse;
  await expect(rows.getByText('Showing 1–25 of 120 rows')).toBeVisible();
  await expect(rows.locator('.report-rows-page-number')).toHaveText('Page 1 of 5');
  expect(requests.at(-1).searchParams.get('$skip')).toBe('0');
});

test('Rows quick chips and currency filter apply on the server, clear, and offer no free-text search', async ({ page }) => {
  const summary = {
    readiness: 'ready', version: 32, covered_from: '2026-01-01', covered_to: '2026-03-31', not_published: [],
    totals: [
      { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '10.00', lines: 1 },
      { company_code: 'S002', basis: 'DOCUMENT', currency: 'JPY', origin: 'NON_PO', total: '20.00', lines: 1 },
    ],
  };
  const row = (company_code, document_key) => ({
    company_code, posting_date: '2026-02-03', document_key, line_key: '1', origin: 'PO',
    net_document: '10.00', currency_document: 'BHD', net_local: '20.00', currency_local: 'JPY',
  });
  const requests = [];
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => route.fulfill({ json: summary }));
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({ json: { version: 32, not_published: [], groups: [] } }));
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const filter = url.searchParams.get('$filter') ?? '';
    const selectedCompany = /company_code eq '([^']+)'/.exec(filter)?.[1] ?? 'S001';
    return route.fulfill({ json: { '@odata.count': 1, value: [row(selectedCompany, `FILTER-${requests.length}`)] } });
  });
  await page.goto('/#/report/invoiced/rows');
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await openScope(page);
  await page.getByLabel('All companies I can access').check();
  await page.getByRole('button', { name: 'Show' }).click();

  const rows = page.getByRole('region', { name: 'Rows' });
  await expect(rows.locator('.report-rows-search-hint')).toHaveText('Searches the one row.');
  await expect(rows.getByLabel('Search loaded rows')).toBeVisible();
  await expect(rows.getByRole('searchbox')).toHaveCount(1);
  await expect.poll(() => requests.length).toBe(1);
  expect(requests[0].searchParams.has('$filter')).toBe(false);

  await rows.getByRole('group', { name: 'Company filter' }).getByRole('button', { name: 'S001', exact: true }).click();
  await rows.getByRole('group', { name: 'Basis filter' }).getByRole('button', { name: 'Document' }).click();
  await rows.getByRole('group', { name: 'Currency filter' }).getByRole('button', { name: 'BHD', exact: true }).click();
  await rows.getByRole('group', { name: 'Origin filter' }).getByRole('button', { name: 'PO', exact: true }).click();
  expect(requests).toHaveLength(1); // draft chips do not query until Apply

  const applied = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/Lines?')
    && new URL(response.url()).searchParams.get('$filter')
      === "company_code eq 'S001' and currency_document eq 'BHD' and origin eq 'PO'");
  await rows.getByRole('button', { name: 'Apply filters' }).click();
  const appliedUrl = new URL((await applied).url());
  expect(appliedUrl.searchParams.get('companies')).toBe('all');
  await expect(rows.getByText(/Applied filters: Company: S001 · Basis: Document · Currency: BHD · Origin: PO\./)).toBeVisible();
  await expect(rows.getByRole('group', { name: 'Currency filter' })
    .getByRole('button', { name: 'BHD', exact: true })).toHaveAttribute('aria-pressed', 'true');

  const cleared = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/Lines?')
    && new URL(response.url()).searchParams.get('$filter') === null);
  await rows.getByRole('button', { name: 'Clear filters' }).click();
  await cleared;
  await expect(rows.getByText(/Applied filters: none\./)).toBeVisible();
  await expect(rows.getByRole('group', { name: 'Company filter' })
    .getByRole('button', { name: 'S001', exact: true })).toHaveAttribute('aria-pressed', 'false');

  await rows.getByRole('group', { name: 'Basis filter' }).getByRole('button', { name: 'Local' }).click();
  await rows.getByRole('group', { name: 'Currency filter' }).getByRole('button', { name: 'JPY', exact: true }).click();
  const local = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/Lines?')
    && new URL(response.url()).searchParams.get('$filter') === "currency_local eq 'JPY'");
  await rows.getByRole('button', { name: 'Apply filters' }).click();
  await local;
});

test('Rows request errors are shown in the table and Retry recovers', async ({ page }) => {
  const summary = {
    readiness: 'ready', version: 33, covered_from: '2026-01-01', covered_to: '2026-03-31', not_published: [],
    totals: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '10.00', lines: 1 }],
  };
  const row = {
    company_code: 'S001', posting_date: '2026-02-03', document_key: 'RETRY-ROW', line_key: '1',
    net_document: '10.00', currency_document: 'BHD', net_local: '20.00', currency_local: 'BHD',
  };
  let calls = 0;
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => route.fulfill({ json: summary }));
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({ json: { version: 33, not_published: [], groups: [] } }));
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, (route) => {
    calls += 1;
    if (calls === 1) {
      return route.fulfill({
        status: 503, contentType: 'application/json',
        body: JSON.stringify({ error: { message: 'Service temporarily unavailable', code: 'Unavailable' } }),
      });
    }
    return route.fulfill({ json: { '@odata.count': 1, value: [row] } });
  });
  await page.goto('/#/report/invoiced/rows');
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();

  const rows = page.getByRole('region', { name: 'Rows' });
  const alert = rows.getByRole('alert');
  await expect(alert).toContainText('Rows could not be loaded: Service temporarily unavailable.');
  await expect(rows.getByRole('cell', { name: 'RETRY-ROW', exact: true })).toHaveCount(0);
  await alert.getByRole('button', { name: 'Retry rows' }).click();
  await expect(rows.getByRole('cell', { name: 'RETRY-ROW', exact: true })).toBeVisible();
  await expect(rows.getByRole('alert')).toHaveCount(0);
  await expect(rows.getByText('Showing 1–1 of 1 rows')).toBeVisible();
});

test('Invoiced target report shell: back link, question, date semantics, coverage, basis control, loaded search and Continue exploring', async ({ page }) => {
  const summary = {
    readiness: 'ready', version: 61, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [],
    totals: [
      { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '100.00', lines: 1 },
      { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'NON_PO', total: '2000', lines: 1 },
    ],
  };
  const lines = [
    { company_code: 'S001', posting_date: '2026-01-10', document_key: 'DOC-KEEP', line_key: '1', origin: 'PO', net_document: '100.00', currency_document: 'BHD', net_local: '2000', currency_local: 'JPY' },
    { company_code: 'S001', posting_date: '2026-01-11', document_key: 'DOC-OTHER', line_key: '1', origin: 'NON_PO', net_document: '10.00', currency_document: 'BHD', net_local: '200', currency_local: 'JPY' },
  ];
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => route.fulfill({ json: summary }));
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({ json: { version: 61, not_published: [], groups: [] } }));
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, (route) => route.fulfill({ json: { '@odata.count': lines.length, value: lines } }));
  await page.goto('/#/report/invoiced');
  const panel = page.getByRole('region', { name: 'Invoiced', exact: true });
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByLabel('Posted from').fill('2026-01-01');
  await page.getByLabel('Posted to').fill('2026-01-31');
  await page.getByRole('button', { name: 'Show' }).click();

  await expect(panel.getByRole('link', { name: /Finance & Payables/ })).toHaveAttribute('href', '#/area/payables');
  await expect(panel.getByRole('button', { name: 'Pin Invoiced' })).toBeVisible();
  await expect(panel.getByRole('button', { name: /Definition/ })).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Which invoices came through without a PO?' })).toBeVisible();
  await expect(panel.getByText('Posting date · 1 Jan 2026 to 31 Jan 2026 inclusive')).toBeVisible();
  await expect(panel.getByRole('button', { name: '1 / 1 reporting' })).toBeVisible();
  await expect(panel.getByText('2 published total groups')).toBeVisible();
  await expect(panel.getByText('2 invoice lines in this selection')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Continue exploring' })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Invoiced by company' })).toHaveAttribute('href', '#/report/invoiced-by-company');
  await expect(panel.getByRole('link', { name: 'Spend by supplier class' })).toHaveAttribute('href', '#/report/supplier-classes');
  await expect(panel.getByRole('link', { name: 'Invoice Timing' })).toHaveAttribute('href', '#/report/invoice-timing');

  await panel.locator('.report-frame-company').click();
  await expect(page.getByRole('dialog', { name: 'Report scope' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Report scope' })).toHaveCount(0);

  const basis = panel.getByRole('group', { name: 'Currency basis' });
  await expect(basis.getByRole('button', { name: 'Company' })).toHaveAttribute('aria-pressed', 'true');
  await basis.getByRole('button', { name: 'Document' }).click();
  await expect(basis.getByRole('button', { name: 'Document' })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.locator('.report-frame-slice-chip').filter({ hasText: 'Basis: Document' })).toBeVisible();
  const chart = panel.locator('.company-bars');
  await expect(chart.getByRole('heading', { name: 'Document · BHD' })).toBeVisible();
  await expect(chart.getByRole('heading', { name: 'Local · JPY' })).toHaveCount(0);

  const rows = panel.getByRole('region', { name: 'Rows' });
  const search = rows.getByLabel('Search loaded rows');
  await search.fill('DOC-KEEP');
  await expect(rows.getByRole('cell', { name: 'DOC-KEEP', exact: true })).toBeVisible();
  await expect(rows.getByRole('cell', { name: 'DOC-OTHER', exact: true })).toHaveCount(0);
  await search.fill('no-such-invoice');
  await expect(rows.getByText('No loaded rows match this search. Search loaded rows only.')).toBeVisible();
  await search.fill('');
  await expect(rows.getByRole('cell', { name: 'DOC-OTHER', exact: true })).toBeVisible();
});

test('AUD-59: the company chart and table start with eight companies, keep the chosen one and can show all', async ({ page }) => {
  const totals = Array.from({ length: 20 }, (_, index) => ({ company_code: `C${String(index + 1).padStart(3, '0')}`,
    basis: 'LOCAL', currency: 'BHD', origin: 'PO', total: '10.00', lines: 1 }));
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => route.fulfill({ json: {
    readiness: 'ready', version: 12, covered_from: '2026-01-01', covered_to: '2026-03-31', not_published: [], totals } }));
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({ json: { version: 12, not_published: [], groups: [] } }));
  await page.goto('/#/report/invoiced');
  await openScope(page);
  await page.getByRole('checkbox', { name: 'All companies I can access' }).check();
  await page.getByRole('button', { name: 'Show' }).click();
  const chart = page.getByRole('region', { name: 'Invoiced by company' });
  const bars = chart.locator('.company-bar-row');
  await expect(bars).toHaveCount(8);
  await expect(chart.locator('tbody tr')).toHaveCount(8);
  await expect(chart.getByRole('status')).toHaveText('8 of 20 companies, in order of company code');
  await chart.getByRole('button', { name: 'Show all 20 companies' }).click();
  await expect(bars).toHaveCount(20);
  await expect(chart.locator('tbody tr')).toHaveCount(20);
  // A chosen company stays in sight when the list is short again.
  await bars.nth(14).click();
  await page.getByRole('tab', { name: 'Overview', exact: true }).click();
  await expect(bars).toHaveCount(8);
  await expect(chart.getByRole('button', { name: /^C015 / })).toHaveAttribute('aria-pressed', 'true');
});

test('AUD-59: an unresolved origin in a company that is not listed is named as such', async ({ page }) => {
  const totals = Array.from({ length: 12 }, (_, index) => ({ company_code: `C${String(index + 1).padStart(3, '0')}`,
    basis: 'LOCAL', currency: 'BHD', origin: 'PO', total: '10.00', lines: 1 }));
  totals.push({ company_code: 'C011', basis: 'LOCAL', currency: 'BHD', origin: 'UNKNOWN', total: '5.00', lines: 1 });
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => route.fulfill({ json: {
    readiness: 'ready', version: 12, covered_from: '2026-01-01', covered_to: '2026-03-31', not_published: [], totals } }));
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({ json: { version: 12, not_published: [], groups: [] } }));
  await page.goto('/#/report/invoiced');
  await openScope(page);
  await page.getByRole('checkbox', { name: 'All companies I can access' }).check();
  await page.getByRole('button', { name: 'Show' }).click();
  const chart = page.getByRole('region', { name: 'Invoiced by company' });
  const note = chart.locator('.invoiced-unresolved-note');
  await expect(note).toContainText('Unresolved origins: 1 total group');
  await expect(note).toContainText('Some belong to companies not listed here');
  await chart.getByRole('button', { name: 'Show all 12 companies' }).click();
  await expect(note).not.toContainText('not listed here');
  await expect(chart.locator('tbody tr')).toHaveCount(13);
});
