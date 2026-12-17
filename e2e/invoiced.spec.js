// Smoke test: choose companies, see the card, its explanation and the rows, and export them.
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
  await card.getByText('How is this calculated?').click();
  await expect(card.getByText(/Data version 1,/)).toBeVisible();

  const rows = page.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('row')).toHaveCount(6); // the heading and five lines

  // The rows wrapper is a keyboard-focusable scroll region at narrow widths.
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
    }));
    if (width === 320) expect(dimensions.scrollWidth).toBeGreaterThan(dimensions.clientWidth);
    if (dimensions.scrollWidth > dimensions.clientWidth) {
      expect(dimensions.scrollLeft, `invoiced rows scroll at ${width}px`).toBeGreaterThan(0);
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });

  // Exports live only on the Exports tab, not on Overview.
  await expect(page.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Exports' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  expect((await download).suggestedFilename()).toBe('jod_invoiced_v1.csv');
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
    .getByRole('button', { name: /Details for document/ }).first();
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
  await expect(scope).toContainText('Applied invoice posting-date range: 2026-01-01 to 2026-02-28 (inclusive)');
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
  await expect(scope).toContainText('Applied invoice posting-date range: 2026-01-01 to 2026-02-28 (inclusive)');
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
  await expect(rows.getByText('No invoice lines: January 2026 is outside the selected posting-date range 2026-02-01 to 2026-02-28. The scope is not widened.')).toBeVisible();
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
  await expect(rows.getByRole('cell', { name: 'NEW-ROW' })).toBeVisible();
  releaseOld();
  await oldHandlerFinished;
  await expect(rows.getByText('OLD-LATE-ROW')).toHaveCount(0);
  await expect(rows.getByRole('cell', { name: 'NEW-ROW' })).toBeVisible();
});
