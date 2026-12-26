/* global document, window */
// Needs attention and the cards of the new Home, step N5. Made-up figures only.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// These tests exercise explicit Company currency; save that explicit choice ('0') before the app loads.
// The fresh-browser Group EUR default is covered by home-next-default-eur.spec.js.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { globalThis.sessionStorage.setItem('jod-group-eur', '0'); });
});

const companies = ['One', 'Two', 'Three'].map((name, index) => ({
  code: `T00${index + 1}`, name: `Test Company ${name}`, currency: 'DKK',
}));
const base = { readiness: 'ready', version: 1, covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [] };
const origins = (code, po, nonPo) => [
  { company_code: code, basis: 'LOCAL', currency: 'DKK', origin: 'PO', total: '1.00', lines: po },
  { company_code: code, basis: 'LOCAL', currency: 'DKK', origin: 'NON_PO', total: '1.00', lines: nonPo },
];

async function serve(page, { missing = [], check = 'ok', longName = false } = {}) {
  const listed = longName ? companies.map((company) => (company.code === 'T002'
    ? { ...company, name: 'Test Company Two With A Much Longer Legal Name Limited' } : company)) : companies;
  await page.route('**/odata/v4/companies/myCompanies()', (route) => route.fulfill({ json: { value: listed } }));
  for (const path of ['invoiced/headline', 'paid/summary', 'committed/summary', 'open-commitment/summary']) {
    await page.route(`**/odata/v4/${path}**`, (route) => route.fulfill({
      json: { ...base, not_published: path === 'paid/summary' ? missing : [], totals: [] },
    }));
  }
  await page.route('**/odata/v4/invoiced/summary**', (route) => route.fulfill({
    json: { ...base, totals: [...origins('T001', 9, 1), ...origins('T002', 1, 1), ...origins('T003', 3, 1)] },
  }));
  await page.route('**/odata/v4/invoiced/monthly**', (route) => route.fulfill({ json: { ...base, months: [] } }));
  await page.route('**/odata/v4/incomplete-origin/**', (route) => (check === 'ok'
    ? route.fulfill({ json: { value: [] } }) : route.fulfill({ status: 500, json: {} })));
}

const card = (page) => page.getByRole('region', { name: 'Invoices without a PO' });
const attention = (page) => page.getByRole('region', { name: 'Needs attention' });
const pins = (page) => page.getByRole('region', { name: 'My pinned reports' });

async function open(page) {
  await page.goto('/#/home');
  await page.getByRole('button', { name: 'Show all companies' }).click();
  await expect(card(page)).toContainText('With a PO');
}

test('the card gives the share of lines and the three highest companies', async ({ page }) => {
  await serve(page);
  await open(page);
  await expect(card(page)).toContainText('81.3% 13 lines');
  await expect(card(page)).toContainText('18.8% 3 lines');
  await expect(card(page).getByRole('listitem')).toHaveText([/Two50\.0%/, /Three25\.0%/, /One10\.0%/]);
  await expect(card(page).getByRole('link', { name: 'Test Company Two' }))
    .toHaveAttribute('href', /slice=company%3DT002%3Borigin%3DNON_PO/);
  await expect(attention(page)).toContainText('Test Company Two: 50.0% of invoice lines have no PO');
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await window.axe.run(document.querySelector('.home-next'))).violations
    .map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.html.slice(0, 120)).join(' | ')}`));
  expect(violations).toEqual([]);
});

test('missing companies need attention and open the coverage list; a failed check is said', async ({ page }) => {
  await serve(page, { missing: ['T003'], check: 'failed' });
  await open(page);
  await expect(attention(page)).toContainText('Some checks are not available');
  await expect(attention(page)).not.toContainText('Nothing needs attention');
  await attention(page).getByRole('button', { name: /1 company has figures missing Test Company Three/ }).click();
  await expect(page.getByRole('dialog')).toContainText('T003');
});

test('a starred report is listed, and without one the page says how to add it', async ({ page }) => {
  await serve(page);
  await open(page);
  await expect(pins(page)).toContainText('Star a report to find it here.');
  await page.evaluate(() => { window.location.hash = '#/report/paid'; });
  await page.getByRole('button', { name: /^Pin Paid/ }).click();
  await expect(page.getByRole('button', { name: /^Unpin Paid/ })).toBeVisible();
  await page.evaluate(() => { window.location.hash = '#/home'; });
  await pins(page).getByRole('button', { name: 'Paid', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Paid' })).toBeVisible();
});

test('on a phone the cards stack and nothing scrolls sideways', async ({ page }) => {
  await serve(page, { longName: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect((await card(page).boundingBox()).width).toBeGreaterThan(330);
  // One line for each way, not side by side.
  const rows = card(page).locator('.hn-rows > div');
  expect((await rows.nth(1).boundingBox()).y).toBeGreaterThan((await rows.nth(0).boundingBox()).y + 10);
  // A long company name wraps beside its share, which stays on the right.
  const highest = card(page).getByRole('listitem').first();
  const name = await highest.getByRole('link').boundingBox();
  const share = await highest.locator('b').boundingBox();
  expect(share.x).toBeGreaterThanOrEqual(name.x + name.width);
});

test('a report published for none of the chosen companies needs attention', async ({ page }) => {
  await serve(page);
  // The service's own answer: 424, not an empty list.
  await page.route('**/odata/v4/paid/summary**', (route) => route.fulfill({
    status: 424,
    json: { error: { message: 'Paid has not been published for this selection', code: 'SourceNotPublished' } },
  }));
  await open(page);
  await expect(attention(page)).toContainText('3 companies have figures missing');
  await expect(attention(page)).not.toContainText('Nothing needs attention');
  await page.getByRole('region', { name: 'Companies', exact: true }).getByRole('button', { name: /Test Company One/ }).click();
  await expect(attention(page)).toContainText('1 company has figures missing');
  await expect(attention(page)).not.toContainText('Nothing needs attention');
});

// AUD-61: no text on a screen may be smaller than 12 px.
const smallText = (page) => page.evaluate(() => [...document.querySelectorAll('.home-next, .home-next *, [role="dialog"] *')]
  .filter((node) => [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent.trim())
    && node.getClientRects().length && Number.parseFloat(window.getComputedStyle(node).fontSize) < 12)
  .map((node) => `${node.tagName}.${node.className} ${window.getComputedStyle(node).fontSize}: ${node.textContent.trim().slice(0, 40)}`));

for (const [width, height] of [[1440, 900], [390, 844]]) {
  test(`no text is smaller than 12 px at ${width} wide`, async ({ page }) => {
    await serve(page);
    await page.route('**/odata/v4/invoiced/monthly**', (route) => route.fulfill({
      json: { ...base, months: [{ month: '2025-01', company_code: 'T001', basis: 'LOCAL', currency: 'DKK', total: '12.00', lines: 2 }] },
    }));
    await page.setViewportSize({ width, height });
    await open(page);
    expect(await smallText(page)).toEqual([]);
    await page.goto('/#/home');
    await page.getByRole('button', { name: 'Test Company One' }).first().click();
    await expect(page.getByRole('region', { name: 'Month by month' })).toContainText('January 2025');
    expect(await smallText(page)).toEqual([]);
    await page.getByRole('button', { name: 'See the monthly amounts' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await smallText(page)).toEqual([]);
  });
}
