// Company First report contracts for Fiscal Trend, Invoiced by company and the
// Information reference: typed values, company/origin/ISO hierarchy, returned
// fiscal periods and gaps, direct links/reload/Back, search/keyboard,
// responsive 320/1440 and distinct states. Synthetic mocks only; no SAP data.
import { expect, test } from '@playwright/test';

const summary = {
  readiness: 'ready', version: 31, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [],
  totals: [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '1200.000000', lines: 2 },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'NON_PO', total: '-9007199254740993.125', lines: 1 },
    { company_code: 'S002', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '55.50', lines: 3 },
  ],
};
const fiscalRows = [
  { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 2, basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '-50.000', lines: 3 },
  { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 5, basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '80.000', lines: 2 },
];
const infoMeasures = [
  { measure: 'invoiced', sheet: 'invoiced', title: 'Invoiced', status: 'Synthetic only · not reconciled to SAP', definition: 'PO-based invoiced plus non-PO invoiced.', tooltip: 'Net of credits and reversals.', live_version: 12, live_since: '2026-12-10T10:00:00Z', loaded_at: '2026-12-10T09:00:00Z' },
  { measure: null, sheet: 'fiscal-trend', title: 'Fiscal Trend', status: 'Not published', definition: 'Fiscal period totals by company calendar.', tooltip: null, live_version: null, live_since: null, loaded_at: null },
];
const infoExamples = [{
  id: 'synthetic-invoiced', measure: 'invoiced', title: 'Invoice credits', intro: 'A small worked example.', company: 'X901',
  lines: [{ document: '7001', date: '2026-01-02', what: 'Invoice', origin: 'PO', amount: '100.125', currency: 'BHD' }],
  results: [{ label: 'PO invoices', basis: 'DOCUMENT', origin: 'PO', currency: 'BHD', total: '80.000' }],
  note: 'Figures are invented and checked against a synthetic parity example.',
}];
const infoPolicy = { eur_view_on: false, in_force: 'Currencies stay separate.', planned: 'A EUR view is planned and switched off.' };

async function mockFinance(page) {
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, (route) => route.fulfill({
    json: { value: [{ code: 'S001', name: null }, { code: 'S002', name: null }] },
  }));
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => route.fulfill({ json: summary }));
  await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, (route) => {
    const url = new URL(route.request().url());
    const body = { value: fiscalRows };
    if (url.searchParams.get('$count') === 'true') body['@odata.count'] = fiscalRows.length;
    return route.fulfill({ json: body });
  });
  await page.route('**/odata/v4/information/measures()', (route) => route.fulfill({ json: { value: infoMeasures } }));
  await page.route('**/odata/v4/information/examples()', (route) => route.fulfill({ json: { value: infoExamples } }));
  await page.route('**/odata/v4/information/currencyPolicy()', (route) => route.fulfill({ json: infoPolicy }));
}

async function applyScope(page) {
  await page.locator('.scope-summary').click();
  const dialog = page.getByRole('dialog', { name: 'Report scope' });
  await expect(dialog).toBeVisible();
  await page.getByLabel('All companies I can access').check();
  await page.getByLabel('Posted from').fill('2026-01-01');
  await page.getByLabel('Posted to').fill('2026-01-31');
  await dialog.getByRole('button', { name: 'Show and apply filters' }).click();
  await expect(dialog).toHaveCount(0);
}

const pageOverflow = (page) => page.evaluate(() => Math.max(
  globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth,
  globalThis.document.body.scrollWidth - globalThis.document.body.clientWidth,
));

test('Invoiced by company shows one company parent with separate origin/basis/ISO children and keeps the slice link', async ({ page }) => {
  await mockFinance(page);
  await page.goto('/#/report/invoiced-by-company');
  await expect(page.getByText('Choose a scope to continue')).toBeVisible();
  await applyScope(page);
  const panel = page.getByRole('region', { name: 'Invoiced by company report' });
  await expect(panel.getByText(/Company parent rows with basis, currency and origin children/)).toBeVisible();
  await expect(panel.getByText(/parent rows may repeat when a global amount sort interleaves companies/)).toBeVisible();
  // AUD-69: the report opens on company currency; these figures are the document ones.
  await page.getByRole('group', { name: 'Currency' }).getByRole('button', { name: 'Document', exact: true }).click();
  await expect(panel.locator('.invoiced-by-company-figure')).toContainText('Document · BHD');
  const table = panel.getByRole('table');
  await expect(table.getByRole('row', { name: /^S001 · basis, currency and origin children only; no mixed or cross-currency total$/ })).toBeVisible();
  await expect(table.getByRole('row', { name: /^S001 Document BHD PO .*exact source 1200\.000000 .*Lines: 2;/ })).toBeVisible();
  await expect(table.getByRole('row', { name: /^S001 Document BHD No PO .*exact source -9007199254740993\.125 .*Lines: 1;/ })).toBeVisible();
  await expect(table.getByRole('row', { name: /^S002/ })).toHaveCount(0);
  await expect(table.getByRole('row', { name: /^S001 · .*no mixed or cross-currency total$/ })).toHaveCount(1);

  await panel.getByRole('button', { name: /S001 · PO .*1,200\.00/ }).click();
  const detail = panel.locator('.invoiced-by-company-detail');
  await expect(detail).toContainText('BHD 1,200.00');
  await expect(detail).toContainText('1200.000000 BHD');
  await expect(detail.getByRole('link', { name: /Open these company, source and currency lines in Invoiced/ }))
    .toHaveAttribute('href', '#/report/invoiced/rows?slice=company%3DS001%3Bbasis%3DDOCUMENT%3Bcurrency%3DBHD%3Borigin%3DPO');

  // Direct route to the Rows tab survives reload and browser Back returns to Overview.
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => page.evaluate(() => globalThis.location.hash)).toContain('/rows');
  await page.reload();
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await page.goBack();
  await expect(panel.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
});

