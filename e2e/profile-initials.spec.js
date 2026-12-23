// AUD-44: the profile circle shows the signed-in person's initials or a person
// icon, and reads out as its purpose only. Names are synthetic.
import { expect, test } from '@playwright/test';

async function open(page, who) {
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({ json: { roles: ['DASH_Viewer'], ...who } }));
  await page.goto('/');
  return page.getByRole('button', { name: 'Profile and preferences', exact: true });
}

test('the profile circle shows the signed-in person\'s initials', async ({ page }) => {
  const button = await open(page, { givenName: 'Robin', familyName: 'Vale' });
  await expect(button.locator('span').first()).toHaveText('RV');
});

test('with no name the profile circle is a person icon, not letters', async ({ page }) => {
  const button = await open(page, {});
  await expect(button.locator('svg')).toBeVisible();
  await expect(button.locator('span').first()).toHaveText('');
});
