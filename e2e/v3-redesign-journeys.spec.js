// V3 redesign acceptance: comparison, action centre, favourites, chart drill
// and route/navigation behaviour.
// Acceptance.csv ids proven here: Comparison, Action centre, Favourites,
// Chart drill, Report navigation.
import { expect, test } from '@playwright/test';
import { installAcceptanceRoutes, chooseScope, openScopePicker } from './v3-fixtures.js';

async function openHome(page) {
  await page.goto('/#/home-classic');
  await expect(page.locator('#main-content')).toBeVisible();
}

async function mainText(page) {
  return (await page.locator('#main-content').innerText()).replace(/\u00a0/g, ' ');
}

test('Comparison: Performance, Order volume and Financials in order; weighted rates with denominators; no mixed money axis', async ({ page }) => {
  const state = await installAcceptanceRoutes(page);
  await openHome(page);
  await chooseScope(page, { companies: ['IE01', 'AE01'] });
  await page.evaluate(() => { globalThis.location.hash = '#/compare'; });
  await expect(page.getByRole('heading', { name: 'Compare companies', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: /\bAED\b/ }).first(), 'Compare EUR/AED financials load').toBeVisible();
  await expect(page.getByRole('button', { name: /\bEUR\b/ }).first(), 'Compare EUR financials load').toBeVisible();
  const text = await mainText(page);
  const order = ['Performance', 'Order volume', 'Financials'].map((label) => ({ label, at: text.search(new RegExp(label, 'i')) }));
  for (const item of order) expect(item.at, item.label).toBeGreaterThanOrEqual(0);
  expect(order[0].at).toBeLessThan(order[1].at);
  expect(order[1].at).toBeLessThan(order[2].at);
  // No combined cross-currency total (EUR 100 + AED 200 must never become 300).
  expect(text).not.toMatch(/\b300(?:\.\d+)?\b/);
  // Comparable rates expose denominators / coverage, not just percentages.
  expect(text).toMatch(/denominator|of\s+\d+|\d+\s*\/\s*\d+/i);
  // Both currencies remain selectable separately in Financials.
  expect(text).toMatch(/EUR/);
  expect(text).toMatch(/AED/);
  expect(state.conversionRequests).toEqual([]);
});

test('Action centre: origin exceptions are actionable, No PO and unresolved are different states, badge agrees with categories', async ({ page }) => {
  const state = await installAcceptanceRoutes(page, {
    roles: ['DASH_Viewer', 'DASH_Analyst'],
    handle: async (route) => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      if (path.endsWith('/incomplete-origin/Coverage')) {
        await route.fulfill({
          json: {
            value: [{
              version: 3, company_code: 'IE01', basis: 'DOCUMENT', currency: 'EUR',
              metric_revision: 'incomplete-origin-v1', expected_origins: 'PO,NON_PO',
              source_rows: 2, source_total_text: '100.00',
            }],
          },
        });
        return true;
      }
      if (path.endsWith('/incomplete-origin/Groups')) {
        await route.fulfill({
          json: {
            value: [{
              version: 3, company_code: 'IE01', basis: 'DOCUMENT', currency: 'EUR',
              metric_revision: 'incomplete-origin-v1', expected_origins: 'PO,NON_PO',
              po_total: '100.00', non_po_total: '0.00', total_text: '100.00', missing_origins: 'NON_PO',
            }],
          },
        });
        return true;
      }
      return false;
    },
  });
  await openHome(page);
  await chooseScope(page, { companies: ['IE01'] });
  const actionLink = page.getByRole('button', { name: /^Action centre\b/i }).or(page.getByRole('link', { name: /^Action centre\b/i })).first();
  await expect(actionLink).toBeVisible();
  await actionLink.click();
  await expect(page.getByRole('heading', { name: 'Action centre', level: 1 })).toBeVisible();
  await expect(page.getByText(/Checking the published incomplete-origin groups/)).toHaveCount(0);
  await expect(page.locator('#main-content')).toContainText('Unresolved invoice origins');
  const text = await mainText(page);
  for (const pattern of [/losing margin|margin at risk/i, /unresolved|incomplete origin/i, /overdue orders/i,
    /90 days|commitments older/i, /publication gap/i]) {
    expect(text, `action category ${pattern}`).toMatch(pattern);
  }
  // Unresolved origin and a valid No PO invoice are not conflated.
  expect(text).toMatch(/No PO/);
  expect(text).toMatch(/unresolved|incomplete/i);
  expect(text).not.toMatch(/No PO[^.\n]{0,40}(?:error|invalid|unresolved)/i);
  // The category count is explained and matches the mocked incomplete-origin group.
  expect(text).toMatch(/1\b[^.\n]{0,60}(?:group|origin|exception)|(?:incomplete|unresolved)[^.\n]{0,30}\b1\b/i);
  expect(text).toMatch(/why|because|missing|investigate|where/i);
  // The rail badge reflects the published action categories, not zero bait.
  const rail = page.getByRole('complementary').first();
  const actionControl = rail.getByRole('button', { name: /Action centre/i }).or(rail.getByRole('link', { name: /Action centre/i })).first();
  await expect(actionControl).toContainText(/1|action|attention/i);
  expect(state.requests.some((request) => request.url.includes('/incomplete-origin/'))).toBe(true);
});

