import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const fixtureRows = [
  { version: 7, company_code: 'S001', fiscal_year: '2025', fiscal_period: 13, basis: 'DOCUMENT', currency: 'BHD', origin: 'NON_PO', total: '50.000', lines: 1 },
  { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 1, basis: 'DOCUMENT', currency: 'BHD', origin: 'NON_PO', total: '-50.000', lines: 3 },
  { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 1, basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '80.000', lines: 2 },
  { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 1, basis: 'LOCAL', currency: 'JPY', origin: 'PO', total: '300.000', lines: 2 },
  { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 3, basis: 'DOCUMENT', currency: 'BHD', origin: 'NON_PO', total: '25.000', lines: 1 },
];

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function setScope(page, all = false, company = 'S001') {
  await page.goto('/');
  const reports = page.getByRole('navigation', { name: 'Registered reports' });
  if (!await reports.isVisible()) await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Expand Group finance reports' }).click();
  await reports.getByRole('button', { name: 'Fiscal Trend', exact: true }).click();
  await openScope(page);
  if (all) await page.getByLabel('All companies I can access').check();
  else await page.getByRole('checkbox', { name: new RegExp(`^${company}(?:\\s|$)`) }).check();
  await page.getByLabel('Posted from').fill('2025-01-01');
  await page.getByLabel('Posted to').fill('2026-12-31');
  await page.getByRole('button', { name: 'Show' }).click();
}

async function mockPeriods(page, rows = fixtureRows, requests = []) {
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ value: [{ code: 'S001', name: null }, { code: 'S002', name: null }] }),
  }));
  await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const skip = Number(url.searchParams.get('$skip') ?? 0);
    const top = Number(url.searchParams.get('$top') ?? 200);
    if (skip > 0 && url.searchParams.get('expected_version') === '7' && rows.length > 200) {
      await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({
        error: { code: 'VersionChanged', message: 'The data changed; refresh to continue.' },
      }) });
      return;
    }
    let selected = rows;
    const companies = url.searchParams.get('companies');
    if (companies && companies !== 'all') {
      const selectedCompanies = new Set(companies.split(','));
      selected = selected.filter((row) => selectedCompanies.has(row.company_code));
    }
    const filter = url.searchParams.get('$filter') ?? '';
    const year = /fiscal_year eq '(\d{4})'/.exec(filter)?.[1];
    const basis = /basis eq '(DOCUMENT|LOCAL)'/.exec(filter)?.[1];
    if (year) selected = selected.filter((row) => row.fiscal_year === year);
    if (basis) selected = selected.filter((row) => row.basis === basis);
    selected = selected.slice(skip, skip + top);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: selected }) });
  });
  return requests;
}

async function violations(page) {
  await page.addScriptTag({ content: axe.source });
  return page.locator('.fiscal-trend').evaluate(async (panel) => {
    const { violations: found } = await panel.ownerDocument.defaultView.axe.run(panel);
    return found.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) }));
  });
}

test('Fiscal Trend charts exact published rows at separate company, basis, currency and origin grain', async ({ page }) => {
  const requests = await mockPeriods(page);
  await setScope(page);
  const panel = page.getByRole('region', { name: 'Fiscal period trend' });
  await expect(panel.getByText('Fiscal periods version 7')).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'S001 Document · BHD · No PO' })).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'S001 Document · BHD · PO' })).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'S001 Local · JPY · PO' })).toBeVisible();
  await expect(panel.getByText('No row returned · unknown')).toHaveCount(7);
  const documentNoPo = panel.getByRole('group', {
    name: 'Returned fiscal period amounts for S001, Document basis, BHD, No PO',
  });
  await expect(documentNoPo.getByText('2026 / 02')).toBeVisible();
  await expect(documentNoPo.getByText('No row returned · unknown')).toBeVisible();
  await expect(panel.getByText('Periods without a returned row are unknown, never zero.')).toBeVisible();

  const table = panel.getByRole('table');
  await expect(table.getByRole('row')).toHaveCount(fixtureRows.length + 1);
  for (const row of fixtureRows) {
    const cells = [row.company_code, row.fiscal_year, String(row.fiscal_period), row.basis, row.currency, row.origin, row.total, String(row.lines)];
    await expect(table.getByRole('row', { name: cells.join(' ') })).toBeVisible();
  }
  expect(requests[0].searchParams.get('companies')).toBe('S001');
  expect(requests[0].searchParams.get('$orderby')).toBe('company_code,fiscal_year,fiscal_period,basis,currency,origin');
  expect(requests[0].searchParams.get('$filter')).toBeNull();
  expect(requests[0].searchParams.has('date_from')).toBe(false);
  expect(requests[0].searchParams.has('date_to')).toBe(false);
  expect(await violations(page)).toEqual([]);
});

