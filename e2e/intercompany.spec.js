// The intercompany report: the overview, one pair, a book the person does not hold, a phone and the keyboard. The
// answers are made up; the service itself is tested in test/intercompany-service.test.js.
import { expect, test } from '@playwright/test';

const row = (extra) => ({
  seller: 'ZB01', buyer: 'ZA01', currency: 'EUR', state: 'CONFIRMED', access: 'BOTH', compared: true,
  bought: '2205.00', sold: '2150.00', difference: '55.00', outcome: 'NOT_SETTLED', outcome_reason: null, paid: '1500.00',
  migration_count: 0, ...extra,
});
const PAIRS = [
  row({}),
  row({ seller: 'ZA01', buyer: 'ZC01', access: 'SELLER', bought: null, difference: null, outcome: null, paid: null }),
];
const OVERVIEW = {
  state: 'READY', version: 1, published_at: '2026-01-05T08:00:00Z', account_list_changed: true, account_groups_set: false,
  companies: ['ZA01', 'ZB01'], pairs: PAIRS, points: [{ name: 'MIGRATION_ENTRY', lines: 2 }],
  totals: [{ currency: 'EUR', state: 'CONFIRMED', figure: 'BOUGHT', nature: 'ALL', reason: '', amount: '2205.00', lines: 3 }],
};
const PAIR = {
  state: 'READY', version: 1, published_at: OVERVIEW.published_at, pairs: [PAIRS[0]], matches: [{ name: 'REFERENCE', lines: 2 }],
  held_back: [{ currency: 'EUR', state: 'CONFIRMED', figure: 'SPECIAL_GL', amount: '10.00', lines: 1 }],
  blocks: [{ currency: 'EUR', state: 'CONFIRMED', figure: 'BOUGHT', nature: 'DIVIDEND', direction: 'PAYABLE', reason: '',
    amount: '50.00', lines: 1 }],
};

const LINE = {
  line_no: 7, company_code: 'ZA01', document_number: '5100000001', fiscal_year: '2025', item: '001', posting_date: '2025-03-04',
  month: '2025-03', document_type: 'RE', route: 'PURCHASE_ORDER', figure: 'BOUGHT', nature: 'GOODS_SERVICES',
  nature_from: 'ACCOUNTS', nature_proposed: true, currency: 'EUR', amount: '2205.00', order_number: '4500000001',
  match_label: null, clearing_document: null, accounts: [{ kind: 'LINE', account: '0000400000', amount: '2205.00' }],
};
const HEAD = { state: 'READY', version: 1, published_at: OVERVIEW.published_at };

const open = async (page, answers = true) => {
  // The approuter hands out the request token; the test server has none in front of it.
  await page.route(/\/odata\/v4\/intercompany\/$/, (route) => route.fulfill({ headers: { 'x-csrf-token': 'MADE-UP' }, json: {} }));
  const asked = [];
  if (answers) {
    const by = {
      overview: OVERVIEW, pair: PAIR, lines: { ...HEAD, total: '2205.00', total_lines: 1, rows: [LINE], next_marker: '' },
      document: { ...HEAD, partner_book: false, lines: [LINE], chain: [], partner_lines: [] },
    };
    await page.route(/\/odata\/v4\/intercompany\/(overview|pair|lines|document)$/, (route) => {
      const name = route.request().url().split('/').pop();
      asked.push({ name, body: route.request().postDataJSON() });
      return route.fulfill({ json: by[name] });
    });
  }
  await page.goto('/#/report/intercompany');
  await page.locator('.scope-summary').click();
  for (const company of ['S001', 'S002']) await page.getByRole('checkbox', { name: company, exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
  return asked;
};

test('before a version is published the page says so', async ({ page }) => {
  await open(page, false);
  await expect(page.getByText('The intercompany report has not been published for these companies.')).toBeVisible();
  await expect(page.getByText('Nothing is published for this selection, so there is no EUR view.')).toBeVisible();
});

test('the overview shows the pairs, hides what the person may not see, and opens a pair by keyboard', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('heading', { name: 'Pairs of companies' })).toBeVisible();
  await expect(page.getByText('The account list has changed since this report was built.')).toBeVisible();
  await expect(page.getByText('No account groups set')).toBeVisible();
  const pairs = page.getByRole('region', { name: 'Pairs compared' });
  await expect(pairs.getByRole('row').filter({ hasText: 'ZA01 to ZC01' })).toContainText('You do not have access to this company');
  await expect(page.getByRole('region', { name: 'Booked invoices EUR Confirmed' })).toContainText('Not known: none');

  await pairs.getByRole('button', { name: 'ZB01 to ZA01' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'ZB01 sells to ZA01' })).toBeFocused();
  await expect(page.getByRole('region', { name: 'Booked invoices of this pair' })).toContainText('Dividend, payable');
  await expect(page.getByText('Linked by the reference: 2')).toBeVisible();
  await page.getByRole('button', { name: 'Back to all pairs' }).click();
  await expect(page.getByRole('heading', { name: 'Pairs of companies' })).toBeVisible();
});

