// Supplier classes hold lines of unknown origin, which the Invoiced total leaves out: each breakdown says so.
import { expect, test } from '@playwright/test';

const NOTE = 'Includes any invoice lines of unknown origin, which the Invoiced total leaves out.';

// The choice of companies is kept while only the address after # changes.
const open = (page, hash) => page.evaluate((next) => { globalThis.location.hash = next; }, hash);

test('every supplier class breakdown says that unknown origin lines are in it', async ({ page }) => {
  await page.goto('/#/report/supplier-classes');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByRole('region', { name: 'Amounts by supplier class' })).toBeVisible();
  await expect(page.getByText(NOTE).filter({ visible: true })).toHaveCount(1);
  await page.getByRole('tab', { name: 'Rows' }).click();
  await expect(page.getByRole('region', { name: 'Rows' }).getByText(NOTE)).toBeVisible();

  await open(page, '#/report/invoiced');
  await expect(page.getByRole('region', { name: 'Supplier classes' })).toContainText(NOTE);
  await open(page, '#/area/suppliers');
  await expect(page.getByRole('region', { name: 'Supplier activity' })).toContainText(NOTE);
  await open(page, '#/compare');
  // Compare keeps the classes with the exact amounts.
  await page.getByText('All measures and exact amounts').click();
  await expect(page.getByRole('heading', { name: 'Spend by supplier class' })).toBeVisible();
  await expect(page.getByText(NOTE).filter({ visible: true }).first()).toBeVisible();
});
