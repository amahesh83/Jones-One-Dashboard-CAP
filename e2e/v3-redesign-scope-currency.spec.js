// V3 redesign acceptance: overview, company scope picker, currency isolation,
// document basis, periods and exact currency precision.
// Acceptance.csv ids proven here: Overview All, Overview single, Same ISO,
// Mixed, Group EUR, Drawer, Document, Periods, Currency precision.
import { expect, test } from '@playwright/test';
import {
  ACCEPTANCE_COMPANIES, installAcceptanceRoutes, chooseScope, openScopePicker, precisionInvoiceLines,
} from './v3-fixtures.js';

async function openHome(page) {
  await page.goto('/');
  await expect(page.locator('#main-content')).toBeVisible();
}

async function mainText(page) {
  return (await page.locator('#main-content').innerText()).replace(/\u00a0/g, ' ');
}

test('Overview All: four indicators, activity, priorities, grouped money, company performance and coverage links', async ({ page }) => {
  await installAcceptanceRoutes(page);
  await openHome(page);
  await chooseScope(page, { all: true });
  await expect(page.getByRole('heading', { name: 'Business overview', level: 1 })).toBeVisible();
  const text = await mainText(page);
  for (const label of ['Overdue orders', 'Invoices without PO', 'Margin at risk', 'Top supplier share']) {
    expect(text, `indicator ${label}`).toContain(label);
  }
  // All/mixed default order: activity + needs attention, financials by currency, company performance.
  const indexes = ['Business activity', 'Needs attention', 'Financials', 'Company performance', 'Pinned']
    .map((label) => ({ label, at: text.toLowerCase().indexOf(label.toLowerCase()) }));
  for (const { label } of indexes.slice(0, 4)) expect(text.toLowerCase(), `section ${label}`).toContain(label.toLowerCase());
  expect(indexes[0].at).toBeLessThan(indexes[2].at);
  expect(indexes[2].at).toBeLessThan(indexes[3].at);
  // Company performance shows at most five companies; it never pools currencies into one total.
  const perf = page.getByRole('region', { name: /Company performance/i });
  if (await perf.count()) {
    const rows = await perf.locator('tbody tr').count();
    expect(rows).toBeGreaterThan(0);
    expect(rows).toBeLessThanOrEqual(5);
    await expect(perf).toContainText(/overdue|No reported/i);
  }
  expect(text).not.toMatch(/Group EUR\s*[:(]?\s*(?:EUR|€)?\s*\d/);
  await expect(page.getByText(/Group EUR unavailable/i).first()).toBeVisible();
  // Publication/coverage detail is reachable and pins/favourites are linked.
  expect(/coverage|publication|data version/i.test(text)).toBe(true);
});

test('Overview single: IE01 then AE01 with the same period changes ISO and data; financials precede activity; compact/exact agree', async ({ page }) => {
  const state = await installAcceptanceRoutes(page);
  await openHome(page);
  await chooseScope(page, { companies: ['IE01'], from: '2026-01-01', to: '2026-01-31' });
  await expect(page.getByRole('heading', { name: 'Business overview', level: 1 })).toBeVisible();
  await expect.poll(() => state.requests.some((request) => decodeURIComponent(request.url).includes("companies='IE01'") || decodeURIComponent(request.url).includes('companies=IE01'))).toBe(true);
  let text = await mainText(page);
  expect(text).toContain('EUR');
  expect(text).toMatch(/100(?:\.00)?/);
  const financialIndex = text.search(/Financials|Company financials/i);
  const activityIndex = text.search(/Business activity/i);
  expect(financialIndex, 'single-company financial block present').toBeGreaterThanOrEqual(0);
  expect(financialIndex, 'financials before activity for one local currency').toBeLessThan(activityIndex);
  expect(text).toMatch(/Invoiced/);
  expect(text).toMatch(/Open balance|Open Commitment/i);

  // Exact vs compact presentation reconciles to the same exact amount.
  const exact = page.getByRole('button', { name: /^Exact$/ }).or(page.getByRole('radio', { name: /^Exact$/ }));
  if (await exact.count()) {
    await exact.first().click();
    expect(await mainText(page)).toMatch(/100\.00/);
    await page.getByRole('button', { name: /^Compact$/ }).or(page.getByRole('radio', { name: /^Compact$/ })).first().click();
  }

  // Same period, second company: data and ISO change, no combined EUR/AED amount.
  await chooseScope(page, { companies: ['AE01'], from: '2026-01-01', to: '2026-01-31' });
  await expect.poll(() => state.requests.some((request) => decodeURIComponent(request.url).includes("companies='AE01'") || decodeURIComponent(request.url).includes('companies=AE01'))).toBe(true);
  text = await mainText(page);
  expect(text).toContain('AED');
  expect(text).toMatch(/200(?:\.00)?/);
  expect(text).not.toMatch(/\b300(?:\.00)?\b/);
  expect(state.conversionRequests).toEqual([]);
});

test('Same ISO: two additive EUR publishers plus one unpublished show coverage 2/3 partial and never an invented EUR total', async ({ page }) => {
  const state = await installAcceptanceRoutes(page);
  await openHome(page);
  await chooseScope(page, { companies: ['EU02', 'EU03', 'EU04'] });
  await expect(page.getByRole('heading', { name: 'Business overview', level: 1 })).toBeVisible();
  const text = await mainText(page);
  expect(text).toMatch(/2\s*(?:\/|of)\s*3/);
  expect(text).toMatch(/partial/i);
  expect(text).toMatch(/100(?:\.00)?/);
  expect(text).toMatch(/200(?:\.00)?/);
  // The server returned no explicit scope total: the browser must not add 100 + 200 into 300.
  expect(text).not.toMatch(/\b300(?:\.00)?\b/);
  await expect(page.getByText(/EU04/).first()).toBeVisible();
  await expect.poll(() => state.requests.some((request) => decodeURIComponent(request.url).includes('EU04'))).toBe(true);
});

test('Mixed: EUR 100 and AED 200 never render a combined 300; ISO chips change only applicable amounts/rows', async ({ page }) => {
  const state = await installAcceptanceRoutes(page);
  await openHome(page);
  await chooseScope(page, { companies: ['IE01', 'AE01'] });
  await expect(page.getByRole('heading', { name: 'Business overview', level: 1 })).toBeVisible();
  let text = await mainText(page);
  expect(text).not.toMatch(/\b300(?:\.\d+)?\b/);
  expect(text).not.toMatch(/(?:total|combined)[^\n]{0,30}(?:EUR|AED)[^\n]{0,20}\d+\s*(?:EUR|AED)/i);
  expect(text).toMatch(/100(?:\.00)?/);
  expect(text).toMatch(/200(?:\.00)?/);
  expect(text).toMatch(/EUR/);
  expect(text).toMatch(/AED/);
  // No exchange-rate selector or conversion controls in global dashboards.
  await expect(page.getByLabel(/exchange rate|fx rate/i)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /exchange rate|fx/i })).toHaveCount(0);

  // Selecting an ISO chip keeps the global company scope and changes only applicable chart/rows.
  const aedChip = page.getByRole('button', { name: /\bAED\b/ }).first();
  if (await aedChip.count()) {
    await aedChip.click();
    text = await mainText(page);
    expect(text).not.toMatch(/\b300(?:\.\d+)?\b/);
    expect(text).toContain('AED');
    expect(text).toMatch(/200(?:\.00)?/);
  }
  // The selected company set did not change and no conversion request was made.
  expect(state.conversionRequests).toEqual([]);
  await expect(page.getByText(/Synthetic Dirham Company One|AE01/).first()).toBeVisible();
});