test('a figure opens its lines and a line its document, with nothing of them in the address', async ({ page }) => {
  const asked = await open(page);
  await page.getByRole('button', { name: 'ZB01 to ZA01' }).click();
  await page.getByRole('button', { name: 'Bought: show the lines' }).click();
  await expect(page.getByRole('heading', { name: 'ZB01 to ZA01 · Bought, Goods and services · EUR · Confirmed' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Lines', exact: true })).toContainText('Goods and services (proposed)');
  expect(asked.at(-1).body).toMatchObject({ figure: 'BOUGHT', nature: 'GOODS_SERVICES', top: 25, expected_version: 1 });

  await page.getByRole('button', { name: /Open document/ }).click();
  await expect(page.getByRole('region', { name: 'Document', exact: true })).toContainText('You do not have access to this company');
  expect(page.url()).not.toContain('5100000001');
  await page.getByRole('button', { name: 'Back to the lines' }).click();
  await page.getByRole('button', { name: 'Back to the pair' }).click();
  await expect(page.getByRole('heading', { name: 'ZB01 sells to ZA01' })).toBeVisible();
  const { name, body } = asked.find((one) => one.name === 'document');
  expect([name, body.line_no, body.figure, body.nature]).toEqual(['document', 7, 'BOUGHT', 'GOODS_SERVICES']);
});

test('after a new version, Refresh reads the overview again', async ({ page }) => {
  await open(page);
  await expect(page.getByText('Company and document currency').first()).toBeVisible();
  await page.route(/\/odata\/v4\/intercompany\/pair$/, (route) => route.fulfill({ status: 409, json: { error: { code: 'VersionChanged' } } }));
  await page.getByRole('button', { name: 'ZB01 to ZA01' }).click();
  await expect(page.getByText('The data has changed. Refresh.')).toBeVisible();
  const again = page.waitForRequest(/\/intercompany\/overview$/);
  await page.getByRole('button', { name: 'Refresh' }).click();
  await again;
  await expect(page.getByRole('heading', { name: 'Pairs of companies' })).toBeVisible();
});

test('coming back from a document keeps the page of lines, and after a new version Refresh goes to the overview', async ({ page }) => {
  await open(page);
  // Two pages of one line each.
  await page.route(/\/odata\/v4\/intercompany\/lines$/, (route) => {
    const { marker } = route.request().postDataJSON();
    const row = marker ? { ...LINE, line_no: 8, document_number: '5100000002' } : LINE;
    return route.fulfill({ json: { ...HEAD, total: '4410.00', total_lines: 30, rows: [row], next_marker: marker ? '' : '7' } });
  });
  await page.getByRole('button', { name: 'ZB01 to ZA01' }).click();
  await page.getByRole('button', { name: 'Bought: show the lines' }).click();
  const lines = page.getByRole('region', { name: 'Lines', exact: true });
  await lines.getByRole('button', { name: 'Next' }).click();
  await expect(lines).toContainText('5100000002');
  await lines.getByRole('button', { name: /Open document/ }).click();
  await page.getByRole('button', { name: 'Back to the lines' }).click();
  await expect(lines).toContainText('5100000002');
  await expect(page.getByRole('heading', { name: /^ZB01 to ZA01 · Bought/ })).toBeFocused();

  await page.route(/\/odata\/v4\/intercompany\/lines$/, (route) => route.fulfill({ status: 409, json: { error: { code: 'VersionChanged' } } }));
  await lines.getByRole('button', { name: 'Previous' }).click();
  await expect(lines.getByText('The data has changed. Refresh.')).toBeVisible();
  await lines.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByRole('heading', { name: 'Pairs of companies' })).toBeVisible();
});

test('on a phone the tables scroll, not the page', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('heading', { name: 'Pairs of companies' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
