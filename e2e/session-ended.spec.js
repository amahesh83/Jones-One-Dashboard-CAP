// AUD-62: when the session has ended every report asks the user to sign in
// again. "Access denied" is kept for a real refusal (403).
import { expect, test } from '@playwright/test';

const REPORTS = [
  'invoiced', 'paid', 'invoice-timing', 'payables-ageing', 'committed', 'commitment-ageing', 'open-commitment',
  'received', 'po-counts', 'po-overview', 'people', 'down-payment-summary', 'dpc-chain-list', 'supplier-classes',
  'supplier-po-counts', 'fiscal-trend', 'invoiced-by-company', 'allocation',
];
const SIGN_IN = /sign[ -]in/i;

// The shell loads with a live session; every read after that is refused.
async function refuseAfterStart(page, status) {
  await page.goto('/');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByRole('region', { name: 'Home', exact: true })).toBeVisible();
  await page.route(/\/odata\/v4\//, (route) => route.fulfill({
    status, json: { error: { code: status === 403 ? 'AccessDenied' : 'Unauthorized', message: 'Synthetic refusal' } },
  }));
}

const show = (page, hash) => page.evaluate((value) => { globalThis.location.hash = value; }, hash);

for (const report of REPORTS) {
  test(`${report} asks the user to sign in again, not "Access denied"`, async ({ page }) => {
    await refuseAfterStart(page, 401);
    await show(page, `#/report/${report}`);
    const main = page.locator('#main-content');
    // Outside the shell's own banner: the report itself says what to do.
    await expect(main.locator(':scope > :not(.session-expired-banner)').filter({ hasText: SIGN_IN }).first()).toBeVisible();
    await expect(main).not.toContainText(/access denied|do not have access|do not have permission/i);
  });
}

test('Home asks the user to sign in again, not "Access denied"', async ({ page }) => {
  await refuseAfterStart(page, 401);
  await show(page, '#/report/paid');
  await show(page, '#/');
  const home = page.getByRole('region', { name: 'Home' });
  await expect(home).toBeVisible();
  await expect(page.locator('#main-content').getByRole('button', { name: 'Reload and sign in' }).first()).toBeVisible();
  await expect(home).not.toContainText(/access denied|do not have access|do not have permission/i);
});

test('a 403 is still "Access denied", on a report and on Home', async ({ page }) => {
  await refuseAfterStart(page, 403);
  await show(page, '#/report/open-commitment');
  await expect(page.locator('#main-content')).toContainText('Access denied');
  await show(page, '#/');
  await expect(page.getByRole('region', { name: 'Home' })).toContainText('Access denied');
  await expect(page.locator('#main-content')).not.toContainText(SIGN_IN);
});
