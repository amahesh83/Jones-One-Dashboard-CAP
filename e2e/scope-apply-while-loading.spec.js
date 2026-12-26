// AUD-43: Apply filters pressed before the company list has arrived used to
// refuse "All companies". It now waits for the list. Synthetic test server.
import { expect, test } from '@playwright/test';

test('Apply filters waits for the company list, then applies All companies', async ({ page }) => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  const apply = dialog.getByRole('button', { name: 'Apply filters' });

  await expect(apply).toBeDisabled();
  await expect(apply).toHaveAccessibleDescription('The company list is still loading.');
  await expect(dialog).not.toContainText('Choose at least one company');

  release();
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Report filters' })).toContainText('All');
});
