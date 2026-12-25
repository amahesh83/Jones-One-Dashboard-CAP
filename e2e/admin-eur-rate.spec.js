// The rate type of group currency EUR is chosen in Admin Settings (decision 37). The test server's user is not an
// administrator, so the service is stood in for, shaped as srv/settings-service.cds gives it.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const NAME = 'currency.eur_rate_type';
const row = (value) => ({
  name: NAME, group: 'Currency', label: 'Rate type for group currency EUR',
  help: 'Applies to all reports at once. No new import is needed. Figures in document and company currency do not change.',
  value, default_value: '"EURX"', is_default: value === '"EURX"', changed_by: null, changed_at: null,
  editable: true, consumer_status: 'verified',
});

test('an administrator chooses EURX, M or P, and it is sent as the service stores it', async ({ page }) => {
  let value = '"EURX"';
  const sent = [];
  const answer = (route, json) => route.fulfill({ json });
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => answer(route, { roles: ['DASH_Viewer', 'DASH_Admin'] }));
  await page.route(/\/odata\/v4\/settings\/list\(\)$/, (route) => answer(route, { value: [row(value)] }));
  await page.route(/\/odata\/v4\/rules\/catalogue\(\)$/, (route) => answer(route, { value: [{
    id: NAME, class: 'E', editable: true, consumer_status: 'verified', help: row(value).help,
    default_value: '"EURX"', current_value: value, is_default: value === '"EURX"', effective_timing: 'From the next EUR request.',
  }] }));
  await page.route(/\/odata\/v4\/settings\/$/, (route) => route.fulfill({ status: 200, headers: { 'x-csrf-token': 'SYNTHETIC-TOKEN' }, body: '{}' }));
  await page.route(/\/odata\/v4\/settings\/set$/, (route) => {
    sent.push(route.request().postDataJSON());
    value = sent.at(-1).value;
    return route.fulfill({ status: 204, body: '' });
  });

  await page.goto('/#/admin/admin-settings');
  const card = page.locator(`.admin-setting-card[data-setting-name="${NAME}"]`);
  await expect(card.getByRole('radio')).toHaveCount(3);
  await expect(card.getByRole('radio', { name: 'EURX (the usual one)' })).toBeChecked();
  await expect(card).toContainText('which rates are missing, are not shown here yet');

  await page.addScriptTag({ content: axe.source });
  const violations = await card.evaluate(async (element) => (await element.ownerDocument.defaultView.axe.run(element)).violations.map((v) => v.id));
  expect(violations).toEqual([]);

  await card.getByRole('radio', { name: 'M', exact: true }).check();
  await page.getByRole('button', { name: 'Save change — Rate type for group currency EUR', exact: true }).click();
  await expect(card.getByRole('radio', { name: 'M', exact: true })).toBeChecked();
  await expect(page.locator('.admin-settings-action-notice')).toContainText('was saved');
  expect(sent).toEqual([{ name: NAME, value: '"M"' }]);
});
