// AUD-19: applying All companies does not forget the companies chosen before.
import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

test('the specific selection comes back after All companies was applied', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  const edit = page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: /^(Edit filters|Companies:)/ });
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  const s001 = dialog.getByRole('checkbox', { name: /\bS001\b/ });
  const s002 = dialog.getByRole('checkbox', { name: /\bS002\b/ });
  const apply = dialog.getByRole('button', { name: 'Apply filters' });
  const open = async () => {
    await edit.click();
    await expect(dialog.locator('.filter-dialog-form')).toHaveCount(1);
  };

  await open();
  await dialog.getByRole('radio', { name: 'Selected companies' }).check();
  await s001.check();
  await apply.click();
  await open();
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await apply.click();
  await expect(dialog).toBeHidden();

  await open();
  await expect(dialog.getByRole('radio', { name: 'All companies' })).toBeChecked();
  await dialog.getByRole('radio', { name: 'Selected companies' }).check();
  await expect(s001).toBeChecked();
  await expect(s002).not.toBeChecked();
});
