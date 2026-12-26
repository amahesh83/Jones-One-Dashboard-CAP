import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// These tests exercise explicit Company currency; save that explicit choice ('0') before the app loads.
// The fresh-browser Group EUR default is covered by home-next-default-eur.spec.js.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { globalThis.sessionStorage.setItem('jod-group-eur', '0'); });
});

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function invoicedRowName(item) {
  const basis = item.basis === 'LOCAL' ? 'Local' : 'Document';
  const origin = item.origin === 'PO' ? 'PO' : item.origin === 'NON_PO' ? 'No PO' : 'Unresolved origin';
  return new RegExp(
    `^${escapeRegExp(item.company_code)} ${escapeRegExp(basis)} ${escapeRegExp(item.currency)} ${escapeRegExp(origin)} `
    + `Invoiced ${escapeRegExp(origin)}: .*exact source ${escapeRegExp(item.total)} `
    + `Lines: .*exact source ${escapeRegExp(String(item.lines))}$`,
  );
}

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function companyBarViolations(page) {
  await page.addScriptTag({ content: axe.source });
  return page.locator('.company-bars').evaluate(async (panel) => {
    const { violations } = await panel.ownerDocument.defaultView.axe.run(panel);
    return violations.map(({ id, impact, help, nodes }) => ({
      id,
      impact,
      help,
      targets: nodes.map((node) => node.target),
    }));
  });
}

for (const theme of ['light', 'dark']) {
  test(`Invoiced company bars match the scoped summary and pass axe in ${theme} theme`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    await expect(page.getByText('Unaudited management information')).toBeVisible();
    await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
    await openScope(page);
    await page.getByLabel('All companies I can access').check();
    await page.getByLabel('Posted from').fill('2026-01-01');
    await page.getByLabel('Posted to').fill('2026-01-31');

    const summaryResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/summary('));
    await page.getByRole('button', { name: 'Show' }).click();
    const summaryRequest = await summaryResponse;
    const summary = await summaryRequest.json();
    expect(summaryRequest.url()).toContain("companies='all'");
    expect(summaryRequest.url()).toContain('date_from=2026-01-01');
    expect(summaryRequest.url()).toContain('date_to=2026-01-31');
    const chart = page.getByRole('region', { name: 'Invoiced', exact: true }).getByRole('region', { name: 'Invoiced by company' });
    await expect(chart).toBeVisible();
    await expect(chart.getByRole('heading', { name: 'Invoiced by company' })).toBeVisible();

    const groups = [...new Set(summary.totals.map(({ basis, currency }) => `${basis === 'LOCAL' ? 'Local' : 'Document'} · ${currency}`))];
    for (const group of groups) await expect(chart.getByRole('heading', { name: group })).toBeVisible();
    await expect(chart.locator('.company-bar-row')).toHaveCount(summary.totals.length);
    const table = chart.getByRole('table');
    await expect(table.getByRole('row')).toHaveCount(summary.totals.length + 1);
    for (const item of summary.totals) {
      await expect(table.getByRole('row', { name: invoicedRowName(item) })).toBeVisible();
    }

    const overflow = await chart.evaluate((element) => element.scrollWidth > element.clientWidth);
    expect(overflow).toBe(false);
    expect(await companyBarViolations(page)).toEqual([]);
  });
}