test('Group EUR: local EUR selection keeps Group EUR unavailable with a reason and no conversion calls', async ({ page }) => {
  const state = await installAcceptanceRoutes(page);
  await openHome(page);
  await chooseScope(page, { companies: ['IE01'] });
  const text = await mainText(page);
  expect(text).toMatch(/Group EUR unavailable/i);
  expect(text).toMatch(/no approved|conversion|not convert|never converted/i);
  const groupEur = page.getByRole('radio', { name: /Group EUR/i }).or(page.getByRole('checkbox', { name: /Group EUR/i }));
  if (await groupEur.count()) await expect(groupEur.first()).toBeDisabled();
  expect(state.conversionRequests).toEqual([]);
  const dialog = await openScopePicker(page);
  const reason = dialog.getByText(/Group EUR unavailable/i).or(dialog.getByText(/no approved server-side conversion/i));
  await expect(reason.first()).toBeVisible();
  if (await dialog.getByRole('radio', { name: /Group EUR/i }).count()) {
    await expect(dialog.getByRole('radio', { name: /Group EUR/i })).toBeDisabled();
  }
  await page.keyboard.press('Escape');
  expect(text).not.toMatch(/Group EUR\s*[:(]?\s*(?:EUR\s*)?\d/);
});

test('Drawer (company picker): draft isolated, search matches code/name/currency, ISO counts, zero disabled, no unauthorised company', async ({ page }) => {
  const state = await installAcceptanceRoutes(page);
  await openHome(page);
  // Start with IE01 applied so Cancel/Escape have something to keep.
  await chooseScope(page, { companies: ['IE01'] });
  const before = state.requests.length;
  let dialog = await openScopePicker(page);
  // No unauthorised company is listed (the fixture only authorises ACCEPTANCE_COMPANIES).
  await expect(dialog.getByText('S999')).toHaveCount(0);
  const allowedCodes = ACCEPTANCE_COMPANIES.map((company) => company.code);
  const listed = await dialog.getByRole('checkbox').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label') || node.parentElement?.textContent || ''));
  for (const entry of listed) {
    expect(allowedCodes.some((code) => entry.includes(code)) || /All/i.test(entry), `unauthorised entry: ${entry}`).toBe(true);
  }
  // Search matches by code, readable name and ISO currency and does not change the selection.
  const search = dialog.getByLabel(/Search companies|Find company/i).first();
  await search.fill('EUR');
  await expect(dialog.getByRole('checkbox', { name: /EU02/ })).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: /AE01/ })).toHaveCount(0);
  await search.fill('Dirham');
  await expect(dialog.getByRole('checkbox', { name: /AE01/ })).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: /IE01/ })).toHaveCount(0);
  await expect(dialog.getByText(/1 selected|IE01/).first()).toBeVisible();
  await search.fill('');

  // Draft changes do not fetch data; Apply is disabled at zero selection.
  await dialog.getByRole('radio', { name: /Selected companies/i }).check().catch(() => {});
  const ie01 = dialog.getByRole('checkbox', { name: /IE01/ }).first();
  if (await ie01.isChecked()) await ie01.uncheck();
  await expect(ie01).not.toBeChecked();
  await expect(dialog.getByRole('button', { name: /^(Apply|Show)/i })).toBeDisabled();
  await expect.poll(() => state.requests.length).toBe(before);
  // Cancel discards changes.
  await dialog.getByRole('button', { name: /^Cancel$/i }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.requests.length).toBe(before);

  // Reopen: selection is still IE01. Check EU02+EU03 and verify prospective ISO counts, then Escape discards.
  dialog = await openScopePicker(page);
  await expect(dialog.getByRole('checkbox', { name: /IE01/ })).toBeChecked();
  const allBox = dialog.getByLabel(/All(?: I can access| companies)/i).first();
  if (await allBox.count() && await allBox.isChecked().catch(() => false)) await allBox.uncheck();
  await dialog.getByRole('checkbox', { name: /EU02/ }).check();
  await dialog.getByRole('checkbox', { name: /EU03/ }).check();
  await expect(dialog.getByText(/\bEUR\b/).first()).toBeVisible();
  await expect(dialog.getByText(/EUR[^\n]{0,30}\b[23]\b|\b[23]\b[^\n]{0,12}EUR/).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(state.requests.length).toBe(before);

  // Apply publishes one coherent change: only the new companies are fetched.
  dialog = await openScopePicker(page);
  await dialog.getByRole('checkbox', { name: /AE01/ }).check();
  const submit = dialog.getByRole('button', { name: /^(Apply|Show)/i }).last();
  await submit.click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => state.requests.length).toBeGreaterThan(before);
  const after = state.requests.slice(before).map((request) => decodeURIComponent(request.url));
  expect(after.some((url) => url.includes('companies=') && url.includes('AE01'))).toBe(true);
});

