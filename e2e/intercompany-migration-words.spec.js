// The Intercompany screen's words for migration entries and the migration document types list. The answers are made
// up and shaped as srv/intercompany-service.cds gives them.
import { expect, test } from '@playwright/test';

const BASE = {
  state: 'READY', version: 1, published_at: '2026-01-05T08:00:00Z', account_list_changed: false, account_groups_set: true,
  companies: ['S001', 'S002'], pairs: [], points: [], totals: [],
};
const PAIR_ROW = {
  seller: 'S001', buyer: 'S002', currency: 'EUR', state: 'CONFIRMED', access: 'BOTH', compared: true,
  bought: '0.00', sold: '0.00', difference: '0.00', outcome: 'SMALL', outcome_reason: null, paid: null, migration_count: 1,
};

async function open(page, answer, pairAnswer) {
  await page.route(/\/odata\/v4\/intercompany\/$/, (route) => route.fulfill({ headers: { 'x-csrf-token': 'MADE-UP' }, json: {} }));
  const overview = { ...BASE, ...answer };
  await page.route(/\/odata\/v4\/intercompany\/overview$/, (route) => route.fulfill({ json: overview }));
  if (pairAnswer) await page.route(/\/odata\/v4\/intercompany\/pair$/, (route) => route.fulfill({ json: pairAnswer }));
  await page.goto('/#/report/intercompany');
  await page.locator('.scope-summary').click();
  for (const company of ['S001', 'S002']) await page.getByRole('checkbox', { name: company, exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
}

const EXPLANATION = 'Migration entries are open items carried over from another system, not trade of the year. '
  + 'They stay in Invoiced; here they are shown apart and never compared.';

test('a changed migration list says so and acts at the next load, and migration entries say what they are', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await open(page, {
    migration_list_version: 'made-up-version', migration_list_changed: true,
    totals: [{ currency: 'EUR', state: 'CONFIRMED', figure: 'BOUGHT', nature: 'MIGRATION', reason: '', amount: '45.00', lines: 2 }],
  });
  await expect(page.getByText('The list of migration document types has changed since this report was built. '
    + 'The change shows after the next load.')).toBeVisible();
  await expect(page.getByRole('note').filter({ hasText: EXPLANATION })).toBeVisible();
  const booked = page.getByRole('region', { name: 'Booked invoices EUR Confirmed' });
  await expect(booked.getByRole('row').filter({ hasText: /^Migration entries/ })).toContainText(/45\.00/);
  expect(errors).toEqual([]);
});

test('an unchanged migration list says so and shows no changed-list warning', async ({ page }) => {
  await open(page, { migration_list_version: 'made-up-version', migration_list_changed: false });
  await expect(page.getByText('The list of migration document types has not changed since this report was built.')).toBeVisible();
  await expect(page.getByText(/The list of migration document types has changed since this report was built/)).toHaveCount(0);
});

test('an empty migration list says nothing is a migration entry', async ({ page }) => {
  await open(page, { migration_list_version: '', migration_list_changed: false });
  await expect(page.getByText('This report was built with an empty list of migration document types, '
    + 'so nothing is a migration entry.')).toBeVisible();
});

test('when the list state is not available the screen says so rather than guessing', async ({ page }) => {
  await open(page, {});
  await expect(page.getByText('The list of migration document types this report was built with is not available, '
    + 'so whether it has changed cannot be checked.')).toBeVisible();
  await expect(page.getByText(/The list of migration document types has changed since this report was built/)).toHaveCount(0);
  await expect(page.getByText(/has not changed since this report was built/)).toHaveCount(0);
});

test('a report built before the list version was recorded says the list it used is not available', async ({ page }) => {
  await open(page, { migration_list_changed: false, migration_list_version: null });
  await expect(page.getByText('This report was built before the migration document types list version was recorded, '
    + 'so the list it used is not available.')).toBeVisible();
});

test('a pair with migration entries explains them on the pair view too', async ({ page }) => {
  await open(page, { migration_list_version: 'made-up-version', migration_list_changed: false, pairs: [PAIR_ROW] }, {
    state: 'READY', version: 1, published_at: BASE.published_at, pairs: [PAIR_ROW], blocks: [], matches: [], held_back: [],
  });
  await page.getByRole('button', { name: 'S001 to S002' }).click();
  await expect(page.getByRole('heading', { name: 'S001 sells to S002' })).toBeVisible();
  await expect(page.getByText(EXPLANATION)).toBeVisible();
});
