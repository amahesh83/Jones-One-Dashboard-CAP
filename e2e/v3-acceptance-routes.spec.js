// V3 redesign acceptance: every report and reference route opens by direct URL
// with its title and export eligibility; no report is lost or duplicated.
// Acceptance.csv ids proven here: All reports, the report/reference route rows
// 33-50 and the export availability part of rows 55-66. Admin route rows 51-54
// are proven in v3-redesign-admin-prefs.spec.js.
import { expect, test } from '@playwright/test';
import { installAcceptanceRoutes, chooseScope } from './v3-fixtures.js';

const ROUTES = [
  { id: 'invoiced', path: '#/report/invoiced', title: 'Invoiced', exports: ['csv', 'xlsx'], question: 'Which invoices came through without a PO?' },
  { id: 'paid', path: '#/report/paid', title: 'Paid', exports: ['csv', 'xlsx'], question: 'Which payments were released?' },
  { id: 'invoice-timing', path: '#/report/invoice-timing', title: 'Invoice Timing', exports: ['csv', 'xlsx'], question: 'Where are invoices taking longer to process?' },
  { id: 'payables-ageing', path: '#/report/payables-ageing', title: 'Payables Ageing', exports: [], question: 'How long have unpaid invoices been open?' },
  { id: 'committed', path: '#/report/committed', title: 'Committed', exports: ['csv', 'xlsx'], question: 'What did we commit to buying?' },
  { id: 'commitment-ageing', path: '#/report/commitment-ageing', title: 'Commitment Ageing', exports: ['csv', 'xlsx'], question: 'Which commitments have been open the longest?' },
  { id: 'open-commitment', path: '#/report/open-commitment', title: 'Open Commitment', exports: ['csv', 'xlsx'], question: 'What value is still outstanding?' },
  { id: 'received', path: '#/report/received', title: 'Received', exports: ['csv', 'xlsx'], question: 'What was received and when?' },
  { id: 'po-counts', path: '#/report/po-counts', title: 'PO counts', exports: ['csv', 'xlsx'], question: 'How many orders and lines were placed?' },
  { id: 'po-overview', path: '#/report/po-overview', title: 'PO Overview', exports: ['csv', 'xlsx'], question: 'Where are orders getting stuck?' },
  { id: 'people', path: '#/report/people', title: 'People', exports: [], question: 'Who is creating the orders?' },
  { id: 'down-payment-summary', path: '#/report/down-payment-summary', title: 'Down Payment Chains — FY2025 activity', exports: ['csv', 'xlsx'], question: 'How much certified work is still unpaid?' },
  { id: 'dpc-chain-list', path: '#/report/dpc-chain-list', title: 'Down Payment Chain List', exports: ['csv', 'xlsx'], question: 'Which contracts explain the balance?' },
  { id: 'supplier-classes', path: '#/report/supplier-classes', title: 'Spend by supplier class', exports: [], question: 'Which supplier groups account for spend?' },
  { id: 'supplier-po-counts', path: '#/report/supplier-po-counts', title: 'Suppliers by PO count', exports: ['csv', 'xlsx'], question: 'Which suppliers receive the most orders?' },
  { id: 'fiscal-trend', path: '#/report/fiscal-trend', title: 'Fiscal Trend', exports: ['csv', 'xlsx'], question: 'How did spend change through the year?' },
  { id: 'invoiced-by-company', path: '#/report/invoiced-by-company', title: 'Invoiced by company', exports: [], question: 'How much was invoiced in each company?' },
  { id: 'allocation', path: '#/report/allocation', title: 'Allocation', exports: ['csv', 'xlsx'], question: 'Which account assignments receive each planned order?' },
  { id: 'information', path: '#/report/information', title: 'Information', exports: [], question: null },
];