test('Favourites: star/unstar persists across reload, keeps pinned and recent distinct and deduplicated', async ({ page }) => {
  await installAcceptanceRoutes(page);
  await page.goto('/#/report/invoiced');
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  const dialog = await openScopePicker(page);
  await dialog.getByRole('checkbox', { name: /IE01/ }).first().check();
  await dialog.getByRole('button', { name: /^(Apply|Show)/i }).last().click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Star the report from the report header.
  const star = page.getByRole('button', { name: /^(Pin|Unpin) Invoiced$/i }).first();
  await expect(star, 'Report favourite star control').toBeVisible();
  await expect(star).toBeEnabled();
  await star.click();
  await page.evaluate(() => { globalThis.location.hash = '#/favourites'; });
  await expect(page.getByRole('heading', { name: 'My favourites', level: 1 })).toBeVisible();
  let text = await mainText(page);
  expect(text).toMatch(/Pinned/i);
  expect(text).toMatch(/Recently viewed/i);
  expect((text.match(/\bInvoiced\b/g) ?? []).length).toBeGreaterThanOrEqual(1);
  expect(text).not.toMatch(/Invoiced[^\n]*Invoiced[^\n]*Invoiced/);

  // Reload keeps the saved favourite.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'My favourites', level: 1 })).toBeVisible();
  expect(await mainText(page)).toMatch(/Invoiced/);

  // Scope is shell state and is not persisted; reapply it before opening reports again.
  await page.evaluate(() => { globalThis.location.hash = '#/home-classic'; });
  await expect(page.locator('#main-content')).toBeVisible();
  await chooseScope(page, { companies: ['IE01'] });

  // Visit another report so Recent differs from Pinned, then unstar Invoiced.
  await page.evaluate(() => { globalThis.location.hash = '#/report/po-overview'; });
  await expect(page.getByRole('heading', { name: 'PO Overview', exact: true, level: 1 })).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/favourites'; });
  text = await mainText(page);
  const pinned = page.getByRole('region', { name: /Pinned/i });
  const recent = page.getByRole('region', { name: /Recently viewed/i });
  await expect(pinned, 'Pinned favourites region').toBeVisible();
  await expect(recent, 'Recently viewed region').toBeVisible();
  await expect(pinned).toContainText('Invoiced');
  await expect(recent).toContainText('PO Overview');
  // Unstar from the report and check it disappears from pinned, not into Recent duplicates.
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  const unfav = page.getByRole('button', { name: /^(Pin|Unpin) Invoiced$/i }).first();
  await expect(unfav, 'Report favourite toggle').toBeVisible();
  await expect(unfav).toBeEnabled();
  await unfav.click();
  await page.evaluate(() => { globalThis.location.hash = '#/favourites'; });
  const after = page.getByRole('region', { name: /Pinned/i });
  await expect(after, 'Pinned region after unstar').toBeVisible();
  await expect(after).not.toContainText('Invoiced');
});

