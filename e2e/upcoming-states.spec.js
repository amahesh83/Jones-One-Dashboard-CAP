import { expect, test } from '@playwright/test';

async function openScope(page) {
  const filterBar = page.getByRole('region', { name: 'Report filters' });
  await filterBar.getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.filter-dialog-form')).toHaveCount(1);
  return dialog;
}

async function openReport(page, name) {
  await page.goto('/');
  const dialog = await openScope(page);
  await dialog.getByRole('checkbox', { name: 'S001' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  const ids = { Invoiced: 'invoiced', 'PO counts': 'po-counts', 'PO Overview': 'po-overview' };
  await page.evaluate((id) => { globalThis.location.hash = `#/report/${id}`; }, ids[name]);
}

for (const [name, endpoint] of [['Invoiced', /\/odata\/v4\/invoiced\/summary/], ['PO counts', /\/odata\/v4\/po-counts\/Companies/]]) {
  test(name + ' distinguishes an explicit unpublished response', async ({ page }) => {
    await page.route(endpoint, (route) => route.fulfill({
      status: 424, contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Not published for this selection' } }),
    }));
    await openReport(page, name);
    if (name === 'PO counts') {
      // The shared state panel gives the title and the reason as separate lines.
      const panel = page.locator('[aria-live="polite"]').filter({ hasText: 'Missing publication is not an empty result and does not mean zero.' });
      await expect(panel.first()).toContainText('Not published for this selection');
      await expect(panel.first()).toContainText('Missing publication is not an empty result and does not mean zero.');
    } else {
      await expect(page.getByText('Not published for this selection. Missing publication is not an empty result and does not mean zero.')).toBeVisible();
    }
  });
}

test('empty count rows do not establish publication state', async ({ page }) => {
  await page.route(/\/odata\/v4\/po-counts\/(Companies|Vendors)/, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ value: [] }),
  }));
  await openReport(page, 'PO counts');
  await expect(page.getByText('No count rows were returned. Publication state is unknown.')).toBeVisible();
  await expect(page.getByText('Missing publication is not an empty result and does not mean zero.')).toHaveCount(0);
  await expect(page.getByText('Not published for this selection')).toHaveCount(0);
});

