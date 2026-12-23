// AUD-28: after a rollback an admin can publish the newer version again, with the
// same confirm step. Synthetic mocked overview.
import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

test('publishes the version the last rollback left, for the confirmed pair only', async ({ page }) => {
  let live = 6;
  const sent = [];
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({ json: { roles: ['DASH_Viewer', 'DASH_Admin'] } }));
  await page.route(/\/odata\/v4\/snapshots\/overview\(\)/, (route) => route.fulfill({ json: { value: [
    { measure: 'invoiced', live_version: live, previous_version: live - 1, rollback_targets: [live - 1], can_roll_back: true,
      republish_version: live === 6 ? 7 : null },
    { measure: 'paid', live_version: 2, previous_version: null, rollback_targets: [], can_roll_back: false, republish_version: null },
  ] } }));
  await page.route(/\/odata\/v4\/snapshots\/republishMeasure$/, (route) => {
    sent.push(route.request().postDataJSON());
    live = 7;
    return route.fulfill({ status: 204 });
  });
  await page.route(/\/odata\/v4\/snapshots\/$/, (route) => route.fulfill({ json: {}, headers: { 'x-csrf-token': 'synthetic-token' } }));
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('link', { name: /History & recovery/ }).click();
  const panel = page.getByRole('region', { name: 'Snapshots history' });

  const publish = panel.getByRole('button', { name: 'Publish invoiced version 7 again' });
  await expect(panel.getByRole('button', { name: /Publish paid/ })).toHaveCount(0);
  await publish.click();
  const dialog = page.getByRole('dialog', { name: 'Confirm publishing again for invoiced' });
  await expect(dialog).toContainText('from 6 to 7');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(sent).toEqual([]);

  await publish.click();
  await dialog.getByRole('button', { name: 'Confirm publish' }).click();
  await expect(panel.getByRole('status').filter({ hasText: 'published invoiced again' })).toBeVisible();
  expect(sent).toEqual([{ measure: 'invoiced', expected_live_version: 6, expected_target_version: 7 }]);
  await expect(panel.getByRole('button', { name: /Publish invoiced/ })).toHaveCount(0);
});

const REFUSALS = [
  [403, 'Only an admin can change the live version', 'The service said: Only an admin can change the live version.'],
  [409, 'The confirmed snapshot versions changed: refresh and confirm again',
    'The service said: The confirmed snapshot versions changed: refresh and confirm again.'],
];
const ACTIONS = [
  ['rollbackMeasure', 'Roll back invoiced to version 5', 'Confirm rollback', 'The rollback was not applied.'],
  ['republishMeasure', 'Publish invoiced version 7 again', 'Confirm publish', 'The version was not published again.'],
];

async function openSnapshots(page, action, answer) {
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({ json: { roles: ['DASH_Viewer', 'DASH_Admin'] } }));
  await page.route(/\/odata\/v4\/snapshots\/overview\(\)/, (route) => route.fulfill({ json: { value: [
    { measure: 'invoiced', live_version: 6, previous_version: 5, rollback_targets: [5], can_roll_back: true, republish_version: 7 },
  ] } }));
  await page.route(/\/odata\/v4\/snapshots\/$/, (route) => route.fulfill({ json: {}, headers: { 'x-csrf-token': 'synthetic-token' } }));
  await page.route(new RegExp(`/odata/v4/snapshots/${action}$`), answer);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('link', { name: /History & recovery/ }).click();
  return page.getByRole('region', { name: 'Snapshots history' });
}

for (const [action, open, confirm, refused] of ACTIONS) {
  for (const [status, message, shown] of REFUSALS) {
    test(`${action} refused with ${status} says so and why`, async ({ page }) => {
      const panel = await openSnapshots(page, action, (route) => route.fulfill({ status, json: { error: { message } } }));
      await panel.getByRole('button', { name: open }).click();
      await page.getByRole('button', { name: confirm }).click();
      const alert = panel.getByRole('alert');
      await expect(alert).toContainText(refused);
      await expect(alert).toContainText(shown);
      await expect(alert).not.toContainText('Could not confirm');
    });
  }

  test(`${action} with a lost answer stays unconfirmed`, async ({ page }) => {
    const panel = await openSnapshots(page, action, (route) => route.abort());
    await panel.getByRole('button', { name: open }).click();
    await page.getByRole('button', { name: confirm }).click();
    await expect(panel.getByRole('alert')).toContainText('Could not confirm');
  });
}