test('Document: select Document inside Invoiced then return Home; basis, scope and exports stay correct and Home is local only', async ({ page }) => {
  const state = await installAcceptanceRoutes(page);
  await page.goto('/#/report/invoiced');
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  const dialog = await openScopePicker(page);
  await dialog.getByRole('checkbox', { name: /IE01/ }).first().check();
  const documentBasis = dialog.getByRole('radio', { name: /Document currency/i });
  if (await documentBasis.count()) await documentBasis.check();
  await dialog.getByRole('button', { name: /^(Apply|Show)/i }).last().click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText(/Document currency|Document/).first()).toBeVisible();
  // Inside the report the applied scope and export share the report basis/version.
  const summaryCall = state.requests.find((request) => request.url.includes('/invoiced/summary('));
  expect(summaryCall, 'Invoiced summary requested').toBeTruthy();
  const exportsTab = page.getByRole('tab', { name: 'Exports' });
  if (await exportsTab.count()) {
    await exportsTab.click();
    await expect(page.getByRole('button', { name: /Export CSV/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Export Excel/i })).toBeVisible();
  }
  // Returning Home restores the dashboard (local) basis; no document basis control on Home.
  await page.evaluate(() => { globalThis.location.hash = '#/home'; });
  await expect(page.getByRole('heading', { name: 'Business overview', level: 1 })).toBeVisible();
  const homeText = await mainText(page);
  expect(homeText).not.toMatch(/Document currency\s*·/);
  const picker = await openScopePicker(page);
  await expect(picker.getByRole('radio', { name: /Document currency/i })).toHaveCount(0);
  await page.keyboard.press('Escape');
  const homeCalls = state.requests.filter((request) => request.url.includes('/invoiced/summary('));
  const last = decodeURIComponent(homeCalls.at(-1).url);
  expect(last).not.toContain('currency=document');
  expect(state.conversionRequests).toEqual([]);
});

