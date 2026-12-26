// One short plain-English sentence under every report title, using the shared
// report definition (decision 42, AUD-80). Synthetic server fixtures only.
import { expect, test } from '@playwright/test';
import { REPORT_NOTES } from '../app/dashboard/report-notes.js';

const SAMPLES = [
  ['invoiced', 'Invoiced'],
  ['po-counts', 'PO counts'],
  ['people', 'People'],
  ['dpc-chain-list', 'Down Payment Chain List'],
  ['information', 'Information'],
];

test('sample report titles show the shared one-line definition as a paragraph, not a heading', async ({ page }) => {
  for (const [id, title] of SAMPLES) {
    await page.goto(`/#/report/${id}`);
    await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
    const sentence = page.locator('.report-page-heading .report-title-definition');
    await expect(sentence).toHaveText(REPORT_NOTES[id].definition);
    await expect(sentence).toBeVisible();
    expect(await sentence.evaluate((node) => node.tagName)).toBe('P');
    expect(await sentence.evaluate((node) => node.closest('h1, h2, h3, h4, h5, h6, [role="heading"]') === null)).toBe(true);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.locator('.report-page-heading h2, .report-page-heading h3')).toHaveCount(0);
  }
});

test('a mounted count-only report shows the sentence once under its title and keeps its no-currency wording', async ({ page }) => {
  await page.goto('/#/report/po-counts');
  await expect(page.getByRole('heading', { level: 1, name: 'PO counts', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Choose scope' }).click();
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page.getByRole('region', { name: 'Purchase order counts' })).toBeVisible();

  const definition = REPORT_NOTES['po-counts'].definition;
  const sentence = page.locator('.report-page-heading .report-title-definition');
  await expect(sentence).toHaveText(definition);
  // The frame does not print the same definition a second time under the shell.
  await expect(page.getByText(definition, { exact: true })).toHaveCount(1);
  // Existing count-only (no money) wording still applies alongside the sentence.
  await expect(page.getByRole('region', { name: 'Report filters' }))
    .toContainText('this report has no currency amounts');
});

test('the People title line carries the published document-date wording', async ({ page }) => {
  await page.goto('/#/report/people');
  await expect(page.getByRole('heading', { level: 1, name: 'People', exact: true })).toBeVisible();
  const sentence = page.locator('.report-page-heading .report-title-definition');
  await expect(sentence).toHaveText(/document-date basis \(not a creation date\)/);
  await expect(sentence).not.toContainText('created in the selected period');
});