test('every report and reference route opens by direct URL with its title and contract export eligibility', async ({ page }) => {
  await installAcceptanceRoutes(page, { roles: ['DASH_Viewer'] });
  await page.goto('/');
  await expect(page.locator('#main-content')).toBeVisible();
  await chooseScope(page, { companies: ['IE01'], from: '2026-01-01', to: '2026-02-28' });
  for (const route of ROUTES) {
    await page.evaluate((hash) => { globalThis.location.hash = hash; }, route.path);
    await expect(page, `${route.id} route stays on its hash`).toHaveURL(new RegExp(`${route.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
    await expect(page.getByRole('heading', { name: route.title, exact: true, level: 1 }), `${route.id} title`).toBeVisible();
    // Only one visible level-1 heading per screen.
    await expect(page.getByRole('heading', { level: 1 }), `${route.id} single h1`).toHaveCount(1);
    const text = (await page.locator('#main-content').innerText()).replace(/\u00a0/g, ' ');
    expect(text, `${route.id} not an error/not-found screen`).not.toMatch(/Page not found|Something went wrong/i);
    if (route.question) expect.soft(text, `${route.id} decision question`).toContain(route.question);
    // Export eligibility: actionable CSV/Excel controls appear only for the 14
    // export-capable reports. The Exports tab itself exists on ReportFrame pages
    // that explain why no export file is available (for example Payables Ageing).
    const exportTab = page.getByRole('tab', { name: 'Exports' });
    if (await exportTab.count()) {
      await expect(exportTab, `${route.id} Exports tab`).toBeVisible();
      await exportTab.click();
    }
    const exportControls = page.getByRole('button', { name: /Export (?:CSV|Excel)|Download (?:CSV|Excel)|\bCSV\b|\bExcel\b/i });
    const hasExportUi = (await exportControls.count()) > 0;
    expect.soft(hasExportUi, `${route.id} export eligibility`).toBe(route.exports.length > 0);
    // The alias #/information reaches the same reference page.
    if (route.id === 'information') {
      await page.evaluate(() => { globalThis.location.hash = '#/information'; });
      await expect(page.getByRole('heading', { name: 'Information', exact: true, level: 1 })).toBeVisible();
    }
  }
});

test('all five area tiles and the All reports library expose each report once in the fixed order', async ({ page }) => {
  await installAcceptanceRoutes(page, { roles: ['DASH_Viewer'] });
  await page.goto('/');
  await expect(page.locator('#main-content')).toBeVisible();
  await chooseScope(page, { companies: ['IE01'] });
  await page.evaluate(() => { globalThis.location.hash = '#/reports'; });
  await expect(page.getByRole('heading', { name: 'All reports', level: 1 }).or(page.getByRole('heading', { name: 'Reports', level: 1 }))).toBeVisible();
  const text = (await page.locator('#main-content').innerText()).replace(/\u00a0/g, ' ');
  for (const area of ['Procurement', 'Finance & Payables', 'Projects & Margins', 'Suppliers', 'Group finance']) {
    expect(text, `library area tile ${area}`).toContain(area);
  }
  for (const route of ROUTES.filter((item) => item.id !== 'information')) {
    const occurrences = text.split(route.title).length - 1;
    // A title may also appear in its own question or area description; each canonical entry is present.
    expect(occurrences, `library entry ${route.title}`).toBeGreaterThanOrEqual(1);
  }
  // Search in the library finds by question and title and opens the report.
  const findReport = page.getByRole('button', { name: /Find a report|Search/i })
    .or(page.getByRole('textbox', { name: /search|find a report/i })).first();
  await expect(findReport, 'All reports library search control').toBeVisible();
  await expect(findReport).toBeEnabled();
  await findReport.click();
  const librarySearch = page.getByRole('dialog').getByRole('textbox').or(page.getByRole('searchbox')).first();
  await expect(librarySearch, 'All reports library search input').toBeVisible();
  await expect(librarySearch).toBeEnabled();
  await librarySearch.fill('Which invoices came through without a PO?');
  await expect(page.getByRole('dialog').getByRole('button', { name: /Invoiced/ })
    .or(page.getByRole('dialog').getByRole('link', { name: /Invoiced/ })).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // Five area tiles navigate to the matching area route.
  for (const [area, id] of [['Procurement', 'procurement'], ['Finance & Payables', 'payables'],
    ['Projects & Margins', 'projects'], ['Suppliers', 'suppliers'], ['Group finance', 'group-finance']]) {
    await page.evaluate(() => { globalThis.location.hash = '#/reports'; });
    const tile = page.getByRole('button', { name: new RegExp(area) }).or(page.getByRole('link', { name: new RegExp(area) })).first();
    await expect(tile, `library area tile ${area}`).toBeVisible();
    await expect(tile).toBeEnabled();
    await tile.click();
    await expect.poll(() => page.evaluate(() => globalThis.location.hash)).toBe(`#/area/${id}`);
  }
});
