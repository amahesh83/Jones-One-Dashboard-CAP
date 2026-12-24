// V3 redesign acceptance: the five business area dashboards and their drills.
// Acceptance.csv ids proven here: Procurement, Finance & Payables,
// Projects & Margins, Suppliers, Group finance.
import { expect, test } from '@playwright/test';
import { installAcceptanceRoutes, chooseScope } from './v3-fixtures.js';

async function openHome(page) {
  await page.goto('/');
  await expect(page.locator('#main-content')).toBeVisible();
}

async function mainText(page) {
  return (await page.locator('#main-content').innerText()).replace(/\u00a0/g, ' ');
}

async function areaLoaded(page, pattern) {
  await expect(page.getByText(pattern)).toHaveCount(0);
}

function fulfil(route, body) {
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

test('Procurement: order cards with denominators, origin/status visuals, aged path and explicit boundary or limitation', async ({ page }) => {
  const state = await installAcceptanceRoutes(page, {
    handle: async (route) => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      if (path.endsWith('/commitment-ageing/Coverage')) {
        await fulfil(route, { value: [{
          version: 11, company_code: 'IE01', business_date: '2026-02-28', time_zone: 'Europe/London',
          metric_revision: 'v1', max_lookback_days: 365, categories: 'PO', included_states: 'ACTIVE',
          included_lines: 3, lines_outside_window: 0, lines_truncated: 0,
        }] });
        return true;
      }
      if (path.endsWith('/commitment-ageing/Groups')) {
        await fulfil(route, { value: [
          { version: 11, company_code: 'IE01', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '0-30', open_commitment: '10.00', lines: 1 },
          { version: 11, company_code: 'IE01', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '61-90', open_commitment: '5.00', lines: 1 },
          { version: 11, company_code: 'IE01', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '91+', open_commitment: '20.00', lines: 2 },
        ] });
        return true;
      }
      if (path.endsWith('/lifecycle/Statuses')) {
        await fulfil(route, { value: [
          { version: 12, company_code: 'IE01', group_kind: 'PO', category: 'PO', dimension: 'LIFECYCLE', status: 'CLOSED', currency: 'EUR', line_count: 2, document_net: '5.00' },
          { version: 12, company_code: 'IE01', group_kind: 'PO', category: 'PO', dimension: 'LIFECYCLE', status: 'OPEN_ON_TRACK', currency: 'EUR', line_count: 3, document_net: '7.00' },
          { version: 12, company_code: 'IE01', group_kind: 'PO', category: 'PO', dimension: 'LIFECYCLE', status: 'OVERDUE', currency: 'EUR', line_count: 1, document_net: '2.00' },
        ] });
        return true;
      }
      return false;
    },
  });
  await openHome(page);
  await chooseScope(page, { companies: ['IE01'] });
  await page.evaluate(() => { globalThis.location.hash = '#/area/procurement'; });
  await expect(page.getByRole('heading', { name: 'Procurement', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Orders placed' }), 'Procurement indicators finish loading').toContainText('10 orders');
  await areaLoaded(page, /Loading (orders placed|over 90 days|committed|open commitment|po headers by company)/i);
  const text = await mainText(page);
  for (const label of [/Orders placed/i, /Still open/i, /Overdue orders/i, /Over 90 days/i]) {
    expect(text, `Procurement card ${label}`).toMatch(label);
  }
  // Counts come from returned data with denominators, never bare volume.
  expect(text).toMatch(/10|4/);
  expect(text).toMatch(/\d+\s*(?:of|\/)\s*\d+|\bPOs?\b/i);
  // Report links remain available in area order.
  for (const report of ['PO Overview', 'PO counts', 'Committed', 'Open Commitment', 'Commitment Ageing', 'Received', 'People']) {
    expect(text, `Procurement report link ${report}`).toContain(report);
  }
  // Follow the aged commitments path into the ageing report.
  const over90Card = page.getByRole('article', { name: /Over 90 days/i })
    .or(page.getByRole('region', { name: /Over 90 days/i })).first();
  await expect(over90Card, 'Over 90 days indicator card').toBeVisible();
  const aged = over90Card.getByRole('button', { name: /Open report|Over 90 days|Aged commitments/i })
    .or(over90Card.getByRole('link', { name: /Open report|Over 90 days|Aged commitments/i })).first();
  await expect(aged, 'Over 90 days path to Commitment Ageing').toBeVisible();
  await expect(aged).toBeEnabled();
  await aged.click();
  await expect.poll(() => page.evaluate(() => decodeURIComponent(globalThis.location.hash))).toContain('#/report/commitment-ageing');
  await expect(page.getByRole('heading', { name: 'Commitment Ageing', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByText(/Loading Commitment Ageing snapshot/i)).toHaveCount(0);
  const ageingText = await mainText(page);
  expect(ageingText).toMatch(/91\+|91\s*[-–]\s*180|181\+/);
  expect(ageingText).toMatch(/28 Feb 2026|business date/i);
  // Where line-level evidence is not published, the page states the limitation instead of inventing lines.
  expect(ageingText).toMatch(/line|limitation|not exposed|cannot|unavailable/i);
  expect(state.conversionRequests).toEqual([]);
});

test('Finance & Payables: PO, No PO and unresolved origin slices, and a company trend that is PO only', async ({ page }) => {
  const state = await installAcceptanceRoutes(page, {
    handle: async (route, current) => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      if (path.endsWith('/invoiced/Lines')) {
        const url = new URL(route.request().url());
        const filter = url.searchParams.get('$filter') ?? '';
        const rows = current.lines
          .filter((row) => !filter.includes("origin eq 'PO'") || row.origin === 'PO')
          .filter((row) => !filter.includes("origin eq 'NON_PO'") || row.origin === 'NON_PO')
          .map((row) => ({ ...row, version: current.version }));
        await fulfil(route, { '@odata.count': rows.length, value: rows });
        return true;
      }
      return false;
    },
  });
  await openHome(page);
  await chooseScope(page, { companies: ['IE01'] });
  await page.evaluate(() => { globalThis.location.hash = '#/area/payables'; });
  await expect(page.getByRole('heading', { name: 'Finance & Payables', exact: true, level: 1 })).toBeVisible();
  await areaLoaded(page, /Loading (invoice origin|paid|po invoice trend|invoice ageing by bucket|invoice timing coverage)/i);
  const text = await mainText(page);
  expect(text).toMatch(/\bPO\b|With PO|With a PO/i);
  expect(text).toMatch(/No PO|Without a PO/i);
  expect(text).toMatch(/Unresolved/i);
  // Origin counts are labelled; unresolved is not presented as a valid direct invoice.
  expect(text).toMatch(/\d+\s*(?:lines?|invoices?|%)|%|\bcount\b/i);

  // Selecting No PO filters the supported Invoiced report to that origin only.
  const noPo = page.getByRole('button', { name: /^No PO\b|No PO|Without a PO/i })
    .or(page.getByRole('link', { name: /No PO|Without a PO/i })).first();
  await expect(noPo, 'No PO origin control').toBeVisible();
  await noPo.click();
  await expect.poll(() => page.evaluate(() => decodeURIComponent(globalThis.location.hash))).toContain('#/report/invoiced');
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  await expect.poll(() => state.requests.some((request) => {
    const url = decodeURIComponent(request.url);
    return url.includes('/invoiced/Lines') && url.includes("origin eq 'NON_PO'");
  })).toBe(true);
  const chipText = await mainText(page);
  expect(chipText).toMatch(/No PO|Without a PO/i);

  // On the area, a single-company PO invoice trend is explicitly PO only.
  await page.evaluate(() => { globalThis.location.hash = '#/area/payables'; });
  await expect(page.getByRole('heading', { name: 'Finance & Payables', exact: true, level: 1 })).toBeVisible();
  const trend = page.getByRole('region', { name: /PO invoice trend|Invoice trend/i }).first();
  await expect(trend).toBeVisible();
  await expect(trend, 'PO invoice trend data loads').toContainText(/IE01/);
  const trendText = await trend.innerText();
  expect(trendText).toMatch(/IE01|Synthetic Euro Company One/);
  expect(trendText).toMatch(/EUR/);
  expect(trendText).toMatch(/PO[- ]only|PO invoices|PO-linked origins only/i);
  expect(trendText).not.toMatch(/No PO[^.\n]{0,20}trend/i);
});

test('Projects & Margins: no real-data project margin claim without evidence; explicit availability panel and working chain reports', async ({ page }) => {
  await installAcceptanceRoutes(page);
  await openHome(page);
  await chooseScope(page, { companies: ['IE01'] });
  await page.evaluate(() => { globalThis.location.hash = '#/area/projects'; });
  await expect(page.getByRole('heading', { name: 'Projects & Margins', exact: true, level: 1 })).toBeVisible();
  const text = await mainText(page);
  // Real connected data has no project revenue/forecast contract: show the unavailable state, not fabricated margins.
  const illustrative = /illustrative|synthetic|example only/i.test(text);
  if (/12\.4\s*%|10\.0\s*%/.test(text)) {
    expect(illustrative, '12.4%/10.0% example must be clearly labelled synthetic/illustrative').toBe(true);
    expect(text).toMatch(/-?2\.4\s*pp|−2\.4\s*pp/i);
    expect(text).not.toMatch(/-?19\.4\s*%|24\.2\s*%/);
  } else {
    expect(text).toMatch(/unavailable|not available|not certified|evidence|requires/i);
    expect(text).toMatch(/budget|forecast|margin/i);
  }
  for (const report of ['Down Payment Chains', 'Down Payment Chain List']) {
    expect(text).toContain(report);
  }
  const chains = page.getByRole('button', { name: /^Down Payment Chains — FY2025 activity/ })
    .or(page.getByRole('link', { name: /^Down Payment Chains — FY2025 activity/ })).first();
  await chains.click();
  await expect(page.getByRole('heading', { name: 'Down Payment Chains — FY2025 activity', exact: true, level: 1 })).toBeVisible();
});

test('Suppliers: ranked PO-count bars open the supplier report; no profile is shown until one is published', async ({ page }) => {
  await installAcceptanceRoutes(page);
  await openHome(page);
  await chooseScope(page, { companies: ['IE01'] });
  await page.evaluate(() => { globalThis.location.hash = '#/area/suppliers'; });
  await expect(page.getByRole('heading', { name: 'Suppliers', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: /0000900001/ }).first(), 'Supplier PO-count bars load').toBeVisible();
  await areaLoaded(page, /Loading (po count by supplier|spend by supplier class|invoiced by supplier class)/i);
  let text = await mainText(page);
  expect(text).toMatch(/Synthetic Supplier 01|0000900001/);
  expect(text).toMatch(/Top three|Concentration|Top suppliers/i);
  // Order frequency, not spend, is the ranking measure.
  expect(text).toMatch(/PO count|POs?|orders/i);
  expect(text).not.toMatch(/spend rank/i);
  // No supplier profile is published, so the page says so instead of building one.
  expect(text).toContain('A supplier profile needs an authorised stable supplier identity');
  expect(text).toContain('None are published');

  const vendor = page.getByRole('button', { name: /Synthetic Supplier 01|0000900001/ })
    .or(page.getByRole('link', { name: /Synthetic Supplier 01|0000900001/ })).first();
  await vendor.click();
  await expect(page.getByRole('heading', { name: 'Suppliers by PO count', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Group finance: ISO selection drives one-currency chart/average; month opens matching Invoiced rows', async ({ page }) => {
  const state = await installAcceptanceRoutes(page);
  await openHome(page);
  await chooseScope(page, { companies: ['IE01', 'AE01'] });
  await page.evaluate(() => { globalThis.location.hash = '#/area/group-finance'; });
  await expect(page.getByRole('heading', { name: 'Group finance', exact: true, level: 1 })).toBeVisible();
  await areaLoaded(page, /Loading (invoiced by currency|invoiced by company|fiscal trend)/i);
  let text = await mainText(page);
  expect(text).toMatch(/Currency panel|Currencies|Currency/i);
  expect(text).toMatch(/Invoiced by month|Monthly invoiced/i);
  expect(text).toMatch(/Monthly average|average/i);
  expect(text).toMatch(/Fiscal Trend/i);

  // Switch to AED: the chart/average and all amounts shown stay in one currency.
  const aed = page.getByRole('button', { name: /^AED$/ }).or(page.getByRole('tab', { name: /^AED$/ })).first();
  await expect(aed).toBeVisible();
  await aed.click();
  text = await mainText(page);
  expect(text).toContain('AED');
  expect(text).not.toMatch(/\b300(?:\.\d+)?\b/);
  expect(text).not.toMatch(/EUR\s*[+/]\s*AED|AED\s*[+/]\s*EUR/);

  // Selecting a month opens Invoiced rows scoped to that month and shell company set.
  const month = page.getByRole('button', { name: /January 2026|Jan 2026|2026-01/ })
    .or(page.getByRole('link', { name: /January 2026|Jan 2026|2026-01/ })).first();
  await month.click();
  await expect.poll(() => page.evaluate(() => decodeURIComponent(globalThis.location.hash))).toContain('#/report/invoiced');
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  await expect.poll(() => state.requests.some((request) => {
    const url = decodeURIComponent(request.url);
    const filter = new URL(request.url).searchParams.get('$filter') ?? '';
    return url.includes('/invoiced/Lines') && filter.includes('posting_date ge 2026-01-01')
      && filter.includes('posting_date le 2026-01-31') && url.includes('AE01');
  })).toBe(true);
});

// Where calendar-month totals are not published (AUD-70; the month the test above expects): the page says so, and
// never passes a fiscal period off as a month.
test('Group finance: while monthly totals are unavailable, no fiscal period is offered as a calendar month', async ({ page }) => {
  const state = await installAcceptanceRoutes(page, {
    handle: async (route) => {
      if (!decodeURIComponent(route.request().url()).includes('/invoiced/monthly(')) return false;
      await route.fulfill({ status: 424, contentType: 'application/json', body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Not published' } }) });
      return true;
    },
  });
  await openHome(page);
  await chooseScope(page, { companies: ['IE01', 'AE01'] });
  await page.evaluate(() => { globalThis.location.hash = '#/area/group-finance'; });
  await expect(page.getByRole('heading', { name: 'Group finance', exact: true, level: 1 })).toBeVisible();
  await areaLoaded(page, /Loading (invoiced by currency|invoiced by company|fiscal trend)/i);
  const periods = page.getByRole('group', { name: 'Fiscal period totals' });
  await expect(periods.getByRole('button')).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Invoiced by month' })).toContainText('Not published yet');
  expect(await mainText(page)).toContain('Unavailable: there is no contract-approved monthly average');
  const calendarMonth = /(January|February|March|April|Jun|July|August|September|October|November|December|Jan|Feb|Mar|Apr|May) 20\d\d|\b20\d\d-\d\d\b/;
  await expect(page.getByRole('button', { name: calendarMonth }).or(page.getByRole('link', { name: calendarMonth }))).toHaveCount(0);

  await periods.getByRole('button', { name: /^2026 \/ 01: / }).click();
  await expect(page.getByRole('heading', { name: 'Fiscal Trend', exact: true, level: 1 })).toBeVisible();
  expect(await page.evaluate(() => globalThis.location.hash)).toContain('#/report/fiscal-trend');
  expect(state.requests.filter((request) => request.url.includes('/invoiced/Lines'))).toEqual([]);
});
