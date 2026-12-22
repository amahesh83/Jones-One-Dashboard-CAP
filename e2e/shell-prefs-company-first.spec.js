import { expect, test } from '@playwright/test';
import {
  NUMBER_PREFERENCES_DEFAULTS, NUMBER_PREFERENCES_VERSION, numberPreferencesStorageKey,
} from '../app/dashboard/preferences.js';
import { chooseScope, installAcceptanceRoutes } from './v3-fixtures.js';

// Shell Numbers & Currency integration acceptance. Synthetic fixtures and
// mocked myAccess responses in the real delivered shape (roles, 32-hex
// userKey, workspaceKey 'jones-one') only: no SAP, no real users, no business
// data. Proves the shell reads/applies scoped preferences, Settings Save/
// Cancel/Reset update Home/Compare/Area without refetch, storage events
// update mounted screens, saved formats survive reload, and unscoped/partial
// tokens never write a jod-number-format key or leak across users.
test.describe.configure({ timeout: 180_000 });

const ALICE_HEX = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const BOB_HEX = '0f1e2d3c4b5a69788796a5b4c3d2e1f0';
const WORKSPACE = 'jones-one';
const ALICE = Object.freeze({ user: ALICE_HEX, workspace: WORKSPACE });
const BOB = Object.freeze({ user: BOB_HEX, workspace: WORKSPACE });
const ALICE_KEY = numberPreferencesStorageKey(ALICE);
const BOB_KEY = numberPreferencesStorageKey(BOB);

const STORED_DEFAULTS = Object.freeze({
  version: NUMBER_PREFERENCES_VERSION, ...NUMBER_PREFERENCES_DEFAULTS,
});
const POINT_3_AFTER_MINUS = Object.freeze({
  version: NUMBER_PREFERENCES_VERSION,
  grouping: 'point', decimalPlaces: 3, display: 'exact',
  currencyDisplay: 'iso-after', negativeStyle: 'minus', percentDigits: 1,
});
const INDIAN_0_AFTER_MINUS = Object.freeze({
  version: NUMBER_PREFERENCES_VERSION,
  grouping: 'indian', decimalPlaces: 0, display: 'exact',
  currencyDisplay: 'iso-after', negativeStyle: 'minus', percentDigits: 3,
});

function trackOData(page) {
  const requests = [];
  page.on('request', (request) => {
    if (request.url().includes('/odata/')) requests.push(request.url());
  });
  return requests;
}

async function installRoutes(page, { access, seed = {} } = {}) {
  if (Object.keys(seed).length > 0) {
    await page.addInitScript((entries) => {
      for (const [key, value] of entries) {
        if (globalThis.localStorage.getItem(key) === null) globalThis.localStorage.setItem(key, value);
      }
    }, Object.entries(seed));
  }
  return installAcceptanceRoutes(page, { access });
}

function accessResponder(tokens) {
  return async (route) => {
    const current = typeof tokens === 'function' ? tokens() : tokens;
    await route.fulfill({ json: { roles: ['DASH_Viewer'], ...(current ?? {}) } });
  };
}

async function waitSettled(page) {
  await expect.poll(async () => page.evaluate(
    () => globalThis.document.querySelectorAll('[aria-busy="true"]').length,
  ), { message: 'page sources settled' }).toBe(0);
}

async function openHomeWithScope(page) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Business overview', level: 1 })).toBeVisible();
  await chooseScope(page, { companies: ['IE01'] });
  await expect(page.getByRole('region', { name: 'Company overview' })).toBeVisible();
  await waitSettled(page);
}

function trendPanel(page) {
  return page.getByRole('region', { name: 'Invoice trend', exact: true });
}

