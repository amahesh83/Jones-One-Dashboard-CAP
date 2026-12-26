// The document types of migration entries are typed in Admin Settings (intercompany specification 5.6). The test server's
// user is not an administrator, so the service is stood in for, shaped as srv/settings-service.cds gives it.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const NAME = 'intercompany.migration_document_types';
const LABEL = 'Document types of migration entries';
const row = (value) => ({
  name: NAME, group: 'Intercompany', label: LABEL, help: 'Entries of these SAP document types are shown apart.',
  value, default_value: '["ZZ"]', is_default: value === '["ZZ"]', changed_by: null, changed_at: null,
  editable: true, consumer_status: 'verified',
});

test('an administrator types document types, a wrong one is refused, and an empty list shows as None', async ({ page }) => {
  let value = '["ZZ"]';
  const sent = [];
  const answer = (route, json) => route.fulfill({ json });
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => answer(route, { roles: ['DASH_Viewer', 'DASH_Admin'] }));
  await page.route(/\/odata\/v4\/settings\/list\(\)$/, (route) => answer(route, { value: [row(value)] }));
  await page.route(/\/odata\/v4\/rules\/catalogue\(\)$/, (route) => answer(route, { value: [{
    id: NAME, class: 'E', editable: true, consumer_status: 'verified', help: row(value).help,
    default_value: '["ZZ"]', current_value: value, is_default: value === '["ZZ"]',
    effective_timing: 'At the next build of the Intercompany report.',
  }] }));
  await page.route(/\/odata\/v4\/settings\/$/, (route) => route.fulfill({ status: 200, headers: { 'x-csrf-token': 'SYNTHETIC-TOKEN' }, body: '{}' }));
  await page.route(/\/odata\/v4\/settings\/set$/, (route) => {
    sent.push(route.request().postDataJSON());
    value = sent.at(-1).value;
    return route.fulfill({ status: 204, body: '' });
  });

  await page.goto('/#/admin/admin-settings');
  const card = page.locator(`.admin-setting-card[data-setting-name="${NAME}"]`);
  const input = card.getByRole('textbox', { name: `New value for ${LABEL}` });
  const save = page.getByRole('button', { name: `Save change — ${LABEL}`, exact: true });
  await expect(input).toHaveValue('ZZ');
  await expect(save).toBeDisabled();

  await page.addScriptTag({ content: axe.source });
  const violations = await card.evaluate(async (element) => (await element.ownerDocument.defaultView.axe.run(element)).violations.map((v) => v.id));
  expect(violations).toEqual([]);

  await input.fill('ZZZ');
  await save.click();
  await expect(card).toContainText('two letters or digits each, none twice');
  expect(sent).toEqual([]);

  await input.fill('zz, ab');
  await save.click();
  await expect(input).toHaveValue('AB, ZZ');
  await input.fill('');
  await save.click();
  await expect(card.locator('.admin-setting-values')).toContainText('None');
  expect(sent).toEqual([{ name: NAME, value: '["AB","ZZ"]' }, { name: NAME, value: '[]' }]);
});