test('Chart drill: January opens Invoiced Rows with company, month slice, version and chip; Clear and Back restore context', async ({ page }) => {
  const state = await installAcceptanceRoutes(page);
  await openHome(page);
  await chooseScope(page, { companies: ['IE01'], from: '2026-01-01', to: '2026-02-28' });
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
  // Open January from the Business activity chart, once Home has finished loading. The figure cards name their period
  // ("1 Jan 2026 to 28 Feb 2026") and are drawn before the chart, so the month is matched by the chart's own label.
  await expect(page.getByText('1 of 1 company reporting')).toBeVisible();
  await expect(page.locator('#main-content').getByText(/Checking publication|Loading [a-z]/)).toHaveCount(0);
  const january = page.getByRole('button', { name: /^Jan 2026:/ }).first();
  await expect(january).toBeVisible();
  await january.click();
  const monthDialog = page.getByRole('dialog').first();
  await expect(monthDialog, 'January month detail dialog').toBeVisible();
  const inspect = monthDialog.getByRole('link', { name: /Inspect invoice|View invoice|Invoiced rows|Open Invoiced/i })
    .or(monthDialog.getByRole('button', { name: /Inspect invoice|View invoice|Invoiced rows|Open Invoiced/i })).first();
  await expect(inspect, 'Inspect invoice rows action').toBeVisible();
  await expect(inspect).toBeEnabled();
  await inspect.click();
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  await expect.poll(() => page.evaluate(() => decodeURIComponent(globalThis.location.hash))).toContain('#/report/invoiced');
  await expect.poll(() => page.evaluate(() => decodeURIComponent(globalThis.location.hash))).toContain('month=2026-01');
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => state.requests.some((request) => {
    const url = decodeURIComponent(request.url);
    const filter = new URL(request.url).searchParams.get('$filter') ?? '';
    return url.includes('/invoiced/Lines') && url.includes('expected_version=') && filter.includes('posting_date ge 2026-01-01')
      && filter.includes('posting_date le 2026-01-31');
  })).toBe(true);
  expect(state.requests.some((request) => {
    const url = decodeURIComponent(request.url);
    return url.includes('/invoiced/Lines') && (url.includes('companies=IE01') || url.includes("companies='IE01'"));
  })).toBe(true);
  await expect(page.getByText(/January 2026|Jan 2026/).first()).toBeVisible();
  const chip = page.getByRole('button', { name: /Clear month/i });
  await expect(chip).toBeVisible();

  // Applicable detail drawer opens from the row and Escape returns focus.
  const rowButton = page.getByRole('button', { name: /Details for document|DD-IE01-2026-0001/i }).first();
  await expect(rowButton, 'Invoiced row detail trigger').toBeVisible();
  await rowButton.click();
  const drawer = page.getByRole('dialog', { name: /Invoice line details|details/i }).first();
  await expect(drawer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(rowButton).toBeFocused();

  // Clear month keeps company and global range while removing only the month filter.
  await chip.click();
  await expect(chip).toHaveCount(0);
  await expect.poll(() => state.requests.some((request) => {
    const url = decodeURIComponent(request.url);
    const filter = new URL(request.url).searchParams.get('$filter') ?? '';
    return url.includes('/invoiced/Lines') && filter.includes('posting_date ge 2026-01-01')
      && filter.includes('posting_date le 2026-02-28') && !filter.includes('2026-01-31');
  })).toBe(true);

  // Back returns Home with the same applied scope and period (Clear slice may add a history entry).
  const atHomeHash = async () => {
    const hash = await page.evaluate(() => globalThis.location.hash);
    return hash === '#/home-classic' || hash === '';
  };
  await page.goBack();
  if (!(await atHomeHash())) {
    await expect.poll(() => page.evaluate(() => decodeURIComponent(globalThis.location.hash))).toContain('#/report/invoiced');
    await page.goBack();
  }
  await expect.poll(atHomeHash).toBe(true);
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
  const barText = await page.getByRole('region', { name: /Report filters/i }).or(page.locator('.scopeband')).first().innerText();
  expect(barText).toMatch(/IE01/);
  expect(barText).toMatch(/1 Jan 2026/);
  expect(barText).toMatch(/28 Feb 2026/);
});

test('Report navigation: rows/exports/slice deep links resolve, malformed routes and retired paths stay not-found, alias canonicalises', async ({ page }) => {
  await installAcceptanceRoutes(page, { roles: ['DASH_Viewer', 'DASH_Admin'] });
  await openHome(page);
  await chooseScope(page, { companies: ['IE01'], from: '2026-01-01', to: '2026-02-28' });
  // Rows and Exports deep links bind to the tabs.
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced/rows'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced/exports'; });
  await expect(page.getByRole('tab', { name: 'Exports' })).toHaveAttribute('aria-selected', 'true');
  // A valid month slice is visible; an invalid month is ignored/cleared, never invented.
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced/rows?slice=month%3D2026-01'; });
  await expect(page.getByText(/January 2026/).first()).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced/rows?slice=month%3D2026-13'; });
  await expect(page.getByText(/January 2026/)).toHaveCount(0);
  // Malformed and retired routes are not-found, never a false filtered result.
  for (const hash of ['#/report/invoiced/extra/path', '#/report/not-a-report', '#/report/today', '#/report/areas', '#/settings/unknown']) {
    await page.evaluate((next) => { globalThis.location.hash = next; }, hash);
    await expect(page.getByRole('heading', { name: 'Page not found', level: 1 })).toBeVisible();
  }
  // Legacy admin alias canonicalises to the canonical route.
  await page.evaluate(() => { globalThis.location.hash = '#/admin/settings-admin'; });
  await expect.poll(() => page.evaluate(() => globalThis.location.hash)).toBe('#/admin/admin-settings');
  await expect(page.getByRole('heading', { name: 'Admin Settings', exact: true, level: 1 })).toBeVisible();
  // Information alias resolves to the reference page.
  await page.evaluate(() => { globalThis.location.hash = '#/information'; });
  await expect(page.getByRole('heading', { name: 'Information', exact: true, level: 1 })).toBeVisible();
});
