import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const fixtureRows = [
  { version: 7, company_code: 'S001', fiscal_year: '2025', fiscal_period: 13, basis: 'DOCUMENT', currency: 'BHD', origin: 'NON_PO', total: '50.000', lines: 1 },
  { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 1, basis: 'DOCUMENT', currency: 'BHD', origin: 'NON_PO', total: '-50.000', lines: 3 },
  { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 1, basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '80.000', lines: 2 },
  { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 1, basis: 'LOCAL', currency: 'JPY', origin: 'PO', total: '300.000', lines: 2 },
  { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 3, basis: 'DOCUMENT', currency: 'BHD', origin: 'NON_PO', total: '25.000', lines: 1 },
];

const escapeRe = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fiscalRowName = (row) => new RegExp(`^${escapeRe(row.company_code)} ${escapeRe(row.fiscal_year)} `
  + `${escapeRe(row.fiscal_period)} ${escapeRe(row.basis)} ${escapeRe(row.currency)} ${escapeRe(row.origin)} `
  + `.*exact source ${escapeRe(row.total)} .*Lines: ${escapeRe(row.lines)};`);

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

function compareValues(left, right) {
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  const a = String(left ?? '');
  const b = String(right ?? '');
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortRows(rows, orderBy) {
  if (!orderBy) return rows;
  const clauses = orderBy.split(',').map((clause) => clause.trim().split(/\s+/));
  return [...rows].sort((a, b) => {
    for (const [field, direction] of clauses) {
      const result = compareValues(a[field], b[field]);
      if (result) return direction === 'desc' ? -result : result;
    }
    return 0;
  });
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
    selected = sortRows(selected, url.searchParams.get('$orderby'));
    const total = selected.length;
    const pageRows = selected.slice(skip, skip + top);
    const body = { value: pageRows };
    if (url.searchParams.get('$count') === 'true') body['@odata.count'] = total;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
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
    await expect(table.getByRole('row', { name: fiscalRowName(row) })).toBeVisible();
  }
  expect(requests[0].searchParams.get('companies')).toBe('S001');
  expect(requests[0].searchParams.get('$orderby')).toBe('company_code,fiscal_year,fiscal_period,basis,currency,origin');
  expect(requests[0].searchParams.get('$filter')).toBeNull();
  expect(requests[0].searchParams.has('date_from')).toBe(false);
  expect(requests[0].searchParams.has('date_to')).toBe(false);
  const tableRequest = requests.find((request) => request.searchParams.get('$count') === 'true');
  expect(tableRequest).toBeTruthy();
  expect(tableRequest.searchParams.get('companies')).toBe('S001');
  expect(tableRequest.searchParams.get('expected_version')).toBe('7');
  expect(tableRequest.searchParams.get('$orderby')).toBe('fiscal_year desc,company_code,fiscal_period,basis,currency,origin');
  expect(tableRequest.searchParams.get('$top')).toBe('50');
  expect(tableRequest.searchParams.get('$skip')).toBe('0');
  await expect(panel.getByRole('region', { name: 'Rows' }).getByText(/Showing 1\u20135 of 5 rows/)).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

test('fiscal year and amount-basis filters stay within the same company scope and Clear restores them', async ({ page }) => {
  const requests = await mockPeriods(page);
  await setScope(page);
  const panel = page.getByRole('region', { name: 'Fiscal period trend' });
  await panel.getByLabel('Fiscal year').fill('2026');
  await panel.getByLabel('Amount basis').selectOption('DOCUMENT');
  const response = page.waitForResponse((item) => {
    if (!item.url().includes('/odata/v4/fiscal-periods/Periods?')) return false;
    const url = new URL(item.url());
    return url.searchParams.get('$count') === 'true'
      && (url.searchParams.get('$filter') ?? '').includes("fiscal_year eq '2026'");
  });
  await panel.getByRole('button', { name: 'Apply filters' }).click();
  await response;

  const applied = requests.at(-1);
  expect(applied.searchParams.get('companies')).toBe('S001');
  expect(applied.searchParams.get('expected_version')).toBe('7');
  expect(applied.searchParams.get('$filter')).toContain("fiscal_year eq '2026'");
  expect(applied.searchParams.get('$filter')).toContain("basis eq 'DOCUMENT'");
  await expect(panel.getByText(/Fiscal year 2026 columns per company, basis, currency and origin/)).toBeVisible();
  await expect(panel.getByText(/FY2025\/monthly/)).toHaveCount(0);
  await expect(panel.getByRole('row', { name: fiscalRowName(fixtureRows[0]) })).toHaveCount(0);
  await expect(panel.getByRole('row', { name: fiscalRowName(fixtureRows[1]) })).toBeVisible();
  await expect(panel.getByRole('row', { name: fiscalRowName(fixtureRows[3]) })).toHaveCount(0);

  const cleared = page.waitForResponse((item) => {
    if (!item.url().includes('/odata/v4/fiscal-periods/Periods?')) return false;
    const url = new URL(item.url());
    return url.searchParams.get('$count') === 'true' && !url.searchParams.has('$filter');
  });
  await panel.getByRole('button', { name: 'Clear filters' }).click();
  await cleared;
  await expect(panel.getByLabel('Fiscal year')).toHaveValue('');
  await expect(panel.getByLabel('Amount basis')).toHaveValue('ALL');
  await expect(panel.getByRole('row', { name: fiscalRowName(fixtureRows[0]) })).toBeVisible();
  expect(requests.at(-1).searchParams.has('$filter')).toBe(false);
  expect(requests.at(-1).searchParams.get('expected_version')).toBe('7');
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
  await expect(panel.getByRole('table').getByRole('row')).toHaveCount(51);
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByRole('table').getByRole('row')).toHaveCount(51);
  await panel.getByRole('button', { name: 'Next page' }).click();
  await expect(panel.getByRole('alert')).toContainText('The data has changed since this view was loaded');
  await expect(panel.getByRole('table').getByRole('row')).toHaveCount(1);
  expect(requests.at(-1).searchParams.get('expected_version')).toBe('7');
  expect(requests.at(-1).searchParams.get('$skip')).toBe('50');
  await expect(panel.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible();
});

test('Rows sorts on the server with aria-sort, stable tie-breaks and a truthful count', async ({ page }) => {
  const requests = await mockPeriods(page);
  await setScope(page);
  const panel = page.getByRole('region', { name: 'Fiscal period trend' });
  await panel.getByRole('tab', { name: 'Rows' }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  await expect(rows.getByText(/Showing 1.5 of 5 rows/)).toBeVisible();
  const first = requests.find((request) => request.searchParams.get('$count') === 'true');
  expect(first.searchParams.get('$orderby')).toBe('fiscal_year desc,company_code,fiscal_period,basis,currency,origin');
  expect(first.searchParams.get('expected_version')).toBe('7');
  await expect(rows.getByRole('columnheader', { name: 'Fiscal year' })).toHaveAttribute('aria-sort', 'descending');
  await expect(rows.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'none');
  await expect(rows.getByText(/Applied filters: none\. Sorted by Fiscal year, descending; ties by Company, Period, Basis, Currency, Origin\./)).toBeVisible();

  const ascResponse = page.waitForResponse((response) => {
    if (!response.url().includes('/odata/v4/fiscal-periods/Periods?')) return false;
    return new URL(response.url()).searchParams.get('$orderby')
      === 'fiscal_year,company_code,fiscal_period,basis,currency,origin';
  });
  await rows.getByRole('button', { name: 'Fiscal year' }).click();
  await ascResponse;
  await expect(rows.getByRole('columnheader', { name: 'Fiscal year' })).toHaveAttribute('aria-sort', 'ascending');
  await expect(rows.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'none');
  await expect(rows.getByText(/Sorted by Fiscal year, ascending; ties by Company, Period, Basis, Currency, Origin\./)).toBeVisible();

  const descResponse = page.waitForResponse((response) => {
    if (!response.url().includes('/odata/v4/fiscal-periods/Periods?')) return false;
    return new URL(response.url()).searchParams.get('$orderby')
      === 'fiscal_year desc,company_code,fiscal_period,basis,currency,origin';
  });
  await rows.getByRole('button', { name: 'Fiscal year' }).click();
  await descResponse;
  await expect(rows.getByRole('columnheader', { name: 'Fiscal year' })).toHaveAttribute('aria-sort', 'descending');
  await expect(rows.getByText(/Sorted by Fiscal year, descending; ties by Company, Period, Basis, Currency, Origin\./)).toBeVisible();
  expect(requests.at(-1).searchParams.get('expected_version')).toBe('7');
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
  await expect(panel.getByRole('row', { name: fiscalRowName(fixtureRows[1]) })).toContainText('-50.000');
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
  await expect(panel.getByRole('row', { name: fiscalRowName(fixtureRows[1]) })).toBeVisible();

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

test('Fiscal Trend target report shell: back link, question, K4 special periods, coverage, filter chips, loaded search and Continue exploring', async ({ page }) => {
  const requests = await mockPeriods(page);
  await setScope(page);
  const panel = page.getByRole('region', { name: 'Fiscal period trend' });

  await expect(panel.getByRole('link', { name: /Group finance/ })).toHaveAttribute('href', '#/area/group-finance');
  const pin = panel.getByRole('button', { name: 'Pin Fiscal Trend' });
  await pin.click();
  await expect(panel.getByRole('button', { name: 'Unpin Fiscal Trend' })).toHaveAttribute('aria-pressed', 'true');
  await panel.getByRole('button', { name: 'Unpin Fiscal Trend' }).click();
  await panel.getByRole('button', { name: /Definition/ }).click();
  const definition = page.getByRole('dialog');
  await expect(definition.getByText(/K4 mapping/)).toBeVisible();
  await page.getByRole('button', { name: 'Close definition' }).click();

  await expect(panel.getByRole('heading', { name: 'How did spend change through the year?' })).toBeVisible();
  await expect(panel.getByText(/No dashboard date filter · Published data · version 7\./)).toBeVisible();
  await expect(panel.getByText('Fiscal periods 1–12 (monthly, K4)').first()).toBeVisible();
  await expect(panel.getByText('Special periods 13–16 (no calendar date)').first()).toBeVisible();
  await expect(panel.getByText('5 returned fiscal-period rows loaded')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Export', exact: true })).toBeVisible();

  await panel.getByRole('button', { name: '1 / 1 reporting' }).click();
  const coverageDialog = page.getByRole('dialog');
  await expect(coverageDialog.getByText('Report coverage')).toBeVisible();
  await expect(coverageDialog.getByText('S001')).toBeVisible();
  await page.getByRole('button', { name: 'Close report coverage' }).click();

  await panel.getByLabel('Fiscal year').fill('2026');
  await panel.getByLabel('Amount basis').selectOption('DOCUMENT');
  const applied = page.waitForResponse((item) => {
    if (!item.url().includes('/odata/v4/fiscal-periods/Periods?')) return false;
    const url = new URL(item.url());
    return url.searchParams.get('$count') === 'true'
      && (url.searchParams.get('$filter') ?? '').includes("fiscal_year eq '2026'");
  });
  await panel.getByRole('button', { name: 'Apply filters' }).click();
  await applied;
  await expect(panel.locator('.report-frame-filter-chip').filter({ hasText: 'Fiscal year: 2026' })).toBeVisible();
  await expect(panel.locator('.report-frame-filter-chip').filter({ hasText: 'Basis: Document' })).toBeVisible();
  const removed = page.waitForResponse((item) => {
    if (!item.url().includes('/odata/v4/fiscal-periods/Periods?')) return false;
    const url = new URL(item.url());
    const filter = url.searchParams.get('$filter') ?? '';
    return url.searchParams.get('$count') === 'true' && filter.includes("fiscal_year eq '2026'") && !filter.includes('basis eq');
  });
  await panel.getByRole('button', { name: 'Remove Basis filter' }).click();
  await removed;
  await expect(panel.getByLabel('Amount basis')).toHaveValue('ALL');
  await expect(panel.getByRole('row', { name: fiscalRowName(fixtureRows[3]) })).toBeVisible();

  await panel.getByRole('tab', { name: 'Rows' }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  await rows.getByLabel('Search loaded rows').fill('LOCAL');
  await expect(rows.getByRole('row', { name: fiscalRowName(fixtureRows[3]) })).toBeVisible();
  await expect(rows.getByRole('row', { name: /DOCUMENT/ })).toHaveCount(0);

  await panel.getByRole('tab', { name: 'Overview' }).click();
  await expect(panel.getByRole('heading', { name: 'Continue exploring' })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Invoiced by company' })).toHaveAttribute('href', '#/report/invoiced-by-company');
  await expect(panel.getByRole('link', { name: 'Invoiced', exact: true })).toHaveAttribute('href', '#/report/invoiced');
  expect(requests.length).toBeGreaterThan(0);
});
