import { expect, test } from '@playwright/test';

// Numbers & Currency preferences UI acceptance on the mounted app with
// synthetic route mocks only (same shape as e2e/settings.spec.js). The
// selector/grouping/precision expectations mirror the approved examples in
// 03-REPORTS-AND-NUMBERS.md and are exercised through the real Settings card.
//
// Shell scope note: the mounted Numbers & Currency card is scoped only when
// companies/myAccess() returns explicit user and workspace tokens. The mocks
// below return the real myAccess shape with no person (roles, userKey null,
// workspaceKey 'jones-one'), so these tests exercise the unscoped path: Save
// applies in the open tab only, writes no jod-number-format key and cannot
// persist across reloads. Explicit-token scoping, reload persistence,
// cross-screen application without refetch, storage events and cross-user
// isolation are proven in e2e/shell-prefs-company-first.spec.js. Scoped
// rendering/payload/isolation/corrupt fallback at component level are covered
// by test/settings-numbers-ui.test.js.

const COMPANY_FIXTURE = [
  { code: 'S001', name: 'Synthetic One' },
  { code: 'S002', name: null },
];

async function mockSettingsRoutes(page) {
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)$/, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ value: COMPANY_FIXTURE }),
  }));
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)$/, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      roles: ['DASH_Viewer', 'DASH_Analyst'], userKey: null, workspaceKey: 'jones-one',
    }),
  }));
}

async function openSettings(page, section = 'appearance') {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate((hash) => { globalThis.location.hash = hash; }, `#/settings/${section}`);
  await expect(page).toHaveURL(new RegExp(`#/settings/${section}$`));
  const panel = page.getByRole('region', { name: 'Settings', exact: true });
  await expect(panel.getByRole('heading', { name: 'Settings', exact: true, level: 1 })).toBeVisible();
  return panel;
}

function numbersCard(panel) {
  return panel.getByRole('region', { name: 'Numbers & Currency', exact: true });
}

function sample(card, label) {
  return card.locator('.settings-number-sample').filter({ hasText: label });
}

function outputFor(card, label) {
  return sample(card, label).locator('output');
}

function exactNoteFor(card, label) {
  return sample(card, label).locator('.settings-number-exact');
}

function statusFor(card) {
  return card.locator('.settings-numbers-foot p[role="status"]');
}

function optionsFor(combobox) {
  return combobox.evaluate((select) => [...select.options].map((option) => ({
    value: option.value,
    label: option.textContent.trim(),
  })));
}

async function textContentOf(locator) {
  return locator.evaluate((element) => element.textContent);
}

async function storageSnapshot(page) {
  return page.evaluate(() => Object.fromEntries(
    Object.keys(globalThis.localStorage).sort()
      .map((key) => [key, globalThis.localStorage.getItem(key)]),
  ));
}

async function expectPreviewDefaults(card) {
  await expect(outputFor(card, 'Positive amount · AED')).toHaveText('AED 4,307,094.84');
  await expect(outputFor(card, 'Negative amount · AED')).toHaveText('AED (155,245.80)');
  await expect(outputFor(card, 'Zero amount · AED')).toHaveText('AED 0.00');
  await expect(outputFor(card, 'Count · invoice lines')).toHaveText('100,100');
  await expect(outputFor(card, 'Ratio · share of total')).toHaveText('17.15%');
  const residual = outputFor(card, 'Tiny residual · AED');
  await expect(residual).toHaveText('AED 0.00');
  await expect(residual).toHaveAttribute('aria-label', 'Tiny residual · AED: AED 0.00 (exact AED 0.004)');
  await expect(exactNoteFor(card, 'Tiny residual · AED')).toHaveText('Exact: AED 0.004');
  await expect(outputFor(card, 'Company key / fiscal year')).toHaveText('00010');
}