test('Invoiced company bars discard the old company scope when a new scope is applied', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  const firstResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/summary('));
  await page.getByRole('button', { name: 'Show' }).click();
  const first = await firstResponse.then((response) => response.json());
  const chart = page.getByRole('region', { name: 'Invoiced', exact: true }).getByRole('region', { name: 'Invoiced by company' });
  await expect(chart.getByRole('row', { name: /S001/ }).first()).toBeVisible();
  await expect(chart.getByRole('row', { name: /S002/ })).toHaveCount(0);

  await page.getByRole('button', { name: 'S001', exact: false }).first().click();
  await page.getByRole('checkbox', { name: 'S001', exact: true }).uncheck();
  await page.getByRole('checkbox', { name: 'S002', exact: true }).check();
  const secondResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/summary('));
  await page.getByRole('button', { name: 'Show' }).click();
  const second = await secondResponse.then((response) => response.json());
  await expect(chart.getByRole('row', { name: /S001/ })).toHaveCount(0);
  await expect(chart.getByRole('row', { name: /S002/ }).first()).toBeVisible();
  await expect(chart.getByRole('row')).toHaveCount(second.totals.length + 1);
  expect(first.totals.some(({ company_code }) => company_code === 'S001')).toBe(true);
  expect(second.totals.every(({ company_code }) => company_code === 'S002')).toBe(true);
});

test('company bars scale signed exact amounts without combining currencies or sources', async ({ page }) => {
  const totals = [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '-9007199254740993.125', lines: 1 },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'NON_PO', total: '9007199254740993.126', lines: 1 },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'JPY', origin: 'NON_PO', total: '100', lines: 1 },
  ];
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      readiness: 'ready', version: 1, covered_from: '2026-01-01', covered_to: '2026-01-31',
      not_published: [], totals,
    }),
  }));
  await page.goto('/');
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();

  const chart = page.getByRole('region', { name: 'Invoiced' }).getByRole('region', { name: 'Invoiced by company' });
  await expect(chart.getByRole('heading', { name: 'Document · BHD' })).toBeVisible();
  await expect(chart.getByRole('heading', { name: 'Document · JPY' })).toBeVisible();
  await expect(chart.locator('.company-bar-row')).toHaveCount(3);
  const firstBar = chart.locator('button.company-bar-row').first();
  await expect(firstBar).toHaveAttribute('aria-label', /^S001 · PO BHD \(9,007,199,254,740,993\.13\), Document basis, PO source, 1 lines\. Invoiced PO: BHD \(9,007,199,254,740,993\.13\) \(exact -BHD 9,007,199,254,740,993\.125\); currency BHD; company S001; basis DOCUMENT; effective 1 Jan 2026 to 31 Jan 2026; status Published; exact source -9007199254740993\.125 Lines: 1; company S001; effective 1 Jan 2026 to 31 Jan 2026; status Published; exact source 1\.$/);
  await firstBar.focus();
  await expect(firstBar).toBeFocused();
  const negative = chart.locator('.company-bar-row').filter({ hasText: 'S001 · PO' }).locator('.company-bar-fill');
  const positive = chart.locator('.company-bar-row').filter({ hasText: 'S001 · No PO' }).locator('.company-bar-fill').first();
  await expect(negative).toHaveClass(/negative/);
  expect(await negative.evaluate((element) => Number.parseFloat(element.style.width))).toBeGreaterThan(0);
  expect(await positive.evaluate((element) => Number.parseFloat(element.style.width))).toBe(50);
  const exactRow = chart.getByRole('row', { name: /^S001 Document BHD PO Invoiced PO: BHD \(9,007,199,254,740,993\.13\) \(exact -BHD 9,007,199,254,740,993\.125\); currency BHD; company S001; basis DOCUMENT; effective 1 Jan 2026 to 31 Jan 2026; status Published; exact source -9007199254740993\.125 Lines: 1; company S001; effective 1 Jan 2026 to 31 Jan 2026; status Published; exact source 1$/ });
  await expect(exactRow).toBeVisible();
  const tableViewport = chart.getByRole('region', { name: 'Exact company totals table' });
  const scrollHint = chart.getByText('On narrow screens, scroll the exact totals table horizontally to read every amount.');
  await expect(tableViewport).toBeVisible();
  await expect(scrollHint).toBeHidden();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(scrollHint).toBeVisible();
    const dimensions = await chart.evaluate((panel) => ({
      panelWidth: panel.clientWidth,
      panelScrollWidth: panel.scrollWidth,
      tableViewportWidth: panel.querySelector('.company-bars-table-wrap').clientWidth,
      tableViewportScrollWidth: panel.querySelector('.company-bars-table-wrap').scrollWidth,
      tableWidth: panel.querySelector('table').clientWidth,
    }));
    expect(dimensions.panelScrollWidth, `company panel at ${width}px`).toBeLessThanOrEqual(dimensions.panelWidth);
    expect(dimensions.tableViewportWidth, `table viewport at ${width}px`).toBeLessThanOrEqual(dimensions.panelWidth);
    expect(dimensions.tableViewportScrollWidth, `table scroll area at ${width}px`).toBeGreaterThan(dimensions.tableViewportWidth);
    expect(dimensions.tableWidth).toBeGreaterThan(dimensions.tableViewportWidth);
    await expect(exactRow).toContainText('-9007199254740993.125');
    await tableViewport.evaluate((element) => { element.scrollLeft = 0; });
    await tableViewport.focus();
    await expect(tableViewport).toBeFocused();
    for (let step = 0; step < 20; step += 1) await tableViewport.press('ArrowRight');
    expect(await tableViewport.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  }
});
