import { expect, test } from '@playwright/test';

const json = (body) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function mockShell(page) {
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, (route) => route.fulfill(json({
    value: [
      { code: 'S001', name: 'Synthetic Company 01', currency: null },
      { code: 'S002', name: 'Synthetic Company 02', currency: null },
    ],
  })));
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill(json({
    roles: ['DASH_Viewer'],
  })));
}

const openPalette = async (page) => {
  const dialog = page.getByRole('dialog', { name: 'Search pages and actions' });
  if (!(await dialog.isVisible())) await page.keyboard.press('Control+k');
  await expect(dialog).toBeVisible();
  const input = dialog.getByLabel('Search pages and actions');
  await expect(input).toBeFocused();
  return { dialog, input };
};

test('rail report order follows the approved area.reportIds order for every area', async ({ page }) => {
  await mockShell(page);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();

  const expectedOrder = [
    {
      id: 'procurement', label: 'Procurement',
      titles: ['PO Overview', 'PO counts', 'Committed', 'Open Commitment', 'Commitment Ageing', 'Received', 'People'],
    },
    {
      id: 'payables', label: 'Finance & Payables',
      titles: ['Invoiced', 'Payables Ageing', 'Recoverable money', 'Invoice Timing', 'Paid', 'Intercompany'],
    },
    {
      id: 'projects', label: 'Projects & Margins',
      titles: ['Down Payment Chains — FY2025 activity', 'Down Payment Chain List', 'Project margin (draft)'],
    },
    {
      id: 'suppliers', label: 'Suppliers',
      titles: ['Spend by supplier class', 'Suppliers by PO count'],
    },
    {
      id: 'group-finance', label: 'Group finance',
      titles: ['Invoiced by company', 'Fiscal Trend', 'Allocation'],
    },
  ];

  const reportsNav = page.getByRole('navigation', { name: 'Registered reports' });
  for (const area of expectedOrder) {
    await reportsNav.getByRole('button', { name: `Expand ${area.label} reports` }).click();
    const subnav = page.locator(`#area-reports-${area.id}`);
    await expect(subnav).toBeVisible();
    await expect(subnav.locator('.report-link > span')).toHaveText(area.titles);
  }

  // A direct report URL still opens the exact report, expands its parent with
  // the approved order, marks it current and keeps the tree in tab order.
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByRole('heading', { level: 1, name: 'Invoiced', exact: true })).toBeVisible();
  const payables = page.locator('#area-reports-payables');
  await expect(payables.locator('.report-link > span')).toHaveText(expectedOrder[1].titles);
  const invoiced = reportsNav.getByRole('button', { name: 'Invoiced', exact: true });
  await expect(invoiced).toHaveAttribute('aria-current', 'page');
  await invoiced.focus();
  await page.keyboard.press('Tab');
  await expect(payables.getByRole('button', { name: 'Payables Ageing', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(invoiced).toBeFocused();
});

test('command palette searches report questions, definitions, areas and authorised companies', async ({ page }) => {
  await mockShell(page);
  const companiesLoaded = page.waitForResponse((response) => response.url().includes('/odata/v4/companies/myCompanies()'));
  const accessLoaded = page.waitForResponse((response) => response.url().includes('/odata/v4/companies/myAccess()'));
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await Promise.all([companiesLoaded, accessLoaded]);

  let { dialog, input } = await openPalette(page);

  // The approved report question finds its report and keyboard navigation reaches it.
  await input.fill('Which invoices came through without a PO?');
  const results = dialog.locator('.palette-results button');
  await expect(results).toHaveCount(1);
  const questionResult = dialog.getByRole('button', { name: /^Invoiced Finance & Payables/ });
  await expect(questionResult).toBeVisible();
  await input.press('ArrowDown');
  await expect(questionResult).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/report\/invoiced$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Invoiced', exact: true })).toBeVisible();

  await page.evaluate(() => { globalThis.location.hash = '#/home'; });
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();

  // Definitions and area decision questions are searchable metadata too.
  ({ dialog, input } = await openPalette(page));
  await input.fill('ambiguous invoices');
  await expect(dialog.getByRole('button', { name: /^Invoice Timing Finance & Payables/ })).toBeVisible();
  await input.fill('what value is still committed');
  await expect(dialog.getByRole('button', { name: /^Procurement Area/ })).toBeVisible();

  // Canonical order and no duplicate entries for a shared title/definition term.
  await input.fill('Invoiced');
  const duplicateCheck = await results.evaluateAll((buttons) => buttons.map((button) => button.textContent));
  expect(duplicateCheck.length).toBeGreaterThanOrEqual(2);
  expect(new Set(duplicateCheck).size).toBe(duplicateCheck.length);
  const names = await results.allTextContents();
  expect(names[0]).toContain('Invoiced');
  expect(names[0]).toContain('Finance & Payables');
  expect(names[1]).toContain('Invoiced by company');

  // Only the caller's own companies are indexed, sorted by code, by code or name.
  await input.fill('S001');
  await expect(dialog.getByRole('button', { name: /^S001 · Synthetic Company 01 Company/ })).toBeVisible();
  await input.fill('Synthetic Company');
  await expect(results).toHaveCount(2);
  await expect(results.nth(0)).toContainText('S001');
  await expect(results.nth(1)).toContainText('S002');
  await input.fill('S009');
  await expect(results).toHaveCount(0);

  // Choosing a company opens the scope controls pre-set to that authorised code.
  await input.fill('S001');
  await dialog.getByRole('button', { name: /^S001 · Synthetic Company 01 Company/ }).click();
  await expect(page.getByRole('dialog', { name: 'Search pages and actions' })).toHaveCount(0);
  const scope = page.getByRole('dialog', { name: 'Report scope' });
  await expect(scope).toBeVisible();
  await expect(scope.getByRole('checkbox', { name: /^S001/ })).toBeChecked();
  await expect(scope.getByRole('checkbox', { name: /^S002/ })).not.toBeChecked();
  await page.keyboard.press('Escape');

  // A viewer still sees no admin page in the palette.
  ({ dialog, input } = await openPalette(page));
  await input.fill('Data Feeds');
  await expect(results).toHaveCount(0);
});

test('Reports library Find a report matches question and definition text consistently', async ({ page }) => {
  await mockShell(page);
  const accessLoaded = page.waitForResponse((response) => response.url().includes('/odata/v4/companies/myAccess()'));
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await accessLoaded;
  await page.evaluate(() => { globalThis.location.hash = '#/reports'; });
  const library = page.getByRole('region', { name: 'Reports library' });
  await expect(library.getByRole('heading', { level: 1, name: 'Reports', exact: true })).toBeVisible();

  await library.getByRole('button', { name: 'Find a report' }).click();
  const dialog = page.getByRole('dialog', { name: 'Search pages and actions' });
  await expect(dialog).toBeVisible();
  const input = dialog.getByLabel('Search pages and actions');
  await expect(input).toBeFocused();

  await input.fill('Supplier invoices signed and net of tax');
  await expect(dialog.getByRole('button', { name: /^Invoiced Finance & Payables/ })).toBeVisible();

  await input.fill('Which invoices came through without a PO?');
  await expect(dialog.locator('.palette-results button')).toHaveCount(1);
  await dialog.getByRole('button', { name: /^Invoiced Finance & Payables/ }).click();
  await expect(page).toHaveURL(/#\/report\/invoiced$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Invoiced', exact: true })).toBeVisible();
});
