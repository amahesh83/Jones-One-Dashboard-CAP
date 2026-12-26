// AUD-31, AUD-57: the shell's answer about published measures also serves the report that asks after it has arrived.
import { test, expect } from '@playwright/test';

test('a report that opens after the shell has its answer does not ask for the measures again', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await page.goto('about:blank');

  // The report's figures, which its practice-data label waits for, are held until the shell has its answer.
  let asked = 0;
  let arrived;
  const answered = new Promise((resolve) => { arrived = resolve; });
  const isMeasures = (request) => /odata\/v4\/information\/measures\(\)/.test(request.url());
  page.on('request', (request) => { if (isMeasures(request)) asked += 1; });
  page.on('requestfinished', (request) => { if (isMeasures(request)) arrived(); });
  await page.route('**/odata/v4/invoiced/**', async (route) => {
    await answered;
    await route.continue();
  });

  await page.goto('/#/report/invoiced');
  await expect(page.getByRole('heading', { level: 1, name: /Invoiced/ })).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(asked).toBe(1);
});
