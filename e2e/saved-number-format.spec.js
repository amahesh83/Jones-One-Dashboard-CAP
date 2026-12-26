// AUD-29: the saved Numbers & Currency format applies to the reports and Home,
// not only to the settings preview. Currency precision: BHD 3 decimals, JPY 0.
import { test, expect } from '@playwright/test';

async function saveCurrencyPrecision(page) {
  await page.goto('/#/settings/appearance');
  const card = page.getByRole('heading', { name: 'Numbers & Currency', exact: true })
    .locator('xpath=ancestor::*[.//select][1]');
  await card.getByRole('combobox', { name: 'Decimal places', exact: true }).selectOption('currency');
  await card.getByRole('button', { name: 'Save number format', exact: true }).click();
}

async function allCompanies(page) {
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
}

const open = (page, hash) => page.evaluate((value) => { globalThis.location.hash = value; }, hash);

// The figures on display; the exact values beside them stay as returned.
const shown = (page) => page.locator('#main-content .report-number-display, #main-content .jo-moneycard b');

test('reports and Home show BHD with three decimals and yen with none once saved', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await saveCurrencyPrecision(page);
  await open(page, '#/home-classic');
  await allCompanies(page);
  const money = page.locator('#main-content .jo-moneycards');
  await expect(money).toContainText(/JPY 800(?![.\d])/);
  await expect(money).not.toContainText(/JPY [\d,]+\.\d/);

  await open(page, '#/report/invoiced');
  await expect(shown(page).filter({ hasText: 'BHD 80.000' }).first()).toBeVisible();
  await expect(shown(page).filter({ hasText: /JPY [\d,]+\.\d|BHD [\d,]+\.\d\d(?!\d)/ })).toHaveCount(0);

  await open(page, '#/report/invoiced-by-company');
  // AUD-69: the report opens on company currency; these figures are the document ones.
  await page.getByRole('group', { name: 'Currency' }).getByRole('button', { name: 'Document', exact: true }).click();
  await expect(page.locator('.invoiced-by-company-bar-value').filter({ hasText: 'BHD 80.000' })).toBeVisible();
  await expect(shown(page).filter({ hasText: /BHD [\d,]+\.\d\d(?!\d)/ })).toHaveCount(0);

  await open(page, '#/report/supplier-classes');
  await expect(page.locator('.supplier-classes-bar-value').filter({ hasText: /JPY 800(?![.\d])/ })).toBeVisible();
  await expect(shown(page).filter({ hasText: /JPY [\d,]+\.\d/ })).toHaveCount(0);
});