test('the no-receipt destination is searchable as Upcoming', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Search/ }).click();
  await page.getByRole('textbox', { name: 'Search pages and actions' }).fill('PO lines with no receipt');
  await page.getByRole('dialog').getByRole('button', { name: /PO lines with no receipt.*Upcoming/ }).click();
  await expect(page.getByRole('heading', { name: 'PO lines with no receipt' })).toBeVisible();
  await expect(page.getByText('Upcoming', { exact: true })).toBeVisible();
});
test('upcoming opened from a report or area route goes back to the Reports library', async ({ page }) => {
  // Regression: the retired 'areas' page must not be the back target. From a
  // report route (and likewise from an area route, whose id is not a back
  // target either) palette-opened upcoming entries fall back to Reports.
  await openReport(page, 'Invoiced');
  await expect(page.getByRole('heading', { level: 1, name: 'Invoiced' })).toBeVisible();
  await page.getByRole('button', { name: /Search/ }).click();
  await page.getByRole('textbox', { name: 'Search pages and actions' }).fill('Suppliers 360');
  await page.getByRole('dialog').getByRole('button', { name: /Suppliers 360.*Upcoming/ }).click();
  await expect(page.getByRole('heading', { name: 'Suppliers 360' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to Reports' }).first().click();
  await expect(page).toHaveURL(/#\/reports$/);
  await expect(page.getByRole('region', { name: 'Reports library' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Page not found' })).toHaveCount(0);

  await page.evaluate(() => { globalThis.location.hash = '#/area/payables'; });
  await expect(page.getByRole('heading', { level: 1, name: 'Payables' })).toBeVisible();
  await page.getByRole('button', { name: /Search/ }).click();
  await page.getByRole('textbox', { name: 'Search pages and actions' }).fill('Suppliers 360');
  await page.getByRole('dialog').getByRole('button', { name: /Suppliers 360.*Upcoming/ }).click();
  await expect(page.getByRole('heading', { name: 'Suppliers 360' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to Reports' }).first().click();
  await expect(page).toHaveURL(/#\/reports$/);
  await expect(page.getByRole('region', { name: 'Reports library' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Page not found' })).toHaveCount(0);
});
test('coming later lives in the library collapsed lists and the palette, never the tree', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/reports'; });
  const library = page.getByRole('region', { name: 'Reports library' });
  await expect(page.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible();

  // Collapsed in the library until the area list is opened.
  const procurement = library.getByRole('article', { name: 'Procurement', exact: true });
  const noReceipt = procurement.getByRole('button', { name: /PO lines with no receipt.*Upcoming/ });
  await expect(noReceipt).toBeHidden();
  await procurement.locator('details > summary').click();
  await expect(noReceipt).toBeVisible();

  // The rail tree lists published reports only, however it is expanded.
  const tree = page.getByRole('navigation', { name: 'Registered reports' });
  await page.getByRole('button', { name: 'Expand Procurement reports' }).click();
  await expect(tree.getByRole('button', { name: /PO lines with no receipt/ })).toHaveCount(0);
  await expect(tree.getByRole('button', { name: 'PO Overview', exact: true })).toBeVisible();

  // Admin coming-later entries are not in the library at all.
  await expect(library.getByRole('button', { name: /Alerts and runbook/ })).toHaveCount(0);
  await library.locator('.library-more > details > summary').click();
  await expect(library.getByRole('button', { name: /Process health.*Upcoming/ })).toBeVisible();
  await expect(library.getByRole('button', { name: /Alerts and runbook/ })).toHaveCount(0);
});
test('PO Overview shows unpublished count coverage as Not published for this selection', async ({ page }) => {
  await page.route(/\/odata\/v4\/po-counts\/Companies/, (route) => route.fulfill({
    status: 424, contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Not published for this selection' } }),
  }));
  await openReport(page, 'PO Overview');
  const card = page.getByRole('region', { name: 'PO count coverage' });
  const notice = card.locator('[aria-live="polite"]').filter({ hasText: 'Not published for this selection' });
  await expect(notice.first()).toContainText('Not published for this selection');
  await expect(notice.first()).not.toContainText('SourceNotPublished');
  await expect(card).not.toContainText('Not loaded yet');
  await expect(card.getByRole('alert')).toHaveCount(0);
});
test('PO Overview withdraws unavailable exports and offers refresh', async ({ page }) => {
  await page.route(/\/odata\/v4\/po-counts\/(Companies|exportCompanies)/, (route) => {
    if (route.request().url().includes('exportCompanies')) return route.fulfill({
      status: 424, contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Not published for this selection' } }),
    });
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ value: [{ version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', po_headers: 3, po_lines: 8 }] }),
    });
  });
  await openReport(page, 'PO Overview');
  const overviewCard = page.getByRole('region', { name: 'PO count coverage', exact: true });
  // The count card renders its rows directly; 3 documents and 8 lines are the
  // mocked values that must be withheld once the publication is reported gone,
  // both from the rows table and from the company comparison bars.
  const countRow = overviewCard.getByRole('row', { name: /^S001 .*exact source 3 .*exact source 8$/ });
  const countBars = page.getByRole('button', { name: /^S001 [38] (documents|lines),/ });
  await expect(countRow).toBeVisible();
  await expect(countBars).toHaveCount(2);
  // Exports live on the Exports tab (UI-9), in the export section labelled
  // 'PO count coverage exports'. A withdrawn export returns the whole dataset
  // to unpublished, so neither tab may keep showing its values.
  await page.getByRole('tab', { name: 'Exports' }).click();
  const card = page.getByRole('region', { name: 'PO count coverage exports', exact: true });
  await card.getByRole('button', { name: 'Export PO count coverage CSV' }).click();
  await expect(card.getByRole('alert')).toContainText('The publication is no longer available');
  await expect(card.getByRole('alert')).toContainText('Previous values and exports are withheld');
  await expect(card.getByRole('button', { name: 'Export PO count coverage CSV' })).toHaveCount(0);
  await expect(card.locator('.po-overview-version')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Overview' }).click();
  await expect(overviewCard.getByRole('alert')).toContainText('The publication is no longer available');
  await expect(overviewCard.getByRole('alert')).toContainText('Previous values and exports are withheld');
  await expect(countRow).toHaveCount(0);
  await expect(countBars).toHaveCount(0);
  await expect(overviewCard.getByRole('table')).toHaveCount(0);
  await expect(overviewCard.getByRole('figure')).toHaveCount(0);
  await overviewCard.getByRole('button', { name: 'Refresh report' }).click();
  await expect(overviewCard.locator('.po-overview-version')).toHaveText(/Service version 7/);
  await expect(countRow).toBeVisible();
  await expect(countBars).toHaveCount(2);
});