test('Fiscal Trend shows returned periods only, a K4 label, a visible gap and no invented quarter', async ({ page }) => {
  await mockFinance(page);
  await page.goto('/#/report/fiscal-trend');
  await applyScope(page);
  const panel = page.getByRole('region', { name: 'Fiscal period trend' });
  await expect(panel.getByRole('heading', { name: 'S001 Document · BHD · PO' })).toBeVisible();
  await expect(panel.getByText(/K4 fiscal variant · returned periods only/)).toBeVisible();
  const group = panel.getByRole('group', { name: 'Returned fiscal period amounts for S001, Document basis, BHD, PO' });
  await expect(group.getByText('2026 / 02')).toBeVisible();
  await expect(group.getByText('2026 / 05')).toBeVisible();
  await expect(group.getByText('No row returned · unknown')).toHaveCount(2);
  await expect(group.getByText('BHD (50.00)')).toBeVisible();
  await expect(group.getByText('BHD 80.00')).toBeVisible();
  await expect(panel.getByText(/no quarter is invented/i)).toBeVisible();
  await expect(panel.getByRole('row', { name: /^S001 2026 2 DOCUMENT BHD PO .*exact source -50\.000 .*Lines: 3;/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /^S001 2026 5 DOCUMENT BHD PO .*exact source 80\.000 .*Lines: 2;/ })).toBeVisible();
});

test('Information search, index and keyboard remain usable through the header help control', async ({ page }) => {
  await mockFinance(page);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('button', { name: 'Information and definitions' }).click();
  const panel = page.getByRole('region', { name: 'Information reference' });
  await expect(page.getByRole('heading', { level: 1, name: 'Information' })).toHaveCount(1);
  await expect(panel.getByRole('heading', { name: 'How is each figure defined and counted?' })).toBeVisible();
  await expect(panel.getByText('This page is global. Dashboard company and date selections do not apply.')).toBeVisible();
  await expect(panel.getByText(/generated measure catalogue.*not SAP or Finance certification/)).toBeVisible();
  const search = panel.getByLabel('Search measures');
  await search.fill('fiscal');
  await expect(panel.locator('.information-measure')).toHaveCount(1);
  await panel.getByRole('navigation', { name: 'Measure index' }).getByRole('button', { name: 'Fiscal Trend' }).click();
  await expect(panel.locator('#information-measure-fiscal-trend h3')).toBeFocused();
  await search.fill('');
  await expect(panel.locator('.information-measure')).toHaveCount(2);
  const summary = panel.locator('.information-example summary');
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('cell', { name: /Exact result: BHD 80\.000;.*exact source 80\.000/ })).toBeVisible();
});

test('finance reports fit 320 and 1440 without overflow and states stay distinct', async ({ page }) => {
  await mockFinance(page);
  await page.goto('/#/report/invoiced-by-company');
  await applyScope(page);
  const invoiced = page.getByRole('region', { name: 'Invoiced by company report' });
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  for (const [width, height] of [[320, 844], [390, 844], [768, 900], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => pageOverflow(page), { message: `invoiced overflow at ${width}` }).toBeLessThanOrEqual(1);
    await expect(invoiced).toBeVisible();
  }

  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => route.fulfill({
    status: 424, json: { error: { code: 'SourceNotPublished', message: 'Not published for this selection' } },
  }));
  await page.goto('/#/report/invoiced-by-company');
  await applyScope(page);
  await expect(invoiced.getByText('Not published for this selection. Missing publication is not an empty result and does not mean zero.')).toBeVisible();
  await expect(invoiced.getByRole('table')).toHaveCount(0);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/report/fiscal-trend');
  await applyScope(page);
  const fiscal = page.getByRole('region', { name: 'Fiscal period trend' });
  await expect(fiscal).toBeVisible();
  for (const [width, height] of [[320, 844], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => pageOverflow(page), { message: `fiscal overflow at ${width}` }).toBeLessThanOrEqual(1);
  }
});
