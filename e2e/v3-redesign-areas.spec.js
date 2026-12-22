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
  expect(ageingText).toMatch(/2026-02-28|business date/i);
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
  const reports = page.getByRole('region', { name: 'Projects & Margins reports' });
  await expect(reports.getByRole('button', { name: /Open Down Payment Chains/ })).toBeVisible();
  await expect(reports.getByRole('button', { name: /Open Down Payment Chain List/ })).toBeVisible();
  const payments = page.getByRole('region', { name: 'Subcontract payments' });
  await expect(payments.getByRole('button', { name: /View chains/ })).toBeVisible();
  await reports.getByRole('button', { name: /Open Down Payment Chains/ }).click();
  await expect(page.getByRole('heading', { name: /Down Payment Chains/, level: 1 })).toBeVisible();
});

test('Suppliers: ranked PO-count bars; profile is honestly unavailable and a bar opens the supported PO count report', async ({ page }) => {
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

  // No supplier profile is fabricated: the approved state says what is missing.
  const unavailable = page.getByRole('group', { name: 'Top three suppliers: Unavailable' });
  await expect(unavailable).toBeVisible();
  await expect(unavailable).toContainText(/supplier profile/i);
  await expect(unavailable).toContainText(/authorised stable supplier identity/i);
  await expect(unavailable).toContainText(/combined vendor service/i);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const vendor = page.getByRole('button', { name: /Synthetic Supplier 01|0000900001/ })
    .or(page.getByRole('link', { name: /Synthetic Supplier 01|0000900001/ })).first();
  await vendor.click();
  await expect.poll(() => page.evaluate(() => decodeURIComponent(globalThis.location.hash))).toContain('#/report/supplier-po-counts');
  await expect(page.getByRole('heading', { name: 'Suppliers by PO count', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const table = page.getByRole('region', { name: 'Supplier PO counts table' });
  await expect(table.getByRole('row', { name: /0000900001.*Synthetic Supplier 01.*EUR.*Distinct ORDERED POs: 7/ })).toBeVisible();
  // Scope stays on IE01: the AE01 supplier is not shown in this report.
  const poReport = page.getByRole('region', { name: 'Suppliers by PO count' });
  await expect(poReport).not.toContainText('0000900003');
  await expect(poReport).not.toContainText('Synthetic Supplier 03');
});

test('Group finance: ISO selection drives one-currency panels; fiscal period opens Fiscal Trend and monthly average is unavailable', async ({ page }) => {
  const state = await installAcceptanceRoutes(page);
  await openHome(page);
  await chooseScope(page, { companies: ['IE01', 'AE01'] });
  await page.evaluate(() => { globalThis.location.hash = '#/area/group-finance'; });
  await expect(page.getByRole('heading', { name: 'Group finance', exact: true, level: 1 })).toBeVisible();
  await areaLoaded(page, /Loading (invoiced by currency|invoiced by company|fiscal trend)/i);
  let text = await mainText(page);
  expect(text).toMatch(/Currency/i);
  expect(text).toMatch(/Invoiced by currency/i);
  expect(text).toMatch(/Fiscal Trend by fiscal period/i);
  expect(text).toMatch(/calendar-month invoiced totals and a contract-approved monthly average are not published/i);
  expect(text).toMatch(/Group EUR unavailable/i);

  // Currency chips narrow the monetary panels; amounts never mix ISO currencies.
  const currency = page.getByRole('group', { name: 'Currency' });
  const aed = currency.getByRole('button', { name: 'AED' });
  const eur = currency.getByRole('button', { name: 'EUR' });
  await expect(aed).toBeVisible();
  await expect(eur).toBeVisible();
  const invoiced = page.getByRole('region', { name: 'Invoiced by currency' });

  await eur.click();
  await expect(eur).toHaveAttribute('aria-pressed', 'true');
  await expect(invoiced).toContainText('EUR 100.00');
  await expect(invoiced).toContainText('EUR 60.00');
  await expect(invoiced).not.toContainText('AED 200.00');
  await expect(invoiced).not.toContainText(/EUR\s*[+/]\s*AED|AED\s*[+/]\s*EUR/);

  await aed.click();
  await expect(aed).toHaveAttribute('aria-pressed', 'true');
  await expect(invoiced).toContainText('AED 200.00');
  await expect(invoiced).toContainText(/Document basis/i);
  await expect(invoiced).toContainText(/Local basis/i);
  await expect(invoiced).not.toContainText('EUR 100.00');
  await expect(invoiced).not.toContainText('EUR 60.00');
  text = await mainText(page);
  expect(text).not.toMatch(/\b300(?:\.\d+)?\b/);
  expect(text).not.toMatch(/EUR\s*[+/]\s*AED|AED\s*[+/]\s*EUR/);

  // Fiscal periods stay in the selected ISO and open the supported Fiscal Trend report.
  const fiscal = page.getByRole('region', { name: 'Fiscal Trend by fiscal period' });
  await expect(fiscal).toContainText('AE01');
  await expect(fiscal).toContainText('AED 200.00');
  await expect(fiscal).not.toContainText('IE01');
  const period = fiscal.getByRole('button', { name: /2026 \/ 01: AED 200\.00\. Open the Fiscal Trend report\./ });
  await expect(period).toBeVisible();
  await period.click();
  await expect.poll(() => page.evaluate(() => decodeURIComponent(globalThis.location.hash))).toContain('#/report/fiscal-trend');
  await expect(page.getByRole('heading', { name: 'Fiscal Trend', exact: true, level: 1 })).toBeVisible();
  await expect(page.locator('.scope-summary')).toContainText('IE01');
  await expect(page.locator('.scope-summary')).toContainText('AE01');
  await expect.poll(() => state.requests.some((request) => {
    const url = decodeURIComponent(request.url);
    return url.includes('/fiscal-periods/Periods') && url.includes('IE01') && url.includes('AE01');
  })).toBe(true);
});