test('fiscal year and amount-basis filters stay within the same company scope', async ({ page }) => {
  const requests = await mockPeriods(page);
  await setScope(page);
  const panel = page.getByRole('region', { name: 'Fiscal period trend' });
  await panel.getByLabel('Fiscal year').fill('2026');
  await panel.getByLabel('Amount basis').selectOption('DOCUMENT');
  const response = page.waitForResponse((item) => item.url().includes('/odata/v4/fiscal-periods/Periods?'));
  await panel.getByRole('button', { name: 'Apply filters' }).click();
  await response;

  const applied = requests.at(-1);
  expect(applied.searchParams.get('companies')).toBe('S001');
  expect(applied.searchParams.get('$filter')).toContain("fiscal_year eq '2026'");
  expect(applied.searchParams.get('$filter')).toContain("basis eq 'DOCUMENT'");
  await expect(panel.getByRole('row', { name: 'S001 2025 13 DOCUMENT BHD NON_PO 50.000 1' })).toHaveCount(0);
  await expect(panel.getByRole('row', { name: 'S001 2026 1 DOCUMENT BHD NON_PO -50.000 3' })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 2026 1 LOCAL JPY PO 300.000 2' })).toHaveCount(0);
});

test('later pages use the first page version and a version conflict withholds prior rows', async ({ page }) => {
  const manyRows = [];
  for (const company_code of ['S001', 'S002']) {
    for (let period = 1; period <= 16; period += 1) {
      for (const basis of ['DOCUMENT', 'LOCAL']) {
        for (const currency of ['EUR', 'JPY']) {
          for (const origin of ['PO', 'NON_PO']) {
            manyRows.push({ version: 7, company_code, fiscal_year: '2026', fiscal_period: period,
              basis, currency, origin, total: `${period}.00`, lines: 1 });
          }
        }
      }
    }
  }
  const requests = await mockPeriods(page, manyRows);
  await setScope(page, true);
  const panel = page.getByRole('region', { name: 'Fiscal period trend' });
  await expect(panel.getByRole('table').getByRole('row')).toHaveCount(201);
  await panel.getByRole('button', { name: 'Load more periods' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous rows are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0);
  expect(requests.at(-1).searchParams.get('expected_version')).toBe('7');
  expect(requests.at(-1).searchParams.get('$skip')).toBe('200');
  await expect(panel.getByRole('button', { name: 'Refresh report' })).toBeVisible();
});

test('Fiscal Trend stays inside a narrow viewport and keeps exact amounts in a keyboard-scrollable table', async ({ page }) => {
  await mockPeriods(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await setScope(page);
  const panel = page.getByRole('region', { name: 'Fiscal period trend' });
  const table = panel.getByRole('region', { name: 'Exact fiscal period rows' });
  const dimensions = await panel.evaluate((element) => ({ width: element.clientWidth, scrollWidth: element.scrollWidth }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.width);
  await table.focus();
  await expect(table).toBeFocused();
  await expect(panel.getByRole('row', { name: 'S001 2026 1 DOCUMENT BHD NON_PO -50.000 3' })).toContainText('-50.000');
  const before = await table.evaluate((element) => element.scrollLeft);
  await table.press('ArrowRight');
  expect(await table.evaluate((element) => element.scrollLeft)).toBeGreaterThan(before);
});

test('Rows tab keeps the table and Exports requests exportPeriods at the displayed version', async ({ page }) => {
  await mockPeriods(page);
  const exports = [];
  let exportStatus = 200;
  await page.route(/\/odata\/v4\/fiscal-periods\/exportPeriods\(/, async (route) => {
    exports.push(route.request().url());
    if (exportStatus !== 200) {
      await route.fulfill({ status: exportStatus, contentType: 'application/json', body: JSON.stringify({
        error: { code: 'VersionChanged', message: 'The data changed; refresh to continue.' },
      }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/octet-stream', body: 'synthetic export' });
  });
  await setScope(page);
  const panel = page.getByRole('region', { name: 'Fiscal period trend' });
  await expect(panel.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('table').getByRole('row')).toHaveCount(fixtureRows.length + 1);
  await expect(panel.getByRole('row', { name: 'S001 2026 1 DOCUMENT BHD NON_PO -50.000 3' })).toBeVisible();

  await panel.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByText('Exports cover the current applied company scope and data version 7.')).toBeVisible();
  for (const [name, format] of [['Export CSV', 'csv'], ['Export Excel', 'xlsx']]) {
    const download = page.waitForEvent('download');
    await panel.getByRole('button', { name }).click();
    expect((await download).suggestedFilename()).toBe(`jod_fiscal-periods_v7.${format}`);
  }
  expect(exports).toHaveLength(2);
  expect(exports[0]).toContain("companies='S001'");
  expect(exports[0]).toContain("format='csv'");
  expect(exports[0]).toContain('expected_version=7');
  expect(exports[1]).toContain("format='xlsx'");
  expect(exports[1]).toContain('expected_version=7');

  exportStatus = 409;
  await panel.getByRole('button', { name: 'Export CSV' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous rows are withheld');
  await expect(panel.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Refresh report' })).toBeVisible();
});
