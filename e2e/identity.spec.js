// AUD-45 and AUD-46: the deployment's own name, who is signed in, and a way to sign out.
import { expect, test } from '@playwright/test';

const mockAccess = (page, access) => page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({
  json: { userKey: 'a'.repeat(32), workspaceKey: 'b', givenName: null, familyName: null, ...access },
}));

async function openProfile(page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Profile and preferences' }).click();
  return page.getByRole('dialog', { name: 'My workspace' });
}

test('shows the environment, the sign-in address when there is no name, the highest role and Sign out', async ({ page }) => {
  await mockAccess(page, {
    roles: ['DASH_Viewer', 'DASH_Admin'], displayName: null, signInName: 'ada@example.test', environment: 'Development',
  });
  const profile = await openProfile(page);
  await expect(profile.getByText('ada@example.test')).toBeVisible();
  await expect(profile.getByText('Admin', { exact: true })).toBeVisible();
  await expect(profile.getByRole('link', { name: /Sign out/ })).toHaveAttribute('href', '/do/logout');
  await page.keyboard.press('Escape');
  await expect(page.locator('.banner-tag')).toHaveText('DEVELOPMENT');
  await expect(page.locator('.sidebar-foot')).toContainText('Development workspace');
  const stored = await page.evaluate(() => JSON.stringify([Object.entries(globalThis.localStorage), Object.entries(globalThis.sessionStorage)]));
  expect(stored).not.toContain('ada@example.test');
});

test('a name is shown instead of the address, and no environment is shown when the server gives none', async ({ page }) => {
  await mockAccess(page, { roles: ['DASH_Viewer'], displayName: 'Ada Synthetic', signInName: 'ada@example.test', environment: null });
  const profile = await openProfile(page);
  await expect(profile.getByText('Ada Synthetic')).toBeVisible();
  await expect(profile.getByText('ada@example.test')).toHaveCount(0);
  await expect(profile.getByText('Viewer', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.banner-tag')).toHaveCount(0);
  await expect(page.locator('.sidebar-foot')).not.toContainText('workspace');
});
