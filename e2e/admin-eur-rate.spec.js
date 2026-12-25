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

  // What each type would give, as settings/eurStatus() answers: made-up counts.
  await page.route(/\/odata\/v4\/settings\/eurStatus\(\)$/, (route) => answer(route, {
    rate_type: JSON.parse(value),
    rate_types: [
      { rate_type: 'EURX', ready: 3, incomplete: 0, failed: 0 },
      { rate_type: 'M', ready: 1, incomplete: 1, failed: 1 },
      { rate_type: 'P', ready: 0, incomplete: 0, failed: 0 },
    ],
    reports: [
      { report: 'invoiced', rate_type: 'M', state: 'incomplete', reason: '3 lines without a rate' },
      { report: 'lifecycle', rate_type: 'M', state: 'failed', reason: 'check E1' },
    ],
    missing: [{ rate_type: 'M', currency: 'SEK', reason: 'first_rate_later', first_month: '2026-01', last_month: '2026-02',
      first_rate: '2026-03-01', reports: ['fiscal-periods', 'invoiced'], companies: ['S001', 'S002'], lines: 3 }],
  }));

  await page.goto('/#/admin/admin-settings');
  const card = page.locator(`.admin-setting-card[data-setting-name="${NAME}"]`);
  await expect(card.getByRole('radio')).toHaveCount(3);
  await expect(card.getByRole('radio', { name: 'EURX (the usual one)' })).toBeChecked();
  const byType = card.getByRole('region', { name: 'Reports by rate type' });
  await expect(byType.getByRole('row', { name: 'EURX (in use) 3 0 0' })).toBeVisible();
  await expect(card.getByText('With EURX, every report with EUR figures is ready.')).toBeVisible();
  // Seen before saving: what the other type would give, and which rates it lacks.
  await card.getByRole('radio', { name: 'M', exact: true }).check();
  await expect(card.getByText('With M, 1 report would be incomplete and 1 report would be held back. You can still save this choice.')).toBeVisible();
  await expect(card.getByRole('list', { name: 'Reports not ready with M' }).getByRole('listitem'))
    .toHaveText(['Invoiced: Incomplete, 3 lines without a rate', 'Order statuses: Held back, check E1']);
  await card.getByText('Missing rates (1)').click();
  const gap = card.getByRole('region', { name: 'Missing rates' }).getByRole('row').filter({ hasText: 'SEK' });
  await expect(gap).toContainText('The first rate is from a later date');
  await expect(gap).toContainText('Fiscal periods, Invoiced');
  await expect(gap).toContainText('S001, S002');
  await card.getByRole('radio', { name: 'P', exact: true }).check();
  await expect(card.getByText('No report has EUR figures for P yet.')).toBeVisible();
  expect(sent).toEqual([]);

  await page.addScriptTag({ content: axe.source });
  const violations = await card.evaluate(async (element) => (await element.ownerDocument.defaultView.axe.run(element)).violations.map((v) => v.id));
  expect(violations).toEqual([]);

  await card.getByRole('radio', { name: 'M', exact: true }).check();
  await page.getByRole('button', { name: 'Save change — Rate type for group currency EUR', exact: true }).click();
  await expect(card.getByRole('radio', { name: 'M', exact: true })).toBeChecked();
  await expect(page.locator('.admin-settings-action-notice')).toContainText('was saved');
  expect(sent).toEqual([{ name: NAME, value: '"M"' }]);
  // The table is read again, so it names the type now in use.
  await expect(byType.getByRole('row', { name: 'M (in use) 1 1 1' })).toBeVisible();
  await expect(byType.getByRole('row', { name: 'EURX 3 0 0' })).toBeVisible();
});

test('the choice can still be made when the report states cannot be read', async ({ page }) => {
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({ json: { roles: ['DASH_Viewer', 'DASH_Admin'] } }));
  await page.route(/\/odata\/v4\/settings\/list\(\)$/, (route) => route.fulfill({ json: { value: [row('"EURX"')] } }));
  await page.route(/\/odata\/v4\/rules\/catalogue\(\)$/, (route) => route.fulfill({ json: { value: [{
    id: NAME, class: 'E', editable: true, consumer_status: 'verified', help: row('"EURX"').help,
    default_value: '"EURX"', current_value: '"EURX"', is_default: true, effective_timing: 'From the next EUR request.',
  }] } }));
  await page.route(/\/odata\/v4\/settings\/eurStatus\(\)$/, (route) => route.fulfill({ status: 500, json: { error: { message: 'Synthetic failure' } } }));
  await page.goto('/#/admin/admin-settings');
  const card = page.locator(`.admin-setting-card[data-setting-name="${NAME}"]`);
  await expect(card.getByRole('alert')).toContainText('Ready reports and missing rates could not be read: The service is temporarily unavailable.');
  await card.getByRole('radio', { name: 'M', exact: true }).check();
  await expect(card.getByRole('button', { name: 'Save change — Rate type for group currency EUR' })).toBeEnabled();
});