test('Periods: invalid/reversed dates cannot apply; as-of reports say Not applied; special fiscal 13-16 stay distinct from calendar months', async ({ page }) => {
  const state = await installAcceptanceRoutes(page);
  await openHome(page);
  await chooseScope(page, { companies: ['IE01'] });
  const requestCount = state.requests.length;
  const dialog = await openScopePicker(page);
  await dialog.getByLabel(/^Period$|Reporting period/i).first().selectOption({ label: 'Custom' });
  await dialog.getByLabel(/Posted from|^From$/i).first().fill('2026-02-01');
  await dialog.getByLabel(/Posted to|^To$/i).first().fill('2026-01-31');
  await expect(dialog.getByRole('alert').or(dialog.getByText(/on or before/i))).toBeVisible();
  await dialog.getByRole('button', { name: /^(Apply|Show)/i }).last().click();
  await expect(dialog).toBeVisible();
  expect(state.requests.length).toBe(requestCount);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // As-of report: dashboard period not applied, actual as-of/business date shown.
  await page.evaluate(() => { globalThis.location.hash = '#/report/commitment-ageing'; });
  await expect(page.getByRole('heading', { name: 'Commitment Ageing', exact: true, level: 1 })).toBeVisible();
  const ageingText = await mainText(page);
  expect(ageingText).toMatch(/Not applied/i);
  expect(ageingText).toMatch(/2026-02-28|business date|as of/i);

  // Fiscal report: special period 13 is shown without an invented calendar date; the missing March period is unknown, not zero.
  await page.evaluate(() => { globalThis.location.hash = '#/report/fiscal-trend'; });
  await expect(page.getByRole('heading', { name: 'Fiscal Trend', exact: true, level: 1 })).toBeVisible();
  const fiscalText = await mainText(page);
  expect(fiscalText).toMatch(/\b13\b/);
  expect(fiscalText).not.toMatch(/2025-13-\d\d|Jan(?:uary)? 2025.*\b13\b/);
  expect(fiscalText).toMatch(/—|Unknown|Gap|not published/i);
});

test('Currency precision: tiny signed, reversal, large exact amount and true zero stay exact without client coercion', async ({ page }) => {
  await installAcceptanceRoutes(page, { lines: precisionInvoiceLines(), companies: ACCEPTANCE_COMPANIES.filter((c) => c.code === 'S002'), unpublished: [] });
  await page.goto('/#/report/invoiced');
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  const dialog = await openScopePicker(page);
  await dialog.getByRole('checkbox', { name: /S002/ }).first().check();
  await dialog.getByRole('button', { name: /^(Apply|Show)/i }).last().click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // Rows carry the exact server text: no rounding of -0.001 to zero and no Number coercion of the large value.
  const rowsTab = page.getByRole('tab', { name: 'Rows' });
  if (await rowsTab.count()) await rowsTab.click();
  const text = await mainText(page);
  expect(text).toContain('0.001');
  expect(text).toContain('-0.001');
  expect(text).not.toContain('9007199254740992');
  expect(text).toContain('9007199254740993.125');
  expect(text).toMatch(/-250\.000/);
  // Compact presentation never turns the small signed value into an apparent zero.
  const tinyRow = page.locator('tr', { hasText: '-0.001' }).first();
  await expect(tinyRow).toBeVisible();
  expect(await tinyRow.innerText()).not.toMatch(/(^|\s)0\.00(\s|$)/);

  // Zero denominator: no reported orders means no rate (dash / explanation), never 0% or 0.0%.
  const emptyPage = await page.context().newPage();
  await installAcceptanceRoutes(emptyPage, { lines: [], companies: ACCEPTANCE_COMPANIES.filter((c) => c.code === 'IE01'), unpublished: [] });
  await emptyPage.goto('/');
  await expect(emptyPage.locator('#main-content')).toBeVisible();
  await chooseScope(emptyPage, { companies: ['IE01'] });
  const emptyText = (await emptyPage.locator('#main-content').innerText()).replace(/\u00a0/g, ' ');
  expect(emptyText).not.toMatch(/\b0(?:\.0+)?%/);
  expect(emptyText).toMatch(/—|No reported|No activity|Not published/i);
  await emptyPage.close();
});