async function openSettings(page) {
  await page.evaluate(() => { globalThis.location.hash = '#/settings/appearance'; });
  await expect(page).toHaveURL(/#\/settings\/appearance$/);
  const panel = page.getByRole('region', { name: 'Settings', exact: true });
  await expect(panel.getByRole('heading', { name: 'Numbers & Currency', exact: true })).toBeVisible();
  return panel;
}

function numbersCard(panel) {
  return panel.getByRole('region', { name: 'Numbers & Currency', exact: true });
}

function statusFor(card) {
  return card.locator('.settings-numbers-foot p[role="status"]');
}

function negativeGroup(card) {
  return card.getByRole('group', { name: 'Negative amounts', exact: true });
}

function displayButton(card, name) {
  return card.getByRole('group', { name: 'Display', exact: true })
    .getByRole('button', { name, exact: true });
}

async function numberFormatStorage(page) {
  return page.evaluate(() => Object.fromEntries(
    Object.keys(globalThis.localStorage)
      .filter((key) => key.startsWith('jod-number-format'))
      .sort()
      .map((key) => [key, globalThis.localStorage.getItem(key)]),
  ));
}

async function expectNoRequestsDuring(page, requests, action) {
  const before = requests.length;
  await action();
  // Give any accidental prefetch/refetch effect a turn to start.
  await page.waitForTimeout(300);
  expect(requests.length, 'no additional /odata/ requests').toBe(before);
}

test('partial or absent myAccess tokens stay unscoped, write no number-format key and still apply in-tab', async ({ page }) => {
  // userKey without workspaceKey must not scope storage (both tokens required).
  const requests = trackOData(page);
  const state = await installRoutes(page, {
    access: accessResponder({ userKey: ALICE.user }),
  });
  await openHomeWithScope(page);
  await expect(trendPanel(page)).toContainText('EUR 160.00');
  expect(await numberFormatStorage(page)).toEqual({});

  const panel = await openSettings(page);
  const card = numbersCard(panel);
  const status = statusFor(card);
  await card.getByRole('combobox', { name: 'Grouping', exact: true }).selectOption('point');
  await expectNoRequestsDuring(page, requests, async () => {
    await card.getByRole('button', { name: 'Save number format', exact: true }).click();
    await expect(status).toHaveText('Applied in this tab. Sign-in and workspace scope are needed before this device can store it.');
  });
  expect(await numberFormatStorage(page)).toEqual({});
  expect(state.requests.length).toBeGreaterThan(0);

  // The in-tab applied draft still reaches mounted display screens.
  await page.evaluate(() => { globalThis.location.hash = '#/home'; });
  await expect(page.getByRole('heading', { name: 'Business overview', level: 1 })).toBeVisible();
  await waitSettled(page);
  await expect(trendPanel(page)).toContainText('EUR 160,00');
  expect(await numberFormatStorage(page)).toEqual({});
});

test('scoped Save persists and applies to Home, Compare and Area without refetch; Cancel, Escape and Reset restore', async ({ page }) => {
  const requests = trackOData(page);
  const state = await installRoutes(page, {
    seed: { [ALICE_KEY]: JSON.stringify(STORED_DEFAULTS) },
    access: accessResponder({ userKey: ALICE.user, workspaceKey: ALICE.workspace }),
  });
  await openHomeWithScope(page);
  await expect(trendPanel(page)).toContainText('EUR 160.00');
  await expect.poll(async () => Object.keys(await numberFormatStorage(page))).toEqual([ALICE_KEY]);

  const panel = await openSettings(page);
  const card = numbersCard(panel);
  const status = statusFor(card);
  const grouping = card.getByRole('combobox', { name: 'Grouping', exact: true });
  const decimals = card.getByRole('combobox', { name: 'Decimal places', exact: true });
  const currencyLabel = card.getByRole('combobox', { name: 'Currency label', exact: true });
  const percent = card.getByRole('combobox', { name: 'Percentage decimals', exact: true });
  await expect(grouping).toHaveValue('comma');
  await expect(decimals).toHaveValue('2');

  await grouping.selectOption('point');
  await decimals.selectOption('3');
  await currencyLabel.selectOption('iso-after');
  await percent.selectOption('1');
  await negativeGroup(card).getByRole('button', { name: '-1,234.56', exact: true }).click();
  await expectNoRequestsDuring(page, requests, async () => {
    await card.getByRole('button', { name: 'Save number format', exact: true }).click();
    await expect(status).toHaveText('Saved. Amounts, counts, percentages and tooltips across the app use this format.');
  });

  // Only the approved versioned payload is stored, under Alice's explicit scope.
  expect(await numberFormatStorage(page)).toEqual({
    [ALICE_KEY]: JSON.stringify(POINT_3_AFTER_MINUS),
  });
  const storedText = JSON.stringify(await numberFormatStorage(page));
  for (const forbidden of ['Synthetic', 'IE01', '160.00', '50.00', '4307094']) {
    expect(storedText).not.toContain(forbidden);
  }

  // Cancel restores the applied format and leaves storage untouched.
  await grouping.selectOption('indian');
  await decimals.selectOption('4');
  await card.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(status).toHaveText('Changes discarded. The last saved format is restored.');
  await expect(grouping).toHaveValue('point');
  await expect(decimals).toHaveValue('3');
  expect(await numberFormatStorage(page)).toEqual({
    [ALICE_KEY]: JSON.stringify(POINT_3_AFTER_MINUS),
  });

  // Escape outside a native select restores the applied draft.
  await decimals.selectOption('0');
  await expect(status).toHaveText('Preview updated. Choose Save number format to apply it.');
  await displayButton(card, 'Exact').focus();
  await page.keyboard.press('Escape');
  await expect(decimals).toHaveValue('3');
  await expect(status).toHaveText('Changes discarded. The last saved format is restored.');

  // Save applied across the mounted app: Home, Compare and Area show the new format.
  await page.evaluate(() => { globalThis.location.hash = '#/home'; });
  await expect(page.getByRole('heading', { name: 'Business overview', level: 1 })).toBeVisible();
  await waitSettled(page);
  await expect(trendPanel(page)).toContainText('160,000 EUR');
  await expect(trendPanel(page)).not.toContainText('EUR 160.00');

  await page.evaluate(() => { globalThis.location.hash = '#/compare'; });
  await expect(page.getByRole('heading', { name: 'Compare companies', exact: true, level: 1 })).toBeVisible();
  await waitSettled(page);
  await expect(page.locator('.compare-page')).toContainText('EUR 100,000');
  await expect(page.locator('.compare-page')).toContainText('EUR 60,000');
  await expect(page.locator('.compare-page')).not.toContainText('EUR 100.00');

  await page.evaluate(() => { globalThis.location.hash = '#/area/procurement'; });
  await expect(page.locator('.area-page')).toBeVisible();
  await expect(page.locator('.area-state').filter({ hasText: /^Loading / })).toHaveCount(0);
  await expect(page.locator('.area-page')).toContainText('50,000 EUR');

  // Reset shows defaults pending Save; Save applies and persists defaults.
  const panelAgain = await openSettings(page);
  const cardAgain = numbersCard(panelAgain);
  const statusAgain = statusFor(cardAgain);
  const groupingAgain = cardAgain.getByRole('combobox', { name: 'Grouping', exact: true });
  await expect(groupingAgain).toHaveValue('point');
  await cardAgain.getByRole('button', { name: 'Reset to defaults', exact: true }).click();
  await expect(statusAgain).toHaveText('Defaults are shown in the preview. Choose Save number format to apply them.');
  await expect(groupingAgain).toHaveValue('comma');
  await expect(cardAgain.getByRole('combobox', { name: 'Decimal places', exact: true })).toHaveValue('2');
  await expectNoRequestsDuring(page, requests, async () => {
    await cardAgain.getByRole('button', { name: 'Save number format', exact: true }).click();
    await expect(statusAgain).toHaveText('Saved. Amounts, counts, percentages and tooltips across the app use this format.');
  });
  expect(await numberFormatStorage(page)).toEqual({
    [ALICE_KEY]: JSON.stringify(STORED_DEFAULTS),
  });
  await page.evaluate(() => { globalThis.location.hash = '#/home'; });
  await expect(page.getByRole('heading', { name: 'Business overview', level: 1 })).toBeVisible();
  await waitSettled(page);
  await expect(trendPanel(page)).toContainText('EUR 160.00');
  expect(state.requests.length).toBeGreaterThan(0);
});

test('scoped storage events update the mounted Home display without refetch and ignore other keys', async ({ page }) => {
  const requests = trackOData(page);
  await installRoutes(page, {
    seed: { [ALICE_KEY]: JSON.stringify(STORED_DEFAULTS) },
    access: accessResponder({ userKey: ALICE.user, workspaceKey: ALICE.workspace }),
  });
  await openHomeWithScope(page);
  await expect(trendPanel(page)).toContainText('EUR 160.00');

  const dispatchStorage = (key, newValue, oldValue) => page.evaluate(({ storageKey, value, previous }) => {
    globalThis.dispatchEvent(new globalThis.StorageEvent('storage', {
      key: storageKey, newValue: value, oldValue: previous, storageArea: globalThis.localStorage,
    }));
  }, { storageKey: key, value: newValue, previous: oldValue });

  // Matching scoped key applies the new format live, with no data refetch.
  await expectNoRequestsDuring(page, requests, async () => {
    await dispatchStorage(
      ALICE_KEY,
      JSON.stringify(INDIAN_0_AFTER_MINUS),
      JSON.stringify(STORED_DEFAULTS),
    );
    await expect(trendPanel(page)).toContainText('160 EUR');
  });
  expect(await numberFormatStorage(page)).toEqual({
    [ALICE_KEY]: JSON.stringify(STORED_DEFAULTS),
  });

  // Another user's key and unrelated keys never affect this display.
  await expectNoRequestsDuring(page, requests, async () => {
    await dispatchStorage(BOB_KEY, JSON.stringify(POINT_3_AFTER_MINUS), null);
    await dispatchStorage('jod-theme', 'dark', 'light');
    await expect(trendPanel(page)).toContainText('160 EUR');
    await expect(trendPanel(page)).not.toContainText('160,000 EUR');
  });

  // A corrupt payload for the current key falls back to defaults safely.
  await expectNoRequestsDuring(page, requests, async () => {
    await dispatchStorage(ALICE_KEY, '{not json', JSON.stringify(INDIAN_0_AFTER_MINUS));
    await expect(trendPanel(page)).toContainText('EUR 160.00');
  });
});

test('changing myAccess tokens resets preferences for the new user, partial tokens go unscoped and saves stay isolated', async ({ page }) => {
  let tokens = { userKey: ALICE.user, workspaceKey: ALICE.workspace };
  const state = await installRoutes(page, {
    seed: {
      [ALICE_KEY]: JSON.stringify(POINT_3_AFTER_MINUS),
      [BOB_KEY]: JSON.stringify(INDIAN_0_AFTER_MINUS),
    },
    access: accessResponder(() => tokens),
  });
  const announceAccessChange = () => page.evaluate(
    () => globalThis.dispatchEvent(new globalThis.Event('jod:access-changed')),
  );
  await openHomeWithScope(page);
  await expect(trendPanel(page)).toContainText('160,000 EUR');

  // New signed-in user on the same device/tab: reset from Bob's storage only.
  tokens = { userKey: BOB.user, workspaceKey: BOB.workspace };
  await announceAccessChange();
  await expect(trendPanel(page)).toContainText('160 EUR');
  await expect(trendPanel(page)).not.toContainText('160,000 EUR');
  expect(await numberFormatStorage(page)).toEqual({
    [ALICE_KEY]: JSON.stringify(POINT_3_AFTER_MINUS),
    [BOB_KEY]: JSON.stringify(INDIAN_0_AFTER_MINUS),
  });

  // Tokens missing workspaceKey go unscoped: defaults, never Alice's or Bob's.
  tokens = { userKey: BOB.user };
  await announceAccessChange();
  await expect(trendPanel(page)).toContainText('EUR 160.00');
  await expect(trendPanel(page)).not.toContainText('160,000 EUR');
  expect(await numberFormatStorage(page)).toEqual({
    [ALICE_KEY]: JSON.stringify(POINT_3_AFTER_MINUS),
    [BOB_KEY]: JSON.stringify(INDIAN_0_AFTER_MINUS),
  });

  // Bob returns; Settings shows Bob's applied values and Save updates only Bob.
  tokens = { userKey: BOB.user, workspaceKey: BOB.workspace };
  await announceAccessChange();
  await expect(trendPanel(page)).toContainText('160 EUR');
  const panel = await openSettings(page);
  const card = numbersCard(panel);
  const grouping = card.getByRole('combobox', { name: 'Grouping', exact: true });
  await expect(grouping).toHaveValue('indian');
  await expect(card.getByRole('combobox', { name: 'Decimal places', exact: true })).toHaveValue('0');
  await expect(card.getByRole('combobox', { name: 'Currency label', exact: true })).toHaveValue('iso-after');
  await expect(negativeGroup(card).getByRole('button', { name: '-1,234.56', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  await expect(card.getByRole('combobox', { name: 'Percentage decimals', exact: true })).toHaveValue('3');

  await grouping.selectOption('comma');
  await card.getByRole('combobox', { name: 'Decimal places', exact: true }).selectOption('2');
  await card.getByRole('combobox', { name: 'Currency label', exact: true }).selectOption('iso-before');
  await card.getByRole('combobox', { name: 'Percentage decimals', exact: true }).selectOption('2');
  await negativeGroup(card).getByRole('button', { name: '(1,234.56)', exact: true }).click();
  await card.getByRole('button', { name: 'Save number format', exact: true }).click();
  await expect(statusFor(card)).toHaveText('Saved. Amounts, counts, percentages and tooltips across the app use this format.');
  expect(await numberFormatStorage(page)).toEqual({
    [ALICE_KEY]: JSON.stringify(POINT_3_AFTER_MINUS),
    [BOB_KEY]: JSON.stringify(STORED_DEFAULTS),
  });
  expect(state.requests.length).toBeGreaterThan(0);

  await page.evaluate(() => { globalThis.location.hash = '#/home'; });
  await expect(page.getByRole('heading', { name: 'Business overview', level: 1 })).toBeVisible();
  await waitSettled(page);
  await expect(trendPanel(page)).toContainText('EUR 160.00');
});

test('saved format survives reload for the same real userKey/workspaceKey and applies to Home and Settings', async ({ page }) => {
  const requests = trackOData(page);
  await installRoutes(page, {
    access: accessResponder({ userKey: ALICE.user, workspaceKey: ALICE.workspace }),
  });
  expect(ALICE_KEY).toBe(`jod-number-format:v1:jones-one:${ALICE.user}`);
  expect(ALICE_KEY).not.toMatch(/@|example|localhost/);

  await openHomeWithScope(page);
  await expect(trendPanel(page)).toContainText('EUR 160.00');
  expect(await numberFormatStorage(page)).toEqual({});

  const panel = await openSettings(page);
  const card = numbersCard(panel);
  const status = statusFor(card);
  await card.getByRole('combobox', { name: 'Grouping', exact: true }).selectOption('point');
  await card.getByRole('combobox', { name: 'Decimal places', exact: true }).selectOption('3');
  await displayButton(card, 'Exact').click();
  await card.getByRole('combobox', { name: 'Currency label', exact: true }).selectOption('iso-after');
  await card.getByRole('combobox', { name: 'Percentage decimals', exact: true }).selectOption('1');
  await negativeGroup(card).getByRole('button', { name: '-1,234.56', exact: true }).click();
  await expectNoRequestsDuring(page, requests, async () => {
    await card.getByRole('button', { name: 'Save number format', exact: true }).click();
    await expect(status).toHaveText('Saved. Amounts, counts, percentages and tooltips across the app use this format.');
  });
  expect(await numberFormatStorage(page)).toEqual({
    [ALICE_KEY]: JSON.stringify(POINT_3_AFTER_MINUS),
  });

  // Reload on Settings: the same signed-in user still sees the saved values.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true, level: 1 })).toBeVisible();
  const reloadedCard = numbersCard(page.getByRole('region', { name: 'Settings', exact: true }));
  await expect(reloadedCard.getByRole('combobox', { name: 'Grouping', exact: true })).toHaveValue('point');
  await expect(reloadedCard.getByRole('combobox', { name: 'Decimal places', exact: true })).toHaveValue('3');
  await expect(displayButton(reloadedCard, 'Exact')).toHaveAttribute('aria-pressed', 'true');
  await expect(reloadedCard.getByRole('combobox', { name: 'Currency label', exact: true })).toHaveValue('iso-after');
  await expect(reloadedCard.getByRole('combobox', { name: 'Percentage decimals', exact: true })).toHaveValue('1');
  await expect(reloadedCard.getByRole('group', { name: 'Negative amounts', exact: true })
    .getByRole('button', { name: '-1,234.56', exact: true })).toHaveAttribute('aria-pressed', 'true');

  // Home applies the saved format, and keeps applying it after a reload on Home.
  await page.evaluate(() => { globalThis.location.hash = '#/home'; });
  await expect(page.getByRole('heading', { name: 'Business overview', level: 1 })).toBeVisible();
  await waitSettled(page);
  await expect(trendPanel(page)).toContainText('160,000 EUR');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Business overview', level: 1 })).toBeVisible();
  await waitSettled(page);
  await expect(trendPanel(page)).toContainText('160,000 EUR');
  const countAfterLoad = requests.length;
  await page.waitForTimeout(300);
  expect(requests.length, 'applying saved preferences needs no OData refetch').toBe(countAfterLoad);
  expect(await numberFormatStorage(page)).toEqual({
    [ALICE_KEY]: JSON.stringify(POINT_3_AFTER_MINUS),
  });
});

test('a different userKey on the same device reloads only their own saved format', async ({ page }) => {
  let tokens = { userKey: ALICE.user, workspaceKey: WORKSPACE };
  await installRoutes(page, { access: accessResponder(() => tokens) });
  await openHomeWithScope(page);
  await expect(trendPanel(page)).toContainText('EUR 160.00');

  // Alice saves point/3 through the real Settings controls.
  const panel = await openSettings(page);
  const aliceCard = numbersCard(panel);
  await aliceCard.getByRole('combobox', { name: 'Grouping', exact: true }).selectOption('point');
  await aliceCard.getByRole('combobox', { name: 'Decimal places', exact: true }).selectOption('3');
  await displayButton(aliceCard, 'Exact').click();
  await aliceCard.getByRole('combobox', { name: 'Currency label', exact: true }).selectOption('iso-after');
  await aliceCard.getByRole('combobox', { name: 'Percentage decimals', exact: true }).selectOption('1');
  await negativeGroup(aliceCard).getByRole('button', { name: '-1,234.56', exact: true }).click();
  await aliceCard.getByRole('button', { name: 'Save number format', exact: true }).click();
  await expect(statusFor(aliceCard)).toHaveText('Saved. Amounts, counts, percentages and tooltips across the app use this format.');
  expect(await numberFormatStorage(page)).toEqual({
    [ALICE_KEY]: JSON.stringify(POINT_3_AFTER_MINUS),
  });

  // A different person signs in on the same device/browser and reloads:
  // Bob has no saved format yet and never sees Alice's.
  tokens = { userKey: BOB.user, workspaceKey: WORKSPACE };
  await page.evaluate(() => { globalThis.location.hash = '#/home'; });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Business overview', level: 1 })).toBeVisible();
  await waitSettled(page);
  await expect(trendPanel(page)).toContainText('EUR 160.00');
  await expect(trendPanel(page)).not.toContainText('160,000 EUR');
  expect(await numberFormatStorage(page)).toEqual({
    [ALICE_KEY]: JSON.stringify(POINT_3_AFTER_MINUS),
  });

  const bobPanel = await openSettings(page);
  const bobCard = numbersCard(bobPanel);
  await expect(bobCard.getByRole('combobox', { name: 'Grouping', exact: true })).toHaveValue('comma');
  await expect(bobCard.getByRole('combobox', { name: 'Decimal places', exact: true })).toHaveValue('2');
  // Bob saves a different format; only Bob's key changes.
  await bobCard.getByRole('combobox', { name: 'Grouping', exact: true }).selectOption('indian');
  await bobCard.getByRole('combobox', { name: 'Decimal places', exact: true }).selectOption('0');
  await displayButton(bobCard, 'Exact').click();
  await bobCard.getByRole('combobox', { name: 'Currency label', exact: true }).selectOption('iso-after');
  await bobCard.getByRole('combobox', { name: 'Percentage decimals', exact: true }).selectOption('3');
  await negativeGroup(bobCard).getByRole('button', { name: '-1,234.56', exact: true }).click();
  await bobCard.getByRole('button', { name: 'Save number format', exact: true }).click();
  await expect(statusFor(bobCard)).toHaveText('Saved. Amounts, counts, percentages and tooltips across the app use this format.');
  expect(Object.keys(await numberFormatStorage(page)).sort()).toEqual([ALICE_KEY, BOB_KEY].sort());
  expect(await numberFormatStorage(page)).toEqual({
    [ALICE_KEY]: JSON.stringify(POINT_3_AFTER_MINUS),
    [BOB_KEY]: JSON.stringify(INDIAN_0_AFTER_MINUS),
  });
  for (const key of Object.keys(await numberFormatStorage(page))) {
    expect(key).not.toMatch(/@|example|localhost/);
  }

  // Bob's format remains after reload and applies to Home.
  await page.evaluate(() => { globalThis.location.hash = '#/home'; });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Business overview', level: 1 })).toBeVisible();
  await waitSettled(page);
  await expect(trendPanel(page)).toContainText('160 EUR');
  await expect(trendPanel(page)).not.toContainText('160,000 EUR');

  // Back to Alice: reload shows only Alice's original format, not Bob's.
  tokens = { userKey: ALICE.user, workspaceKey: WORKSPACE };
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Business overview', level: 1 })).toBeVisible();
  await waitSettled(page);
  await expect(trendPanel(page)).toContainText('160,000 EUR');
  await expect(trendPanel(page)).not.toContainText('160 EUR');
  expect(await numberFormatStorage(page)).toEqual({
    [ALICE_KEY]: JSON.stringify(POINT_3_AFTER_MINUS),
    [BOB_KEY]: JSON.stringify(INDIAN_0_AFTER_MINUS),
  });

  const aliceSettings = numbersCard(await openSettings(page));
  await expect(aliceSettings.getByRole('combobox', { name: 'Grouping', exact: true })).toHaveValue('point');
  await expect(aliceSettings.getByRole('combobox', { name: 'Decimal places', exact: true })).toHaveValue('3');
});

test('missing, null or blank userKey or workspaceKey saves in-tab only, writes no key and reloads to defaults', async ({ page }) => {
  const cases = [
    { label: 'userKey null (no person)', body: { roles: ['DASH_Viewer'], userKey: null, workspaceKey: WORKSPACE } },
    { label: 'userKey absent', body: { roles: ['DASH_Viewer'], workspaceKey: WORKSPACE } },
    { label: 'userKey blank', body: { roles: ['DASH_Viewer'], userKey: '   ', workspaceKey: WORKSPACE } },
    { label: 'workspaceKey null', body: { roles: ['DASH_Viewer'], userKey: ALICE.user, workspaceKey: null } },
    { label: 'workspaceKey absent', body: { roles: ['DASH_Viewer'], userKey: ALICE.user } },
    { label: 'workspaceKey blank', body: { roles: ['DASH_Viewer'], userKey: ALICE.user, workspaceKey: '' } },
  ];
  let current = cases[0].body;
  await installRoutes(page, {
    access: async (route) => route.fulfill({ json: current }),
  });
  await openHomeWithScope(page);

  for (const entry of cases) {
    current = entry.body;
    await page.evaluate(() => { globalThis.location.hash = '#/settings/appearance'; });
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Settings', exact: true, level: 1 })).toBeVisible();
    const card = numbersCard(page.getByRole('region', { name: 'Settings', exact: true }));
    const status = statusFor(card);
    const grouping = card.getByRole('combobox', { name: 'Grouping', exact: true });
    const decimals = card.getByRole('combobox', { name: 'Decimal places', exact: true });
    await expect(grouping).toHaveValue('comma');
    await expect(decimals).toHaveValue('2');

    await grouping.selectOption('point');
    await decimals.selectOption('3');
    await card.getByRole('button', { name: 'Save number format', exact: true }).click();
    await expect(status).toHaveText('Applied in this tab. Sign-in and workspace scope are needed before this device can store it.');
    expect(await numberFormatStorage(page), entry.label).toEqual({});
    // The format applies in the open tab even though nothing is stored.
    await expect(card.locator('.settings-number-sample').filter({ hasText: 'Positive amount · AED' }).locator('output'))
      .toHaveText('AED 4.307.094,840');
    await page.evaluate(() => { globalThis.location.hash = '#/home'; });
    await expect(page.getByRole('heading', { name: 'Business overview', level: 1 })).toBeVisible();
    await waitSettled(page);
    await expect(trendPanel(page)).toContainText('EUR 160,000');

    // Reload on Home restores the displayed defaults and still stores no key.
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Business overview', level: 1 })).toBeVisible();
    await waitSettled(page);
    await expect(trendPanel(page)).toContainText('EUR 160.00');
    expect(await numberFormatStorage(page), entry.label).toEqual({});
    await page.evaluate(() => { globalThis.location.hash = '#/settings/appearance'; });
    await expect(page.getByRole('heading', { name: 'Settings', exact: true, level: 1 })).toBeVisible();
    const reloaded = numbersCard(page.getByRole('region', { name: 'Settings', exact: true }));
    await expect(reloaded.getByRole('combobox', { name: 'Grouping', exact: true })).toHaveValue('comma');
    await expect(reloaded.getByRole('combobox', { name: 'Decimal places', exact: true })).toHaveValue('2');
  }
});