test('Numbers & Currency card exposes all approved controls, labels and preview samples', async ({ page }) => {
  await mockSettingsRoutes(page);
  const panel = await openSettings(page);
  const card = numbersCard(panel);

  await expect(card.getByRole('heading', { name: 'Numbers & Currency', exact: true })).toBeVisible();
  await expect(card).toContainText('Changes preview immediately; Save applies the draft across the open app without reloading.');

  const grouping = card.getByRole('combobox', { name: 'Grouping', exact: true });
  await expect(grouping).toHaveValue('comma');
  expect(await optionsFor(grouping)).toEqual([
    { value: 'comma', label: 'Comma · 1,234,567.89' },
    { value: 'point', label: 'Point · 1.234.567,89' },
    { value: 'space', label: 'Space · 1 234 567,89' },
    { value: 'indian', label: 'Indian · 12,34,567.89' },
    { value: 'none', label: 'Off · 1234567.89' },
  ]);

  const decimals = card.getByRole('combobox', { name: 'Decimal places', exact: true });
  await expect(decimals).toHaveValue('2');
  expect(await optionsFor(decimals)).toEqual([
    { value: '0', label: '0' },
    { value: '1', label: '1' },
    { value: '2', label: '2' },
    { value: '3', label: '3' },
    { value: '4', label: '4' },
    { value: '6', label: '6' },
    { value: 'original', label: 'Original precision' },
    { value: 'currency', label: 'Currency precision' },
  ]);

  const display = card.getByRole('group', { name: 'Display', exact: true });
  await expect(display.getByRole('button', { name: 'Exact', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(display.getByRole('button', { name: 'Compact', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(display.getByRole('button', { name: 'Automatic', exact: true })).toHaveAttribute('aria-pressed', 'false');

  const currencyLabel = card.getByRole('combobox', { name: 'Currency label', exact: true });
  await expect(currencyLabel).toHaveValue('iso-before');
  expect((await optionsFor(currencyLabel)).map((option) => option.value)).toEqual([
    'iso-before', 'iso-after', 'symbol',
  ]);

  const percent = card.getByRole('combobox', { name: 'Percentage decimals', exact: true });
  await expect(percent).toHaveValue('2');
  expect((await optionsFor(percent)).map((option) => option.value)).toEqual(['0', '1', '2', '3']);

  const negative = card.getByRole('group', { name: 'Negative amounts', exact: true });
  await expect(negative.getByRole('button', { name: '(1,234.56)', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  await expect(negative.getByRole('button', { name: '-1,234.56', exact: true }))
    .toHaveAttribute('aria-pressed', 'false');

  const preview = card.getByRole('region', { name: 'Preview', exact: true });
  await expect(preview.getByRole('heading', { name: 'Preview', exact: true })).toBeVisible();
  await expect(preview.locator('.settings-numbers-preview-head small'))
    .toHaveText('Amounts show 2 decimal places; percentages use up to 2. Counts stay whole.');
  await expect(card.locator('.settings-number-sample')).toHaveCount(7);
  expect(await card.locator('.settings-number-sample dt small').allTextContents()).toEqual([
    '4307094.84', '-155245.800000', '0', '100100', '0.1715', '0.004', '00010',
  ]);
  await expectPreviewDefaults(card);
  await expect(statusFor(card)).toHaveText('');

  // Accessible names carry the complete rendered value or exact source.
  await expect(outputFor(card, 'Positive amount · AED'))
    .toHaveAttribute('aria-label', 'Positive amount · AED: AED 4,307,094.84');
  await expect(outputFor(card, 'Negative amount · AED'))
    .toHaveAttribute('aria-label', 'Negative amount · AED: AED (155,245.80)');
  await expect(outputFor(card, 'Company key / fiscal year'))
    .toHaveAttribute('aria-label', 'Company key / fiscal year: 00010');
});

test('Grouping choices update the live preview for comma, point, non-breaking space, Indian and Off', async ({ page }) => {
  await mockSettingsRoutes(page);
  const panel = await openSettings(page);
  const card = numbersCard(panel);
  const grouping = card.getByRole('combobox', { name: 'Grouping', exact: true });
  const status = statusFor(card);

  await grouping.selectOption('point');
  await expect(status).toHaveText('Preview updated. Choose Save number format to apply it.');
  await expect(outputFor(card, 'Positive amount · AED')).toHaveText('AED 4.307.094,84');
  await expect(outputFor(card, 'Negative amount · AED')).toHaveText('AED (155.245,80)');
  await expect(outputFor(card, 'Zero amount · AED')).toHaveText('AED 0,00');
  await expect(outputFor(card, 'Count · invoice lines')).toHaveText('100.100');
  await expect(outputFor(card, 'Ratio · share of total')).toHaveText('17,15%');
  await expect(outputFor(card, 'Tiny residual · AED')).toHaveText('AED 0,00');
  await expect(exactNoteFor(card, 'Tiny residual · AED')).toHaveText('Exact: AED 0,004');
  await expect(outputFor(card, 'Company key / fiscal year')).toHaveText('00010');

  await grouping.selectOption('space');
  expect(await textContentOf(outputFor(card, 'Positive amount · AED'))).toBe('AED 4\u00A0307\u00A0094,84');
  expect(await textContentOf(outputFor(card, 'Negative amount · AED'))).toBe('AED (155\u00A0245,80)');
  expect(await textContentOf(outputFor(card, 'Count · invoice lines'))).toBe('100\u00A0100');
  expect(await textContentOf(outputFor(card, 'Ratio · share of total'))).toBe('17,15%');
  expect(await textContentOf(exactNoteFor(card, 'Tiny residual · AED'))).toBe('Exact: AED 0,004');
  await expect(outputFor(card, 'Company key / fiscal year')).toHaveText('00010');

  await grouping.selectOption('indian');
  await expect(outputFor(card, 'Positive amount · AED')).toHaveText('AED 43,07,094.84');
  await expect(outputFor(card, 'Negative amount · AED')).toHaveText('AED (1,55,245.80)');
  await expect(outputFor(card, 'Zero amount · AED')).toHaveText('AED 0.00');
  await expect(outputFor(card, 'Count · invoice lines')).toHaveText('1,00,100');
  await expect(outputFor(card, 'Ratio · share of total')).toHaveText('17.15%');
  await expect(exactNoteFor(card, 'Tiny residual · AED')).toHaveText('Exact: AED 0.004');
  await expect(outputFor(card, 'Company key / fiscal year')).toHaveText('00010');

  await grouping.selectOption('none');
  await expect(outputFor(card, 'Positive amount · AED')).toHaveText('AED 4307094.84');
  await expect(outputFor(card, 'Negative amount · AED')).toHaveText('AED (155245.80)');
  await expect(outputFor(card, 'Count · invoice lines')).toHaveText('100100');
  await expect(exactNoteFor(card, 'Tiny residual · AED')).toHaveText('Exact: AED 0.004');
  await expect(outputFor(card, 'Company key / fiscal year')).toHaveText('00010');
});

test('Precision, display, currency label, percentage decimals and negative style drive the preview', async ({ page }) => {
  await mockSettingsRoutes(page);
  const panel = await openSettings(page);
  const card = numbersCard(panel);
  const decimals = card.getByRole('combobox', { name: 'Decimal places', exact: true });
  const positive = outputFor(card, 'Positive amount · AED');
  const negative = outputFor(card, 'Negative amount · AED');
  const zero = outputFor(card, 'Zero amount · AED');
  const residual = outputFor(card, 'Tiny residual · AED');
  const ratio = outputFor(card, 'Ratio · share of total');

  await decimals.selectOption('0');
  await expect(positive).toHaveText('AED 4,307,095');
  await expect(exactNoteFor(card, 'Positive amount · AED')).toHaveText('Exact: AED 4,307,094.84');
  await expect(negative).toHaveText('AED (155,246)');
  await expect(zero).toHaveText('AED 0');
  await expect(residual).toHaveText('AED 0');

  await decimals.selectOption('1');
  await expect(positive).toHaveText('AED 4,307,094.8');
  await expect(negative).toHaveText('AED (155,245.8)');
  await expect(zero).toHaveText('AED 0.0');

  await decimals.selectOption('2');
  await expectPreviewDefaults(card);

  await decimals.selectOption('3');
  await expect(positive).toHaveText('AED 4,307,094.840');
  await expect(negative).toHaveText('AED (155,245.800)');
  await expect(residual).toHaveText('AED 0.004');
  await expect(exactNoteFor(card, 'Tiny residual · AED')).toHaveCount(0);

  await decimals.selectOption('4');
  await expect(positive).toHaveText('AED 4,307,094.8400');
  await expect(negative).toHaveText('AED (155,245.8000)');
  await expect(residual).toHaveText('AED 0.0040');

  await decimals.selectOption('6');
  await expect(positive).toHaveText('AED 4,307,094.840000');
  await expect(negative).toHaveText('AED (155,245.800000)');
  await expect(zero).toHaveText('AED 0.000000');

  await decimals.selectOption('original');
  await expect(card.locator('.settings-numbers-preview-head small'))
    .toHaveText('Original precision keeps each returned value’s decimal places. Counts stay whole.');
  await expect(positive).toHaveText('AED 4,307,094.84');
  await expect(negative).toHaveText('AED (155,245.800000)');
  await expect(zero).toHaveText('AED 0');
  await expect(outputFor(card, 'Count · invoice lines')).toHaveText('100,100');

  await decimals.selectOption('currency');
  await expect(card.locator('.settings-numbers-preview-head small'))
    .toHaveText('Currency precision: BHD and KWD 3 decimals, JPY 0, other currencies 2. Counts stay whole and percentages use the digits beside them.');
  await expect(positive).toHaveText('AED 4,307,094.84');
  await expect(negative).toHaveText('AED (155,245.80)');

  await decimals.selectOption('2');
  const display = card.getByRole('group', { name: 'Display', exact: true });
  await display.getByRole('button', { name: 'Compact', exact: true }).click();
  await expect(display.getByRole('button', { name: 'Compact', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(positive).toHaveText('AED 4.31M');
  await expect(positive).toHaveAttribute('aria-label', 'Positive amount · AED: AED 4.31M (exact AED 4,307,094.84)');
  await expect(exactNoteFor(card, 'Positive amount · AED')).toHaveText('Exact: AED 4,307,094.84');
  await expect(negative).toHaveText('AED (155.25K)');
  await expect(zero).toHaveText('AED 0.00');
  await expect(outputFor(card, 'Count · invoice lines')).toHaveText('100,100');

  await display.getByRole('button', { name: 'Automatic', exact: true }).click();
  await expect(positive).toHaveText('AED 4.31M');
  await expect(negative).toHaveText('AED (155,245.80)');
  await expect(ratio).toHaveText('17.15%');

  await display.getByRole('button', { name: 'Exact', exact: true }).click();
  await expectPreviewDefaults(card);

  const currencyLabel = card.getByRole('combobox', { name: 'Currency label', exact: true });
  await currencyLabel.selectOption('iso-after');
  await expect(positive).toHaveText('4,307,094.84 AED');
  await expect(negative).toHaveText('(155,245.80) AED');
  await expect(zero).toHaveText('0.00 AED');
  await expect(exactNoteFor(card, 'Tiny residual · AED')).toHaveText('Exact: 0.004 AED');
  // AED has no unambiguous symbol, so Symbol never guesses one and keeps ISO.
  await currencyLabel.selectOption('symbol');
  await expect(positive).toHaveText('AED 4,307,094.84');
  await expect(negative).toHaveText('AED (155,245.80)');
  await currencyLabel.selectOption('iso-before');

  const percent = card.getByRole('combobox', { name: 'Percentage decimals', exact: true });
  await percent.selectOption('0');
  await expect(ratio).toHaveText('17%');
  await expect(ratio).toHaveAttribute('aria-label', 'Ratio · share of total: 17% (exact 17.15%)');
  await expect(exactNoteFor(card, 'Ratio · share of total')).toHaveText('Exact: 17.15%');
  await percent.selectOption('1');
  await expect(ratio).toHaveText('17.2%');
  await expect(exactNoteFor(card, 'Ratio · share of total')).toHaveText('Exact: 17.15%');
  await percent.selectOption('3');
  await expect(ratio).toHaveText('17.150%');
  await expect(exactNoteFor(card, 'Ratio · share of total')).toHaveCount(0);
  await percent.selectOption('2');

  const negativeStyle = card.getByRole('group', { name: 'Negative amounts', exact: true });
  await negativeStyle.getByRole('button', { name: '-1,234.56', exact: true }).click();
  await expect(negativeStyle.getByRole('button', { name: '-1,234.56', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  await expect(negative).toHaveText('-AED 155,245.80');
  await expect(positive).toHaveText('AED 4,307,094.84');
});

// Unscoped shell assertion: companies/myAccess() returns roles only here, so
// the shell lacks the explicit user/workspace tokens and Save must honestly
// say it is in-tab only, store no preference or business data, and not refetch.
// Cross-screen application with explicit tokens lives in
// e2e/shell-prefs-company-first.spec.js.
test('Save reports in-tab only without myAccess scope tokens, writes no data and refetches nothing', async ({ page }) => {
  await mockSettingsRoutes(page);
  const requests = [];
  page.on('request', (request) => {
    if (request.url().includes('/odata/')) requests.push(request.url());
  });
  const panel = await openSettings(page);
  const card = numbersCard(panel);
  const grouping = card.getByRole('combobox', { name: 'Grouping', exact: true });
  const decimals = card.getByRole('combobox', { name: 'Decimal places', exact: true });
  const currencyLabel = card.getByRole('combobox', { name: 'Currency label', exact: true });
  const percent = card.getByRole('combobox', { name: 'Percentage decimals', exact: true });
  const status = statusFor(card);

  await grouping.selectOption('point');
  await decimals.selectOption('3');
  await currencyLabel.selectOption('iso-after');
  await percent.selectOption('1');
  await card.getByRole('group', { name: 'Negative amounts', exact: true })
    .getByRole('button', { name: '-1,234.56', exact: true }).click();

  await expect(outputFor(card, 'Positive amount · AED')).toHaveText('4.307.094,840 AED');
  await expect(outputFor(card, 'Negative amount · AED')).toHaveText('-155.245,800 AED');
  await expect(outputFor(card, 'Ratio · share of total')).toHaveText('17,2%');

  const requestCountBeforeSave = requests.length;
  await card.getByRole('button', { name: 'Save number format', exact: true }).click();
  await expect(status).toHaveText('Applied in this tab. Sign-in and workspace scope are needed before this device can store it.');
  expect(requests.length).toBe(requestCountBeforeSave);

  // Saved draft stays in the controls and preview in this tab.
  await expect(grouping).toHaveValue('point');
  await expect(decimals).toHaveValue('3');
  await expect(currencyLabel).toHaveValue('iso-after');
  await expect(percent).toHaveValue('1');
  await expect(outputFor(card, 'Positive amount · AED')).toHaveText('4.307.094,840 AED');

  // Only approved preference keys/values; no number-format key (unscoped) and
  // never transaction values, amounts or synthetic company names.
  const storage = await storageSnapshot(page);
  expect(Object.keys(storage).filter((key) => key.startsWith('jod-number-format'))).toEqual([]);
  const serialized = JSON.stringify(storage);
  for (const forbidden of ['4307094', '155245', '100100', '17.15', '0.004', '00010',
    'Synthetic One', 'S001', 'Synthetic Dirham']) {
    expect(serialized, `storage must not contain ${forbidden}`).not.toContain(forbidden);
  }

  // Reload shows the defaults because this mocked myAccess has no scope tokens.
  const reloaded = await openSettings(page);
  const reloadedCard = numbersCard(reloaded);
  await expect(reloadedCard.getByRole('combobox', { name: 'Grouping', exact: true })).toHaveValue('comma');
  await expect(reloadedCard.getByRole('combobox', { name: 'Decimal places', exact: true })).toHaveValue('2');
  expect(Object.keys(await storageSnapshot(page)).filter((key) => key.startsWith('jod-number-format')))
    .toEqual([]);
});

test('Cancel, Escape outside a select and Reset restore applied format; Escape in a select keeps the draft', async ({ page }) => {
  await mockSettingsRoutes(page);
  const panel = await openSettings(page);
  const card = numbersCard(panel);
  const grouping = card.getByRole('combobox', { name: 'Grouping', exact: true });
  const decimals = card.getByRole('combobox', { name: 'Decimal places', exact: true });
  const save = card.getByRole('button', { name: 'Save number format', exact: true });
  const cancel = card.getByRole('button', { name: 'Cancel', exact: true });
  const reset = card.getByRole('button', { name: 'Reset to defaults', exact: true });
  const status = statusFor(card);

  // Apply point + 0 decimals as the last saved format for this mounted tab.
  await grouping.selectOption('point');
  await decimals.selectOption('0');
  await save.click();
  await expect(status).toHaveText('Applied in this tab. Sign-in and workspace scope are needed before this device can store it.');
  await expect(outputFor(card, 'Positive amount · AED')).toHaveText('AED 4.307.095');

  // Cancel restores the applied format.
  await grouping.selectOption('indian');
  await decimals.selectOption('4');
  await expect(outputFor(card, 'Positive amount · AED')).toHaveText('AED 43,07,094.8400');
  await cancel.click();
  await expect(status).toHaveText('Changes discarded. The last saved format is restored.');
  await expect(grouping).toHaveValue('point');
  await expect(decimals).toHaveValue('0');
  await expect(outputFor(card, 'Positive amount · AED')).toHaveText('AED 4.307.095');

  // Escape inside a select must not cancel the draft (minor fixed in #398).
  await grouping.selectOption('indian');
  await expect(outputFor(card, 'Negative amount · AED')).toHaveText('AED (1,55,246)');
  await grouping.focus();
  await page.keyboard.press('Escape');
  await expect(grouping).toHaveValue('indian');
  await expect(outputFor(card, 'Positive amount · AED')).toHaveText('AED 43,07,095');
  await expect(status).toHaveText('Preview updated. Choose Save number format to apply it.');

  // Escape from a non-select control inside the card discards the draft.
  await displayButton(card, 'Exact').focus();
  await page.keyboard.press('Escape');
  await expect(grouping).toHaveValue('point');
  await expect(decimals).toHaveValue('0');
  await expect(status).toHaveText('Changes discarded. The last saved format is restored.');

  // Reset shows defaults pending Save; Cancel keeps the last applied format.
  await grouping.selectOption('indian');
  await decimals.selectOption('4');
  await reset.click();
  await expect(status).toHaveText('Defaults are shown in the preview. Choose Save number format to apply them.');
  await expect(grouping).toHaveValue('comma');
  await expect(decimals).toHaveValue('2');
  await expectPreviewDefaults(card);
  await cancel.click();
  await expect(grouping).toHaveValue('point');
  await expect(decimals).toHaveValue('0');
  await expect(outputFor(card, 'Positive amount · AED')).toHaveText('AED 4.307.095');

  // Reset then Enter on the focused Save button applies defaults.
  await grouping.selectOption('indian');
  await reset.click();
  await save.focus();
  await page.keyboard.press('Enter');
  await expect(status).toHaveText('Applied in this tab. Sign-in and workspace scope are needed before this device can store it.');
  await expect(save).toBeFocused();
  await expect(grouping).toHaveValue('comma');
  await expect(decimals).toHaveValue('2');
  await expectPreviewDefaults(card);
});

function displayButton(card, name) {
  return card.getByRole('group', { name: 'Display', exact: true })
    .getByRole('button', { name, exact: true });
}

test('Saving Numbers & Currency leaves theme, menu, header, chart, spacing and amount preferences untouched', async ({ page }) => {
  await mockSettingsRoutes(page);
  const panel = await openSettings(page);
  const appearance = panel.getByRole('region', { name: 'Appearance', exact: true });
  const card = numbersCard(panel);

  await appearance.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await appearance.getByRole('combobox', { name: 'Header size', exact: true }).selectOption('compact');
  await appearance.getByRole('combobox', { name: 'Menu position', exact: true }).selectOption('top');
  await appearance.getByRole('group', { name: 'Amounts', exact: true })
    .getByRole('button', { name: 'Exact', exact: true }).click();
  await appearance.getByRole('group', { name: 'Charts', exact: true })
    .getByRole('button', { name: 'Bars', exact: true }).click();
  await appearance.getByRole('group', { name: 'Spacing', exact: true })
    .getByRole('button', { name: 'Compact', exact: true }).click();

  const trackedKeys = ['jod-theme', 'jod-menu', 'jod-header', 'jod-amount-mode', 'jod-chart-mode', 'jod-density'];
  await expect.poll(async () => {
    const snapshot = await storageSnapshot(page);
    return Object.fromEntries(trackedKeys.map((key) => [key, snapshot[key]]));
  }).toEqual({
    'jod-theme': 'dark',
    'jod-menu': 'top',
    'jod-header': 'compact',
    'jod-amount-mode': 'exact',
    'jod-chart-mode': 'bars',
    'jod-density': 'compact',
  });
  const before = await storageSnapshot(page);
  const attributesBefore = await page.locator('html').evaluate((element) => ({
    theme: element.getAttribute('data-theme'),
    amount: element.getAttribute('data-amount-mode'),
    chart: element.getAttribute('data-chart-mode'),
    dense: element.hasAttribute('data-dense'),
  }));

  await card.getByRole('combobox', { name: 'Grouping', exact: true }).selectOption('point');
  await card.getByRole('combobox', { name: 'Decimal places', exact: true }).selectOption('3');
  await card.getByRole('group', { name: 'Negative amounts', exact: true })
    .getByRole('button', { name: '-1,234.56', exact: true }).click();
  await card.getByRole('button', { name: 'Save number format', exact: true }).click();
  await expect(statusFor(card)).toHaveText('Applied in this tab. Sign-in and workspace scope are needed before this device can store it.');

  const after = await storageSnapshot(page);
  expect(after).toEqual(before);
  expect(await page.locator('html').evaluate((element) => ({
    theme: element.getAttribute('data-theme'),
    amount: element.getAttribute('data-amount-mode'),
    chart: element.getAttribute('data-chart-mode'),
    dense: element.hasAttribute('data-dense'),
  }))).toEqual(attributesBefore);

  await expect(appearance.getByRole('combobox', { name: 'Theme', exact: true })).toHaveValue('dark');
  await expect(appearance.getByRole('combobox', { name: 'Header size', exact: true })).toHaveValue('compact');
  await expect(appearance.getByRole('combobox', { name: 'Menu position', exact: true })).toHaveValue('top');
  await expect(appearance.getByRole('group', { name: 'Amounts', exact: true })
    .getByRole('button', { name: 'Exact', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(appearance.getByRole('group', { name: 'Charts', exact: true })
    .getByRole('button', { name: 'Bars', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(appearance.getByRole('group', { name: 'Spacing', exact: true })
    .getByRole('button', { name: 'Compact', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('Unscoped mount ignores an unreachable corrupt scoped key, shows defaults and leaves the payload untouched', async ({ page }) => {
  // myAccess returns roles only here, so the mounted card has no user/workspace
  // scope and never reads the scoped key: a corrupt payload cannot leak, crash
  // or be overwritten here, and defaults stay visible. The real scoped corrupt
  // fallback is asserted in test/settings-numbers-ui.test.js and
  // e2e/shell-prefs-company-first.spec.js.
  await mockSettingsRoutes(page);
  const key = 'jod-number-format:v1:jod-dev.example.test:alice%40example.test';
  await page.addInitScript((storageKey) => {
    globalThis.localStorage.setItem(storageKey, '{not json');
  }, key);
  const panel = await openSettings(page);
  const card = numbersCard(panel);

  await expect(panel.getByRole('heading', { name: 'Settings', exact: true, level: 1 })).toBeVisible();
  await expect(card.getByRole('combobox', { name: 'Grouping', exact: true })).toHaveValue('comma');
  await expect(card.getByRole('combobox', { name: 'Decimal places', exact: true })).toHaveValue('2');
  await expectPreviewDefaults(card);
  // Neither opening nor saving in the unscoped mount rewrites the key.
  await card.getByRole('combobox', { name: 'Grouping', exact: true }).selectOption('indian');
  await expect(outputFor(card, 'Positive amount · AED')).toHaveText('AED 43,07,094.84');
  await card.getByRole('button', { name: 'Save number format', exact: true }).click();
  await expect(statusFor(card))
    .toHaveText('Applied in this tab. Sign-in and workspace scope are needed before this device can store it.');
  expect(await page.evaluate(
    (storageKey) => globalThis.localStorage.getItem(storageKey), key,
  )).toBe('{not json');
});

test('Blocked browser storage still renders Numbers & Currency defaults and an in-tab preview', async ({ page }) => {
  await mockSettingsRoutes(page);
  await page.addInitScript(() => {
    const blocked = () => { throw new globalThis.DOMException('Storage blocked for test', 'SecurityError'); };
    globalThis.Storage.prototype.getItem = blocked;
    globalThis.Storage.prototype.setItem = blocked;
    globalThis.Storage.prototype.removeItem = blocked;
  });
  const panel = await openSettings(page);
  const card = numbersCard(panel);

  await expect(card).toBeVisible();
  await expect(card.getByRole('combobox', { name: 'Grouping', exact: true })).toHaveValue('comma');
  await expectPreviewDefaults(card);
  await card.getByRole('combobox', { name: 'Grouping', exact: true }).selectOption('point');
  await expect(outputFor(card, 'Positive amount · AED')).toHaveText('AED 4.307.094,84');
  await card.getByRole('button', { name: 'Save number format', exact: true }).click();
  await expect(statusFor(card))
    .toHaveText('Applied in this tab. Sign-in and workspace scope are needed before this device can store it.');
  await expect(outputFor(card, 'Positive amount · AED')).toHaveText('AED 4.307.094,84');
});

test('Numbers & Currency has no page overflow at 1440 and 320 and controls stay reachable', async ({ page }) => {
  await mockSettingsRoutes(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const panel = await openSettings(page);
  const card = numbersCard(panel);
  await expect(card).toBeVisible();

  const measureOverflow = () => page.evaluate(() => ({
    innerWidth: globalThis.innerWidth,
    documentWidth: globalThis.document.documentElement.scrollWidth,
    bodyWidth: globalThis.document.body.scrollWidth,
  }));
  const wide = await measureOverflow();
  expect(wide.documentWidth).toBeLessThanOrEqual(wide.innerWidth + 1);
  expect(wide.bodyWidth).toBeLessThanOrEqual(wide.innerWidth + 1);

  await page.setViewportSize({ width: 320, height: 800 });
  await expect(card).toBeVisible();
  await card.getByRole('combobox', { name: 'Grouping', exact: true }).selectOption('indian');
  await card.getByRole('combobox', { name: 'Decimal places', exact: true }).selectOption('6');
  await expect(outputFor(card, 'Positive amount · AED')).toHaveText('AED 43,07,094.840000');
  await expect(card.getByRole('button', { name: 'Save number format', exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Reset to defaults', exact: true })).toBeVisible();
  await expect(card.getByRole('region', { name: 'Preview', exact: true })).toBeVisible();

  const narrow = await measureOverflow();
  expect(narrow.innerWidth).toBe(320);
  expect(narrow.documentWidth).toBeLessThanOrEqual(narrow.innerWidth + 1);
  expect(narrow.bodyWidth).toBeLessThanOrEqual(narrow.innerWidth + 1);
  const box = await card.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
});
