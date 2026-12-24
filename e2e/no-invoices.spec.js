// AUD-18: a company the server lists as having no invoices says so, and leaves
// nothing out of the combined trend. A company outside the list stays "not
// published". All answers are synthetic and mocked.
import { expect, test } from '@playwright/test';

const row = (company_code, year, period) => ({
  version: 7, company_code, fiscal_year: String(year), fiscal_period: period,
  basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '10.00', lines: 1,
});
const HISTORY = [1, 2, 3].map((fiscal_period) => ({
  fiscal_year: '2025', fiscal_period, basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '10.00', lines: 4,
}));
const unpublished = (route, quiet = []) => route.fulfill({
  status: 424,
  json: { error: { code: 'SourceNotPublished', message: 'Synthetic', ...(quiet.length ? { '@jod.no_activity': quiet } : {}) } },
});

// Other specs publish a newer version on the shared test server. The stand-in answers carry the server's own
// version, so that the reads Home makes next, which really reach the server, are not refused as stale.
async function liveVersion(page, measure) {
  const body = await (await page.request.get('/odata/v4/information/measures()')).json();
  return body.value.find((row) => row.measure === measure).live_version;
}

async function open(page, quiet, periods) {
  const invoiced = await liveVersion(page, 'invoiced');
  await page.route(/\/odata\/v4\/invoiced\/summary/, (route) => route.fulfill({ json: {
    version: invoiced, covered_from: '2025-01-02', covered_to: '2025-12-31', not_published: ['S002'], no_activity: quiet, readiness: 'ready',
    totals: [{ company_code: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'PO', total: '800', lines: 2 }],
  } }));
  await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, (route) => {
    const skip = Number(new URL(route.request().url()).searchParams.get('$skip') ?? 0);
    return route.fulfill({ json: { value: periods.slice(skip, skip + 200) } });
  });
  await page.route(/\/odata\/v4\/fiscal-periods\/trend\(/, (route) => {
    // The server refuses a choice it holds nothing for.
    if (decodeURIComponent(route.request().url()).includes("companies='S002'")) return unpublished(route, quiet);
    return route.fulfill({ json: { version: 7, not_published: ['S002'], no_activity: quiet, rows: HISTORY } });
  });
  await page.goto('/');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
}

const invoicedCell = (page, code) => page.getByRole('region', { name: 'Company breakdown table' })
  .locator('tr.cf-co', { hasText: code }).locator('td[data-label^="Invoiced"]');
const few = [row('S001', 2025, 1), row('S001', 2025, 2), row('S001', 2025, 3)];

test('Home says a listed company has no invoices and still draws the combined trend', async ({ page }) => {
  await open(page, ['S002'], few);
  await expect(invoicedCell(page, 'S002')).toContainText('No invoices in FY2025');
  const trend = page.getByRole('region', { name: 'Invoice trend', exact: true });
  await expect(trend.locator('[data-cf-point]')).toHaveCount(3);
  await expect(trend).toContainText('No invoices in FY2025: S002.');
  await expect(trend).not.toContainText('Trend not shown');
});

test('Home keeps "not published" for a company outside the list', async ({ page }) => {
  await open(page, [], few);
  await expect(invoicedCell(page, 'S002')).toContainText('Not published');
  const trend = page.getByRole('region', { name: 'Invoice trend', exact: true });
  await expect(trend).toContainText('Monthly figures are not published for S002');
  await expect(trend.locator('[data-cf-point]')).toHaveCount(0);
  await expect(page.locator('#main-content')).not.toContainText('No invoices in');
});

// A choice of only no-invoice companies is refused, and the refusal carries the list.
for (const [name, quiet, words] of [
  ['names it', ['S002'], 'No invoices in the published data'],
  ['does not name it', [], 'Not published'],
]) {
  test(`Home follows a refusal that ${name}`, async ({ page }) => {
    await page.route(/\/odata\/v4\/invoiced\/summary/, (route) => unpublished(route, quiet));
    await page.goto('/');
    await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
    const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
    await dialog.getByRole('radio', { name: 'All companies' }).check();
    await dialog.getByRole('button', { name: 'Apply filters' }).click();
    await expect(invoicedCell(page, 'S002')).toContainText(words);
    await expect(invoicedCell(page, 'S001')).toContainText('Not published');
  });

  test(`an area trend follows a refusal that ${name}`, async ({ page }) => {
    // S001 fills the first page of 200 by itself, so S002 is read on its own.
    const full = Array.from({ length: 250 }, (_, index) => row('S001', 2025, (index % 12) + 1));
    await open(page, quiet, full);
    await page.evaluate(() => { globalThis.location.hash = '#/area/payables'; });
    const trend = page.getByRole('region', { name: 'PO invoice trend', exact: true });
    await trend.getByRole('combobox', { name: 'Invoice trend company' }).selectOption('S002');
    await expect(trend).toContainText(quiet.length ? 'No invoices in FY2025 for S002.' : 'Monthly figures are not published for S002.');
    await expect(trend.locator('svg.area-trend-svg')).toHaveCount(0);
  });
}

// AUD-18: the same split in Home's two gap panels and in Compare's company table.
for (const quiet of [['S002'], []]) {
  test(`gap panels and the company table ${quiet.length ? 'do not call a listed company unpublished' : 'still name an unlisted company'}`, async ({ page }) => {
    const none = { version: 1, covered_from: '2025-01-02', covered_to: '2025-12-31', not_published: [], readiness: 'ready', totals: [] };
    await page.route(/\/odata\/v4\/(paid|committed|open-commitment)\/summary/, (route) => route.fulfill({ json: none }));
    await page.route(/\/odata\/v4\/po-counts\/Companies(?:\?|$)/, (route) => route.fulfill({ json: { value: ['S001', 'S002']
      .map((company_code) => ({ version: 1, company_code, date_from: '2025-01-01', date_to: '2025-12-31', po_headers: 2, po_lines: 4 })) } }));
    await open(page, quiet, few);
    for (const name of ['Needs attention', 'Top business exceptions']) {
      const panel = page.getByRole('region', { name, exact: true });
      await expect(panel).toBeVisible();
      await expect(panel).not.toContainText('Checking');
      if (quiet.length) await expect(panel).not.toContainText('S002');
      else await expect(panel).toContainText('S002');
    }
    await page.evaluate(() => { globalThis.location.hash = '#/compare'; });
    const main = page.getByRole('main');
    await expect(page.getByRole('heading', { name: 'Compare companies', exact: true, level: 1 })).toBeVisible();
    if (quiet.length) {
      await expect(main.getByRole('button', { name: /^No invoices/ }).first()).toBeVisible();
      await expect(main).not.toContainText('Invoices are not published for this company');
    } else {
      await expect(main).toContainText('Invoices are not published for this company');
    }
  });
}
