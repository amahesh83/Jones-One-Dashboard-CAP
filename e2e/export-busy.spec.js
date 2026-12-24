// AUD-06: only one large export runs at a time, and it can take minutes. The screen says it is working, lets the
// person carry on, and says plainly when the server is busy with another one.
import { expect, test } from '@playwright/test';
import { chooseScope, installAcceptanceRoutes } from './v3-fixtures.js';

const BUSY = 'Another large export is running, or one you cancelled is still finishing. Try again in a few minutes.';
const busy = { status: 429, json: { error: { code: 'ExportBusy', message: 'Another large export is running. Try again in a few minutes.' } } };

async function openInvoicedExport(page) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await page.getByRole('button', { name: 'Choose scope' }).click();
  await page.getByLabel('All companies I can access').check();
  await page.getByRole('button', { name: 'Show' }).click();
  await page.getByRole('tab', { name: 'Exports' }).click();
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export Invoiced' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('the Invoiced dialog stays open and says when another large export is running', async ({ page }) => {
  await page.route(/\/odata\/v4\/invoiced\/exportLines/, (route) => route.fulfill(busy));
  const dialog = await openInvoicedExport(page);
  await expect(dialog).toContainText('500,000 rows maximum');
  await dialog.getByRole('radio', { name: 'Excel' }).check();
  await expect(dialog).toContainText('5,000 rows maximum');
  await dialog.getByRole('button', { name: 'Download Excel' }).click();
  await expect(dialog.getByRole('status')).toHaveText(BUSY);
  await expect(dialog.getByRole('button', { name: 'Download Excel' })).toBeEnabled();
  await expect(page.locator('.report-state-panel[data-state="error"]')).toHaveCount(0);
});

test('closing the dialog while the file is made keeps preparing it, and it is still saved', async ({ page }) => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route(/\/odata\/v4\/invoiced\/exportLines/, async (route) => {
    await held;
    await route.fulfill({ status: 200, contentType: 'text/csv', body: 'synthetic\n1\n' });
  });
  const dialog = await openInvoicedExport(page);
  await dialog.getByRole('button', { name: 'Download CSV' }).click();
  await expect(dialog.getByRole('status')).toContainText('A large file can take a few');
  await dialog.getByRole('button', { name: 'Close and keep preparing' }).click();
  await expect(dialog).toHaveCount(0);
  const download = page.waitForEvent('download');
  release();
  expect((await download).suggestedFilename()).toMatch(/^jod_invoiced_v\d+\.csv$/);
});

test('a busy answer that arrives after the dialog was closed is said on the page, on whichever tab is open', async ({ page }) => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route(/\/odata\/v4\/invoiced\/exportLines/, async (route) => {
    await held;
    await route.fulfill(busy);
  });
  const dialog = await openInvoicedExport(page);
  await dialog.getByRole('button', { name: 'Download CSV' }).click();
  await dialog.getByRole('button', { name: 'Close and keep preparing' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('tab', { name: 'Overview' }).click();
  release();
  await expect(page.getByRole('status').filter({ hasText: BUSY })).toBeVisible();
  await expect(page.locator('.report-state-panel[data-state="error"]')).toHaveCount(0);
});

test('a report page says it is preparing the file, holds that button only, and keeps its figures when the server is busy', async ({ page }) => {
  await installAcceptanceRoutes(page);
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route(/\/odata\/v4\/allocation\/exportCoverage/, async (route) => {
    await held;
    await route.fulfill(busy);
  });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await chooseScope(page, { companies: ['IE01'] });
  await page.goto('/#/report/allocation/exports');
  const group = page.getByRole('group', { name: 'Export Allocation coverage' });
  await group.getByRole('button', { name: 'Export CSV' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Download|^Export/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Preparing the file.' })).toBeVisible();
  await expect(group.getByRole('button', { name: 'Export CSV' })).toBeDisabled();
  await expect(group.getByRole('button', { name: 'Export Excel' })).toBeEnabled();
  release();
  await expect(page.getByRole('status').filter({ hasText: BUSY })).toBeVisible();
  await expect(group.getByRole('button', { name: 'Export CSV' })).toBeEnabled();
  await expect(page.locator('#main-content')).toContainText('Data version 8');
});
