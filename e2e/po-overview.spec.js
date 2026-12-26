import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { decodeGroupKey, encodeGroupKey } from '../app/dashboard/po-ageing-key.js';
import { switchTheme } from './theme-readiness.js';

const counts = [
  { version: 7, company_code: 'S001', date_from: '2026-01-01', date_to: '2026-03-31', po_headers: 2, po_lines: 5, company_name: 'Hidden synthetic company' },
  { version: 7, company_code: 'S002', date_from: '2026-01-01', date_to: '2026-03-31', po_headers: 0, po_lines: 0 },
];
const commitment = [
  { version: 11, company_code: 'S001', category: 'PO', basis: 'DOCUMENT', currency: 'EUR', open_commitment: '9007199254740993.125000', line_count: 3 },
  { version: 11, company_code: 'S001', category: 'PO', basis: 'LOCAL', currency: 'GBP', open_commitment: '0.000000', line_count: 1 },
  { version: 11, company_code: 'S002', category: 'NB', basis: 'DOCUMENT', currency: 'JPY', open_commitment: '-12.340000', line_count: 2 },
];
const ageCoverage = [
  { version: 12, company_code: 'S001', business_date: '2026-12-10', time_zone: 'Europe/London', metric_revision: 'open-ageing-v1', max_lookback_days: 730, categories: 'NB, ZB', included_states: 'OPEN', included_lines: 124, lines_outside_window: 5, lines_truncated: true },
  { version: 12, company_code: 'S002', business_date: '2026-12-10', time_zone: 'Europe/London', metric_revision: 'open-ageing-v1', max_lookback_days: 730, categories: 'NB', included_states: 'OPEN', included_lines: 0, lines_outside_window: 0, lines_truncated: false },
];
const ageGroups = [
  { version: 12, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '0-30', open_commitment: '12345678901234567890.123456', lines: 2 },
  { version: 12, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '31-60', open_commitment: '-12.340000', lines: 1 },
  { version: 12, company_code: 'S001', basis: 'LOCAL', currency: 'GBP', category: 'NB', bucket: '61-90', open_commitment: '0.000000', lines: 1 },
  { version: 12, company_code: 'S002', basis: 'DOCUMENT', currency: 'JPY', category: 'NB', bucket: '91+', open_commitment: '7.125000', lines: 3 },
];
const lifecycle = [
  { version: 17, company_code: 'S001', group_kind: 'PO_LINE', category: 'PO', dimension: 'DELIVERY', status: 'PARTIALLY_DELIVERED', currency: 'EUR', line_count: 2, document_net: '-12.345678901' },
  { version: 17, company_code: 'S001', group_kind: 'PAYMENT', category: 'NON_PO', dimension: 'PAYMENT', status: 'REVERSED', currency: 'EUR', line_count: 1, document_net: '0.000000000' },
  { version: 17, company_code: 'S002', group_kind: 'PO_LINE', category: 'NB', dimension: 'INVOICE', status: 'NOT_INVOICED', currency: 'JPY', line_count: 3, document_net: '7.125000000' },
];
const fixtures = { counts, commitment, ageCoverage, ageGroups, lifecycle };
const endpointKeys = {
  'po-counts/Companies': 'counts', 'open-commitment/Groups': 'commitment',
  'commitment-ageing/Coverage': 'ageCoverage', 'commitment-ageing/Groups': 'ageGroups', 'lifecycle/Statuses': 'lifecycle',
};

function deferred() {
  let release; let started;
  return { wait: new Promise((resolve) => { release = resolve; }), started: new Promise((resolve) => { started = resolve; }), release: () => release(), start: () => started() };
}

async function mockServices(page, { data = fixtures, empty = false, onList, onDetail } = {}) {
  const reads = []; const exports = [];
  await page.route(/\/odata\/v4\/(po-counts|open-commitment|commitment-ageing|lifecycle|po-ageing)\//, async (route) => {
    const url = new URL(route.request().url());
    const parts = url.pathname.split('/').filter(Boolean);
    const endpoint = decodeURIComponent(parts.at(-1)).split('(')[0];
    const serviceEndpoint = `${parts.at(-2)}/${endpoint}`;
    if (serviceEndpoint === 'po-ageing/detail') {
      reads.push({ key: 'poAgeingDetail', url: url.href, query: url.searchParams });
      const override = await onDetail?.(url);
      if (override) {
        try {
          return await route.fulfill(override.status
            ? { status: override.status, contentType: 'application/json', body: JSON.stringify(override.json) }
            : { json: override.json ?? override });
        } catch { return; }
      }
      return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({
        error: { code: 'NotFound', message: 'Ageing group not found' },
      }) });
    }
    if (endpoint.startsWith('export')) {
      exports.push({ path: decodeURIComponent(url.pathname), url: url.href });
      return route.fulfill({ status: 200, contentType: 'text/csv', body: 'synthetic export' });
    }
    const key = endpointKeys[serviceEndpoint];
    if (!key) return route.continue();
    reads.push({ key, url: url.href, query: url.searchParams, company: url.searchParams.get('companies') });
    const override = await onList?.(key, url);
    if (override) {
      try {
        return await route.fulfill(override.status
          ? { status: override.status, contentType: 'application/json', body: JSON.stringify(override.json) }
          : { json: override.json ?? override });
      } catch { return; }
    }
    const allRows = empty ? [] : data[key] ?? [];
    const company = url.searchParams.get('companies');
    const scoped = company === 'all' ? allRows : allRows.filter((row) => (company ?? '').split(',').includes(row.company_code));
    const filter = url.searchParams.get('$filter') ?? '';
    const filterCompany = /company_code eq '((?:[^']|'')*)'/.exec(filter)?.[1]?.replaceAll("''", "'") ?? null;
    const filtered = filterCompany ? scoped.filter((row) => row.company_code === filterCompany) : scoped;
    const skip = Number(url.searchParams.get('$skip') ?? 0);
    const top = Number(url.searchParams.get('$top') ?? 200);
    const payload = { value: filtered.slice(skip, skip + top) };
    if (url.searchParams.get('$count') === 'true') payload['@odata.count'] = filtered.length;
    return route.fulfill({ json: payload });
  });
  return { reads, exports };
}

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function openOverview(page, { companies = ['S001'], dates = true } = {}) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/po-overview'; });
  await openScope(page);
  if (!companies.length) await page.getByRole('checkbox', { name: /All companies I can access/ }).check();
  else for (const company of companies) await page.getByRole('checkbox', { name: company, exact: true }).check();
  if (dates) {
    await page.getByLabel('Posted from').fill('2026-01-01');
    await page.getByLabel('Posted to').fill('2026-03-31');
  }
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page.getByRole('region', { name: 'PO Overview' })).toBeVisible();
}

async function openDetails(page) {
  for (const cardName of ['Ordered value', 'PO count coverage', 'Open Commitment', 'Age of open POs', 'Receipt activity', 'Lifecycle statuses']) {
    await page.getByRole('region', { name: cardName }).locator('summary').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('region', { name: cardName }).locator('details')).toHaveAttribute('open', '');
  }
}

test('PO Overview keeps exact service groups separate, scoped, and accessible on mobile', async ({ page }) => {
  const mock = await mockServices(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openOverview(page); await openDetails(page);
  const panel = page.getByRole('region', { name: 'PO Overview' });
  await expect(page.locator('.report-title-definition')).toHaveText(/Purchase-order counts, open commitment, commitment ageing and lifecycle statuses/);
  await expect(panel.getByText('How is this calculated?')).toHaveCount(1);
  await panel.getByText('How is this calculated?').click();
  await expect(panel.getByText('Valuation', { exact: true })).toBeVisible();
  await expect(panel.getByText(/no cross-service total is calculated/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'PO Overview', level: 1, exact: true })).toHaveCount(1);
  await expect(panel.getByText('Synthetic service outputs')).toBeVisible();
  await expect(panel.getByText('Applied company scope: S001', { exact: true })).toBeVisible();
  await expect(panel.getByText(/dashboard date range is not applied.*1 Jan 2026 to 31 Mar 2026.*Each service has its own independent version/)).toBeVisible();
  // The front door leads with ordered value and remaining PO value, before technical coverage counts.
  await expect(panel.getByRole('region', { name: 'Ordered value', exact: true })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Remaining PO value', exact: true })).toBeVisible();
  await expect(panel.locator('[aria-label="PO Overview answer"]').getByText('EUR 9,007,199,254,740,993.13', { exact: true })).toBeVisible();
  await expect(panel.getByText('Settled services (n / 4)')).toBeVisible();
  await expect(panel.getByText(/Companies covered:/)).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Ordered value', exact: true }).getByRole('link', { name: 'Open the Committed report' })).toHaveAttribute('href', '#/report/committed');
  await expect(panel.getByRole('region', { name: 'Receipt activity', exact: true }).getByRole('link', { name: 'Open the Received report' })).toHaveAttribute('href', '#/report/received');
  await expect(panel.getByRole('heading', { name: 'Age of open POs', exact: true })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Age of open POs' }).getByText(/PO document date, not the promised delivery date/).first()).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Age of open POs' }).getByText(/published per-company line list/).first()).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Age of open POs' }).getByRole('button', { name: /View those POs for S001 DOCUMENT EUR PO 0-30/ })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Age of open POs' }).getByRole('button', { name: /View those POs/ })).toHaveCount(3);
  await expect(panel.getByRole('region', { name: 'Age of open POs' }).getByText(/As of 10 Dec 2026/)).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Open Commitment' }).getByText(/As of: latest published snapshot/)).toBeVisible();
  await expect(panel.getByRole('region', { name: 'PO count coverage' }).getByText(/Service coverage: 1 Jan 2026 to 31 Mar 2026 \(publication coverage dates, not an as-of date\)/)).toBeVisible();
  expect(await panel.innerText()).not.toMatch(/overdue/i);
  for (const cardName of ['Ordered value', 'PO count coverage', 'Open Commitment', 'Age of open POs', 'Receipt activity', 'Lifecycle statuses']) {
    const region = panel.getByRole('region', { name: cardName });
    await expect(region.locator('summary')).toContainText('How this is calculated');
    await expect(region.getByText(/^Valuation:/)).toBeVisible();
    await expect(region.getByText(/^Exclusions:/)).toBeVisible();
    await expect(region.getByText(/^Date rule:/)).toBeVisible();
  }
  for (const [cardName, version] of [['PO count coverage', 7], ['Open Commitment', 11], ['Age of open POs', 12], ['Lifecycle statuses', 17]]) {
    await expect(panel.getByRole('region', { name: cardName }).getByText(new RegExp(`^Service version ${version}`))).toBeVisible();
  }
  await expect(panel.getByRole('region', { name: 'PO count coverage' }).getByText('1 company row currently loaded; not a total.')).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Open Commitment' }).getByText('2 commitment groups currently loaded; not a total.')).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Age of open POs' }).getByText(/Coverage: 1 company row currently loaded.*Groups: 3 age groups currently loaded/)).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Lifecycle statuses' }).getByText('2 status groups currently loaded; not a total.')).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*1 Jan 2026.*31 Mar 2026.*exact source 2.*exact source 5/ })).toBeVisible();
  const countsChart = panel.getByRole('figure', { name: /PO Counts company comparison/ });
  await expect(countsChart).toContainText('Applied company scope: S001 · service version 7');
  await expect(countsChart).toContainText('Dashboard dates are not applied');
  await expect(countsChart.getByText('2 documents', { exact: true })).toBeVisible();
  await expect(countsChart.getByText('5 lines', { exact: true })).toBeVisible();
  await expect(panel.getByRole('columnheader', { name: 'Distinct eligible PO documents' })).toBeVisible();
  await expect(panel.getByRole('cell', { name: /9007199254740993\.125000/ })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Open Commitment' }).getByRole('cell', { name: /0\.000000/ })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Age of open POs' }).getByRole('cell', { name: /0\.000000/ })).toBeVisible();
  await expect(panel.getByRole('cell', { name: /12345678901234567890\.123456/ })).toBeVisible();
  await expect(panel.getByRole('cell', { name: /-12\.340000/ })).toBeVisible();
  await expect(panel.getByRole('cell', { name: /0\.000000000/ })).toBeVisible();
  await expect(panel.getByText('PARTIALLY_DELIVERED')).toBeVisible();
  await expect(panel.getByText('REVERSED')).toBeVisible();
  await expect(panel.getByRole('row', { name: /PAYMENT.*Origin: NON_PO.*PAYMENT.*REVERSED.*EUR.*1 invoice/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /PO_LINE.*Category: PO.*DELIVERY.*PARTIALLY_DELIVERED.*EUR.*2 lines/ })).toBeVisible();
  await expect(panel.getByText('Europe/London')).toBeVisible();
  await expect(panel.getByText('open-ageing-v1')).toBeVisible();
  await expect(panel.getByText('Hidden synthetic company')).toHaveCount(0);
  for (const unavailable of ['Ordered summary', 'Received / partial-delivery overview summary', 'GR/IR', 'Invoice not paid', 'After-the-fact POs']) await expect(panel.getByText(unavailable, { exact: true })).toBeVisible();
  await expect(panel.getByText(/Received events are available separately/i)).toBeVisible();
  await expect(panel.getByText(/independent statuses, not a stage funnel/)).toBeVisible();
  await expect(panel.getByRole('heading', { name: /funnel/i })).toHaveCount(0);

  const overviewReads = mock.reads.filter((read) => read.query.get('$top') === '200');
  for (const read of overviewReads) {
    expect(read.company).toBe('S001');
    expect(read.query.has('$filter')).toBe(false);
    expect(read.query.has('date_from')).toBe(false); expect(read.query.has('date_to')).toBe(false);
    expect(read.query.get('$select')).not.toContain('company_name');
    expect(Number(read.query.get('$top'))).toBe(200);
  }
  expect(overviewReads.find((read) => read.key === 'counts').query.get('expected_version')).toBeNull();
  expect(overviewReads.find((read) => read.key === 'commitment').query.get('expected_version')).toBeNull();
  expect(overviewReads.find((read) => read.key === 'ageCoverage').query.get('expected_version')).toBeNull();
  expect(overviewReads.find((read) => read.key === 'ageGroups').query.get('expected_version')).toBe('12');
  expect(overviewReads.find((read) => read.key === 'lifecycle').query.get('expected_version')).toBeNull();

  const ageingRegion = panel.getByRole('region', { name: 'Age of open POs' });
  const expandGroup = ageingRegion.getByRole('button', { name: 'Expand group S001 DOCUMENT EUR PO 0-30' });
  await expandGroup.focus();
  await page.keyboard.press('Enter');
  const groupFacts = ageingRegion.locator('.po-overview-age-facts p').first();
  await expect(groupFacts).toContainText('EUR 12,345,678,901,234,567,890.12');
  await expect(groupFacts).toContainText('2 lines');
  await expect(groupFacts).not.toContainText('12345678901234567890.123456 EUR');
  await expect(groupFacts.locator('.report-number').first()).toHaveAttribute('title', /exact source 2/);
  await expect(groupFacts.locator('.report-number').last()).toHaveAttribute('title', /exact source 12345678901234567890\.123456/);
  await expect(ageingRegion.getByRole('button', { name: 'Collapse group S001 DOCUMENT EUR PO 0-30' })).toHaveAttribute('aria-expanded', 'true');
  await ageingRegion.getByRole('button', { name: 'Collapse group S001 DOCUMENT EUR PO 0-30' }).focus();
  await page.keyboard.press('Enter');

  await page.addScriptTag({ content: axe.source });
  const violations = async () => panel.evaluate(async (el) => (await axe.run(el)).violations.map(({ id }) => id));
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') {
      await switchTheme(page, 'dark');
    }
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      expect(await countsChart.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      for (const label of ['PO count coverage by company', 'Open Commitment groups by company and currency', 'Commitment Ageing coverage', 'Commitment Ageing groups', 'Independent Lifecycle status groups']) {
        const table = panel.getByRole('region', { name: label });
        expect(await table.evaluate((el) => el.scrollWidth)).toBeGreaterThan(await table.evaluate((el) => el.clientWidth));
        await table.focus(); await table.press('ArrowRight');
        expect(await table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
        await table.evaluate((el) => { el.scrollLeft = 0; });
      }
      expect(await violations(), `${theme} at ${width}px`).toEqual([]);
      await page.evaluate(() => globalThis.scrollTo(0, 0));
      await page.screenshot({ path: `test-results/po-overview-${width}-${theme}.png`, fullPage: true });
    }
  }
});

// The CI machines fall back to a wider font than Windows does, so a control that
// only just fits there is pushed past the panel here (first seen in CI).
test('PO Overview fits a 320px phone with a wider fallback font', async ({ page }) => {
  await mockServices(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await openOverview(page); await openDetails(page);
  await page.addStyleTag({ content: '*{font-family:Verdana,"DejaVu Sans",sans-serif !important}' });
  const panel = page.getByRole('region', { name: 'PO Overview' });
  await expect.poll(() => panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  // A wrapped link grows with its text instead of keeping a button's height.
  const links = panel.locator('.report-frame-explore-item');
  await expect(links).not.toHaveCount(0);
  expect(await links.evaluateAll((items) => items.filter((item) => item.scrollHeight > item.clientHeight).length)).toBe(0);
});

test('PO Counts chart keeps zero distinct from a small positive value and matches the exact table', async ({ page }) => {
  const data = { ...fixtures, counts: [
    { ...counts[0], po_headers: 2000000, po_lines: 0 },
    { ...counts[1], po_headers: 1, po_lines: 20000000 },
  ] };
  await mockServices(page, { data });
  await openOverview(page, { companies: ['S001', 'S002'], dates: false }); await openDetails(page);
  const card = page.getByRole('region', { name: 'PO count coverage' });
  const chart = page.getByRole('figure', { name: /PO Counts company comparison/ });
  const documents = chart.getByRole('region', { name: 'Distinct eligible PO documents chart' });
  const lines = chart.getByRole('region', { name: 'Eligible PO lines chart' });
  await expect(documents.getByText('1 document', { exact: true })).toBeVisible();
  await expect(lines.getByText('0 lines', { exact: true })).toBeVisible();
  await expect(card.getByRole('row', { name: /S001.*1 Jan 2026.*31 Mar 2026.*2,000,000.*exact source 0$/ })).toBeVisible();
  await expect(card.getByRole('row', { name: /S002.*1 Jan 2026.*31 Mar 2026.*exact source 1.*exact source 20000000$/ })).toBeVisible();
  const smallPositive = documents.locator('li').filter({ hasText: 'S002' }).locator('.po-count-chart-track span');
  expect(await smallPositive.evaluate((el) => globalThis.getComputedStyle(el).minWidth)).toBe('1px');
  const zero = lines.locator('li').filter({ hasText: 'S001' }).locator('.po-count-chart-track span');
  expect(await zero.getAttribute('style')).toContain('width: 0%');
  expect(await zero.evaluate((el) => globalThis.getComputedStyle(el).minWidth)).toBe('0px');
});

test('bounded first pages and shared paging load later only on demand and pin each service version', async ({ page }) => {
  const padded = (value) => String(value).padStart(3, '0');
  const data = {
    counts: Array.from({ length: 200 }, (_, i) => ({ version: 7, company_code: `A${padded(i)}`, date_from: '2026-01-01', date_to: '2026-03-31', po_headers: 1, po_lines: 1 })),
    commitment: Array.from({ length: 201 }, (_, i) => ({ version: 11, company_code: 'S001', category: `CAT${padded(i)}`, basis: 'DOCUMENT', currency: 'EUR', open_commitment: `${i}.000000`, line_count: 1 })),
    ageCoverage: Array.from({ length: 201 }, (_, i) => ({ version: 12, company_code: i < 200 ? `A${padded(i)}` : 'S001', business_date: '2026-12-10', time_zone: 'Europe/London', metric_revision: 'open-ageing-v1', max_lookback_days: 730, categories: 'PO', included_states: 'OPEN', included_lines: i, lines_outside_window: 0, lines_truncated: false })),
    ageGroups: Array.from({ length: 201 }, (_, i) => ({ version: 12, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: `CAT${padded(i)}`, bucket: '0-30', open_commitment: `${i}.000000`, lines: 1 })),
    lifecycle: Array.from({ length: 201 }, (_, i) => ({ version: 17, company_code: 'S001', group_kind: 'PO_LINE', category: `CAT${padded(i)}`, dimension: 'DELIVERY', status: 'DELIVERED', currency: 'EUR', line_count: 1, document_net: `${i}.000000000` })),
  };
  const mock = await mockServices(page, { data });
  await openOverview(page, { companies: [], dates: false }); await openDetails(page);
  const countsChart = page.getByRole('figure', { name: /PO Counts company comparison/ });
  await expect(countsChart).toContainText('first 8 of 200 company rows currently loaded');
  await expect(countsChart).toContainText('sorted and paged on the server');
  await expect(countsChart).toContainText('whether another page exists is unknown until requested');
  await expect(countsChart.getByRole('listitem')).toHaveCount(16);
  // Shared tables show a bounded server page with the truthful @odata.count total.
  const tableRows = {
    counts: page.getByRole('region', { name: 'Company count rows' }),
    commitment: page.getByRole('region', { name: 'Commitment group rows' }),
    ageing: page.getByRole('region', { name: 'Ageing coverage rows' }),
    lifecycle: page.getByRole('region', { name: 'Lifecycle status rows' }),
  };
  await expect(tableRows.counts.getByText('Showing 1–50 of 200 rows')).toBeVisible();
  await expect(tableRows.commitment.getByText('Showing 1–50 of 201 rows')).toBeVisible();
  await expect(tableRows.ageing.getByText('Showing 1–50 of 201 rows')).toBeVisible();
  await expect(tableRows.lifecycle.getByText('Showing 1–50 of 201 rows')).toBeVisible();
  // Later rows load only on demand, each pinned to its own service version.
  await page.getByRole('tab', { name: 'Rows' }).click();
  const endpoints = {
    counts: 'po-counts/Companies',
    commitment: 'open-commitment/Groups',
    ageing: 'commitment-ageing/Coverage',
    lifecycle: 'lifecycle/Statuses',
  };
  for (const [name, version, total] of [
    ['counts', '7', '200'], ['commitment', '11', '201'], ['ageing', '12', '201'], ['lifecycle', '17', '201'],
  ]) {
    const table = tableRows[name];
    await expect(table.getByText(`Showing 1–50 of ${total} rows`)).toBeVisible();
    const nextPage = page.waitForResponse((response) => response.url().includes(`/${endpoints[name]}?`)
      && new URL(response.url()).searchParams.get('$skip') === '50');
    await table.getByRole('button', { name: 'Next page' }).click();
    const next = new URL((await nextPage).url());
    expect(next.searchParams.get('$top')).toBe('50');
    expect(next.searchParams.get('$skip')).toBe('50');
    expect(next.searchParams.get('$count')).toBe('true');
    expect(next.searchParams.get('expected_version')).toBe(version);
    await expect(table.getByText(`Showing 51–100 of ${total} rows`)).toBeVisible();
  }
  // Ageing groups keep their bounded first page and load more on demand at the same snapshot version.
  await page.getByRole('region', { name: 'Age of open POs' }).getByRole('button', { name: 'More groups', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Age of open POs' }).getByText(/Coverage: 200 company rows currently loaded.*Groups: 201 age groups currently loaded/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'PO count coverage' }).getByText('200 company rows currently loaded; not a total.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Open Commitment' }).getByText('200 commitment groups currently loaded; not a total.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Lifecycle statuses' }).getByText('200 status groups currently loaded; not a total.')).toBeVisible();
  const nextPages = mock.reads.filter((read) => read.query.get('$top') === '200' && Number(read.query.get('$skip')) === 200);
  expect(nextPages).toHaveLength(1);
  const nextGroups = nextPages[0];
  expect(nextGroups.key).toBe('ageGroups');
  expect(nextGroups.query.get('$top')).toBe('200');
  expect(nextGroups.query.get('expected_version')).toBe('12');
  expect(mock.reads.filter((read) => read.query.get('$top') === '200' && Number(read.query.get('$skip')) === 0)).toHaveLength(5);
});

test('all supported CSV and Excel exports use their selected scope and displayed service version', async ({ page }) => {
  const mock = await mockServices(page);
  await openOverview(page); await openDetails(page);
  // Exports live only on the Exports tab, not in the Overview cards.
  await expect(page.getByRole('button', { name: 'Export PO count coverage CSV' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(page.getByRole('tab', { name: 'Exports' })).toHaveAttribute('aria-selected', 'true');
  const exports = [
    ['Export PO count coverage', 7],
    ['Export Open Commitment groups', 11],
    ['Export Commitment Ageing Coverage', 12],
    ['Export Commitment Ageing Groups', 12],
    ['Export Lifecycle status groups', 17],
  ];
  for (const [datasetName, version] of exports) {
    for (const [label, format] of [['CSV', 'csv'], ['Excel', 'xlsx']]) {
      const download = page.waitForEvent('download'); await page.getByRole('button', { name: `${datasetName} ${label}`, exact: true }).click();
      expect((await download).suggestedFilename()).toContain(`_v${version}.${format}`);
    }
  }
  expect(mock.exports).toHaveLength(10);
  for (const { path, url } of mock.exports) {
    expect(path).toMatch(/\/export(?:Companies|Groups|Coverage|Statuses)\(/);
    expect(path).toContain("companies='S001'"); expect(path).toContain('expected_version=');
    expect(url).toMatch(/format='(?:csv|xlsx)'/);
    expect(url).not.toMatch(/date_from|date_to/);
  }
  for (const [functionName, version] of [['exportCompanies', '7'], ['exportGroups', '11'], ['exportCoverage', '12'], ['exportGroups', '12'], ['exportStatuses', '17']]) {
    const matching = mock.exports.filter(({ path }) => path.includes(`/${functionName}(`) && path.includes(`expected_version=${version}`));
    expect(matching).toHaveLength(2);
    expect(new Set(matching.map(({ path }) => path.match(/format='(csv|xlsx)'/)?.[1]))).toEqual(new Set(['csv', 'xlsx']));
  }
});

test('a scope change while an export body is pending prevents a stale download', async ({ page }) => {
  await page.addInitScript(() => {
    const originalBlob = globalThis.Response.prototype.blob;
    let release; let started; let finished;
    globalThis.poExportBlobWait = new Promise((resolve) => { started = resolve; });
    globalThis.poExportBlobDone = new Promise((resolve) => { finished = resolve; });
    globalThis.poExportBlobRelease = () => release?.();
    const gate = new Promise((resolve) => { release = resolve; });
    globalThis.Response.prototype.blob = function (...args) {
      if (!this.url.includes('/exportCompanies(')) return originalBlob.apply(this, args);
      started();
      return gate.then(() => originalBlob.apply(this, args)).finally(() => finished());
    };
  });
  await mockServices(page); await openOverview(page); await openDetails(page);
  let downloads = 0; page.on('download', () => { downloads += 1; });
  await page.getByRole('tab', { name: 'Exports' }).click();
  await page.getByRole('button', { name: 'Export PO count coverage CSV', exact: true }).click();
  await page.evaluate(() => globalThis.poExportBlobWait);
  await page.getByRole('button', { name: /S001/ }).first().click();
  await page.getByRole('checkbox', { name: 'S001', exact: true }).uncheck();
  await page.getByRole('checkbox', { name: 'S002', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
  const panel = page.getByRole('region', { name: 'PO Overview' });
  await expect(panel.getByText('Applied company scope: S002', { exact: true })).toBeVisible();
  await page.evaluate(() => globalThis.poExportBlobRelease());
  await page.evaluate(() => globalThis.poExportBlobDone);
  await page.waitForTimeout(200);
  expect(downloads).toBe(0);
});

test('service sections expose loading and retryable error states independently', async ({ page }) => {
  const pending = deferred(); let countCalls = 0; let lifecycleCalls = 0;
  await mockServices(page, { onList: async (key, url) => {
    if (key === 'counts' && url.searchParams.get('$top') === '200' && countCalls++ === 0) { pending.start(); await pending.wait; return { json: { value: [counts[0]] } }; }
    if (key === 'lifecycle' && lifecycleCalls++ === 0) return { status: 503, json: { error: { message: 'Synthetic service failure' } } };
    return null;
  } });
  await openOverview(page);
  const panel = page.getByRole('region', { name: 'PO Overview' });
  const countsCard = panel.getByRole('region', { name: 'PO count coverage' });
  const lifecycleCard = panel.getByRole('region', { name: 'Lifecycle statuses' });
  await pending.started;
  await expect(countsCard.locator('.report-state-panel[data-state="loading"]')).toBeVisible();
  await expect(lifecycleCard.getByRole('alert')).toContainText('Synthetic service failure');
  await expect(panel.getByRole('region', { name: 'Open Commitment' }).getByText('Service version 11')).toBeVisible();
  pending.release(); await expect(countsCard.getByText(/^Service version 7 · first page/)).toBeVisible();
  await lifecycleCard.getByRole('alert').getByRole('button', { name: 'Retry report' }).click();
  await expect(lifecycleCard.getByText('Service version 17')).toBeVisible();
});

test('empty service responses keep publication and amounts unknown and disable exports', async ({ page }) => {
  await mockServices(page, { empty: true }); await openOverview(page); await openDetails(page);
  const panel = page.getByRole('region', { name: 'PO Overview' });
  await expect(panel.getByText(/No row version returned/)).toHaveCount(4);
  await expect(panel.getByText(/empty result does not mean zero/)).toHaveCount(5);
  await expect(panel.getByText(/No matching rows were returned for this scope/)).toHaveCount(4);
  await expect(panel.getByText(/dashboard date range does not narrow these rows/)).toHaveCount(4);
  await expect(panel.getByText(/narrowing or widening the dashboard date range will not change it/)).toBeVisible();
  await expect(panel.getByRole('region', { name: 'PO count coverage' }).getByText(/Service coverage: no coverage dates returned \(no as-of date is returned\)/)).toBeVisible();
  await expect(panel.getByRole('button', { name: 'CSV' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Excel' })).toHaveCount(0);
  await expect(panel.getByText('$0')).toHaveCount(0);
  const countsChart = panel.getByRole('figure', { name: /PO Counts company comparison/ });
  await expect(countsChart).toContainText('service version unknown');
  await expect(countsChart).not.toContainText('service version null');
  await expect(countsChart).toContainText('No company rows returned. Chart values remain unknown');
  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByRole('button', { name: 'CSV' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Excel' })).toHaveCount(0);
  await expect(panel.getByText(/no version-pinned export is available/)).toHaveCount(4);
});

test('empty states distinguish not published from no matching rows and mark upcoming measures', async ({ page }) => {
  await mockServices(page, { onList: async (key) => ['commitment', 'lifecycle'].includes(key)
    ? { status: 424, json: { error: { code: 'SourceNotPublished', message: 'Not loaded yet' } } } : null });
  await openOverview(page);
  const panel = page.getByRole('region', { name: 'PO Overview' });
  await expect(panel.getByText('Open commitment is not published for this scope.')).toBeVisible();
  const lifecycle = panel.getByRole('region', { name: 'Lifecycle statuses' });
  await expect(lifecycle.getByText('Not published for this selection', { exact: true })).toBeVisible();
  await expect(lifecycle.getByText(/SourceNotPublished/)).toHaveCount(0);
  await expect(lifecycle).not.toContainText('Not loaded yet');
  // Independent services keep their own versions and values while two are unpublished.
  await expect(panel.getByRole('region', { name: 'PO count coverage' }).getByText(/^Service version 7/)).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Age of open POs' }).getByText(/^Service version 12/)).toBeVisible();
  await expect(panel.getByText('Upcoming', { exact: true })).toHaveCount(5);
});

test('409 on a later page withholds the table rows and keeps the pinned version and exports', async ({ page }) => {
  const many = Array.from({ length: 200 }, (_, i) => ({ ...commitment[0], category: `CAT${String(i).padStart(3, '0')}` }));
  const mock = await mockServices(page, { data: { ...fixtures, commitment: many }, onList: async (key, url) => key === 'commitment' && url.searchParams.get('$skip') === '50'
    ? { status: 409, json: { error: { code: 'VersionChanged', message: 'Synthetic version changed' } } } : null });
  await openOverview(page);
  const card = page.getByRole('region', { name: 'Open Commitment' });
  await page.getByRole('tab', { name: 'Rows' }).click();
  const table = page.getByRole('region', { name: 'Commitment group rows' });
  await expect(table.getByText('Showing 1–50 of 200 rows')).toBeVisible();
  await table.getByRole('button', { name: 'Next page' }).click();
  await expect(table.getByRole('alert')).toContainText('The data has changed since this view was loaded. Refresh to load the latest version.');
  await expect(table.getByRole('cell', { name: /S001/ })).toHaveCount(0);
  await expect(table.getByText(/Showing /)).toHaveCount(0);
  await expect(card.getByText(/^Service version 11 · first page/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'PO count coverage' }).getByText(/^Service version 7 · first page/)).toBeVisible();
  await page.getByRole('tab', { name: 'Exports' }).click();
  const exportSection = page.getByRole('region', { name: 'Open Commitment groups exports' });
  await expect(exportSection.getByText('Service version 11')).toBeVisible();
  await expect(exportSection.getByRole('button', { name: 'Export Open Commitment groups CSV', exact: true })).toBeVisible();
  const later = mock.reads.find((read) => read.key === 'commitment' && read.query.get('$skip') === '50');
  expect(later.query.get('expected_version')).toBe('11');
  expect(later.query.get('$count')).toBe('true');
});

test('changing company scope aborts a pending request and shows only the new scope', async ({ page }) => {
  await page.addInitScript(() => {
    globalThis.poOverviewAborted = [];
    const nativeFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = (input, options) => {
      if (typeof input === 'string' && input.includes('open-commitment/Groups?companies=S001') && new URL(input, globalThis.location.href).searchParams.get('$top') === '200') {
        options?.signal?.addEventListener('abort', () => globalThis.poOverviewAborted.push(input), { once: true });
      }
      return nativeFetch(input, options);
    };
  });
  const pending = deferred();
  const mock = await mockServices(page, { onList: async (key, url) => {
    if (key === 'commitment' && url.searchParams.get('companies') === 'S001') {
      pending.start(); await pending.wait; return { value: [commitment[0]] };
    }
    return null;
  } });
  await openOverview(page, { dates: false }); await pending.started;
  await page.getByRole('button', { name: /S001/ }).first().click();
  await page.getByRole('checkbox', { name: 'S001', exact: true }).uncheck();
  await page.getByRole('checkbox', { name: 'S002', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
  const panel = page.getByRole('region', { name: 'PO Overview' });
  await expect(panel.getByText('Applied company scope: S002', { exact: true })).toBeVisible();
  const commitmentCard = panel.getByRole('region', { name: 'Open Commitment' });
  await expect(commitmentCard.getByText('Service version 11')).toBeVisible();
  await commitmentCard.locator('summary').click();
  await expect(commitmentCard.getByRole('region', { name: 'Open Commitment groups by company and currency' }).getByRole('row', { name: /S002.*NB.*DOCUMENT.*JPY.*-12\.340000.*2$/ })).toBeVisible();
  await expect.poll(() => page.evaluate(() => globalThis.poOverviewAborted.length)).toBe(1);
  expect(mock.reads.some((read) => read.key === 'commitment' && read.company === 'S001')).toBe(true);
  expect(mock.reads.some((read) => read.key === 'commitment' && read.company === 'S002')).toBe(true);
  pending.release();
});

test('tabs keep exports separate and a company slice filters every service on the server', async ({ page }) => {
  const mock = await mockServices(page);
  await openOverview(page); await openDetails(page);
  const panel = page.getByRole('region', { name: 'PO Overview' });
  await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('button', { name: 'Export PO count coverage CSV' })).toHaveCount(0);
  await expect(panel.getByRole('region', { name: 'PO count coverage' }).getByText(/Service version 7/)).toBeVisible();

  const slicedResponse = page.waitForResponse((response) => {
    try {
      return new URL(response.url()).searchParams.get('$filter')?.includes("company_code eq 'S001'");
    } catch { return false; }
  });
  await panel
    .getByRole('button', { name: /S001 2 documents, Distinct eligible PO documents/ }).click();
  expect(new URL((await slicedResponse).url()).searchParams.get('$filter')).toContain("company_code eq 'S001'");
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();
  await expect.poll(() => [...new Set(mock.reads
    .filter((read) => read.query.get('$filter')?.includes("company_code eq 'S001'"))
    .map((read) => read.key))].sort()).toEqual(['ageCoverage', 'ageGroups', 'commitment', 'counts', 'lifecycle']);
  // Every service's table re-queries the server with the slice filter, pinned to its own metadata version.
  for (const [key, version] of [['counts', '7'], ['commitment', '11'], ['ageCoverage', '12'], ['lifecycle', '17']]) {
    const filtered = mock.reads.find((read) => read.key === key
      && read.query.get('$count') === 'true' && read.query.get('$filter')?.includes("company_code eq 'S001'"));
    expect(filtered.query.get('expected_version')).toBe(version);
  }
  // On Rows the tables are in full without opening each card's details, and
  // each service keeps its own version label.
  for (const [cardName, version] of [['PO count coverage', 7], ['Open Commitment', 11], ['Age of open POs', 12], ['Lifecycle statuses', 17]]) {
    await expect(panel.getByRole('region', { name: cardName }).getByText(new RegExp(`^Service version ${version}`))).toBeVisible();
  }
  await expect(panel.getByRole('cell', { name: /9007199254740993\.125000/ })).toBeVisible();

  const clearedResponse = page.waitForResponse((response) => {
    try {
      const url = new URL(response.url());
      return url.pathname.includes('/po-counts/Companies') && !url.searchParams.has('$filter');
    } catch { return false; }
  });
  await page.getByRole('button', { name: 'Clear slice filter' }).click();
  expect(new URL((await clearedResponse).url()).searchParams.has('$filter')).toBe(false);
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(page.getByRole('tab', { name: 'Exports' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('button', { name: 'Export PO count coverage CSV' })).toBeVisible();
  await expect(panel.getByText(/Service version 7/)).toBeVisible();
});

const DETAIL_LINE = {
  document_key: '4500000099',
  line_key: '00010',
  document_date: '2026-01-05',
  age_days: 41,
  open_document: '-12.340000',
  currency_document: 'EUR',
  open_local: '-10.120000',
  currency_local: 'GBP',
};

function detailForGroup(group) {
  const coverage = ageCoverage.find((row) => row.company_code === group.company_code) ?? ageCoverage[0];
  return {
    version: group.version,
    as_of: coverage.business_date,
    company_code: group.company_code,
    basis: group.basis,
    currency: group.currency,
    category: group.category,
    bucket: group.bucket,
    open_commitment: '-12.340000',
    lines: 1,
    total_lines: 1,
    truncated: false,
    coverage: {
      business_date: coverage.business_date,
      time_zone: coverage.time_zone,
      metric_revision: coverage.metric_revision,
      max_lookback_days: coverage.max_lookback_days,
      categories: coverage.categories,
      included_states: coverage.included_states,
      included_lines: coverage.included_lines,
      lines_outside_window: coverage.lines_outside_window,
      lines_truncated: coverage.lines_truncated,
    },
    rows: [DETAIL_LINE],
  };
}

function detailRequest(url) {
  const decoded = decodeURIComponent(url.pathname);
  const match = /\/po-ageing\/detail\(companies='([^']*)',group='([A-Za-z0-9_-]+)',expected_version=(\d+)(?:,skip=(\d+),top=(\d+))?\)/.exec(decoded);
  if (!match) return null;
  return {
    companies: match[1],
    key: match[2],
    group: decodeGroupKey(match[2]),
    expectedVersion: Number(match[3]),
    skip: match[4] === undefined ? 0 : Number(match[4]),
    top: match[5] === undefined ? 50 : Number(match[5]),
  };
}

test('ageing group journey: View those POs opens the detail route and Back restores list state', async ({ page }) => {
  const manyGroups = Array.from({ length: 30 }, (_, i) => ({
    version: 12, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO',
    bucket: `B${String(i).padStart(2, '0')}`, open_commitment: `${i}.000000`, lines: 1,
  }));
  const mock = await mockServices(page, {
    data: { ...fixtures, ageGroups: manyGroups },
    onDetail: (url) => {
      const request = detailRequest(url);
      return request?.group ? { json: detailForGroup(request.group) } : null;
    },
  });
  await openOverview(page);
  const panel = page.getByRole('region', { name: 'PO Overview' });
  // Put a company filter on the list through the existing chart slice.
  await panel
    .getByRole('button', { name: /S001 2 documents, Distinct eligible PO documents/ }).click();
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.report-frame-slice-chip')).toContainText('Company S001');

  const ageing = page.getByRole('region', { name: 'Age of open POs' });
  await expect(ageing.getByLabel('Sort age groups')).toHaveValue('open_commitment');
  await expect(ageing.getByRole('option', { name: 'Open commitment: highest first' })).toBeAttached();
  await ageing.getByLabel('Sort age groups').selectOption('bucket');
  await ageing.getByRole('group', { name: 'Age group pages' }).getByRole('button', { name: 'Next page' }).click();
  await expect(ageing.getByText('Page 2 of 2')).toBeVisible();
  const expand = ageing.getByRole('button', { name: 'Expand group S001 DOCUMENT EUR PO B25' });
  await expand.click();
  const collapse = ageing.getByRole('button', { name: 'Collapse group S001 DOCUMENT EUR PO B25' });
  await expect(collapse).toHaveAttribute('aria-expanded', 'true');
  await expect(ageing.getByText(/Group facts:/)).toBeVisible();

  const viewButton = ageing.getByRole('button', { name: 'View those POs for S001 DOCUMENT EUR PO B25' });
  await viewButton.scrollIntoViewIfNeeded();
  await viewButton.focus();
  const scrollBefore = await page.evaluate(() => globalThis.scrollY);
  expect(scrollBefore).toBeGreaterThan(0);
  await viewButton.click();

  const detail = page.getByRole('region', { name: 'PO ageing detail' });
  await expect(detail).toBeVisible();
  await expect(detail.getByRole('heading', { name: 'Ageing lines for S001 · DOCUMENT · EUR · PO · B25' })).toBeVisible();
  await expect(detail.getByRole('region', { name: 'Group facts' })).toContainText('12');
  await expect(detail.getByRole('region', { name: 'Group facts' })).toContainText('10 Dec 2026');
  await expect(detail.getByRole('region', { name: 'Snapshot coverage' })).toContainText('10 Dec 2026');
  await expect(detail.getByRole('region', { name: 'Snapshot coverage' })).toContainText('open-ageing-v1');
  const lines = detail.getByRole('region', { name: 'Ageing line list' });
  await expect(lines.getByRole('cell', { name: '4500000099', exact: true })).toBeVisible();
  await expect(lines.getByRole('cell', { name: '00010', exact: true })).toBeVisible();
  await expect(lines.getByRole('cell', { name: /-12\.340000/ })).toBeVisible();
  await expect(lines.getByRole('cell', { name: /-10\.120000/ })).toBeVisible();

  const saved = await page.evaluate(() => {
    const storage = globalThis.sessionStorage;
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key?.startsWith('jod-po-overview-age-list:')) return JSON.parse(storage.getItem(key));
    }
    return null;
  });
  expect(saved).toMatchObject({
    tab: 'rows',
    filters: { company_code: 'S001', label: 'Company S001' },
    sort: 'bucket',
    page: 1,
  });
  expect(saved.expandedGroup).toBeTruthy();
  expect(saved.focusTarget).toMatch(/^po-age-view:/);
  expect(saved.scroll).toBeGreaterThan(0);

  const decodedHash = decodeURIComponent(await page.evaluate(() => globalThis.location.hash));
  const sliceParam = (decodedHash.split('?')[1] ?? '').split('&').find((pair) => pair.startsWith('slice='));
  expect(sliceParam).toBeTruthy();
  const sliceParts = Object.fromEntries(sliceParam.slice('slice='.length).split(';').map((pair) => {
    const at = pair.indexOf('=');
    return [pair.slice(0, at), pair.slice(at + 1)];
  }));
  expect(sliceParts.company).toBe('S001');
  expect(sliceParts.ageGroup).toMatch(/^[A-Za-z0-9_-]+$/);
  expect(decodeGroupKey(sliceParts.ageGroup)).toEqual({
    measure: 'commitment-ageing', company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR',
    category: 'PO', bucket: 'B25', version: 12,
  });
  expect(decodedHash).not.toContain('4500000099');
  expect(decodedHash).not.toMatch(/document_key|line_key/);

  await detail.getByRole('button', { name: 'Back to list' }).click();
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.report-frame-slice-chip')).toContainText('Company S001');
  const restored = page.getByRole('region', { name: 'Age of open POs' });
  await expect(restored.getByLabel('Sort age groups')).toHaveValue('bucket');
  await expect(restored.getByText('Page 2 of 2')).toBeVisible();
  await expect(restored.getByText(/Group facts:/)).toBeVisible();
  await expect(restored.getByRole('button', { name: 'Collapse group S001 DOCUMENT EUR PO B25' })).toHaveAttribute('aria-expanded', 'true');
  const restoredView = restored.getByRole('button', { name: 'View those POs for S001 DOCUMENT EUR PO B25' });
  await expect(restoredView).toBeFocused();
  await expect.poll(() => page.evaluate(() => globalThis.scrollY)).toBe(saved.scroll);
  expect(decodeURIComponent(await page.evaluate(() => globalThis.location.hash))).not.toContain('ageGroup=');
  expect(mock.reads.some((read) => read.key === 'poAgeingDetail')).toBe(true);
});

test('browser Back from ageing detail restores filters, expanded group, sort, page, scroll and focus', async ({ page }) => {
  const manyGroups = Array.from({ length: 30 }, (_, i) => ({
    version: 12, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO',
    bucket: `B${String(i).padStart(2, '0')}`, open_commitment: `${i}.000000`, lines: 1,
  }));
  const mock = await mockServices(page, {
    data: { ...fixtures, ageGroups: manyGroups },
    onDetail: (url) => {
      const request = detailRequest(url);
      return request?.group ? { json: detailForGroup(request.group) } : null;
    },
  });
  await openOverview(page);
  const panel = page.getByRole('region', { name: 'PO Overview' });
  await panel
    .getByRole('button', { name: /S001 2 documents, Distinct eligible PO documents/ }).click();
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.report-frame-slice-chip')).toContainText('Company S001');

  const ageing = page.getByRole('region', { name: 'Age of open POs' });
  await expect(ageing.getByLabel('Sort age groups')).toHaveValue('open_commitment');
  await expect(ageing.getByRole('option', { name: 'Open commitment: highest first' })).toBeAttached();
  await ageing.getByLabel('Sort age groups').selectOption('bucket');
  await ageing.getByRole('group', { name: 'Age group pages' }).getByRole('button', { name: 'Next page' }).click();
  await expect(ageing.getByText('Page 2 of 2')).toBeVisible();
  await ageing.getByRole('button', { name: 'Expand group S001 DOCUMENT EUR PO B25' }).click();
  await expect(ageing.getByText(/Group facts:/)).toBeVisible();
  const viewButton = ageing.getByRole('button', { name: 'View those POs for S001 DOCUMENT EUR PO B25' });
  await viewButton.scrollIntoViewIfNeeded();
  await viewButton.focus();
  expect(await page.evaluate(() => globalThis.scrollY)).toBeGreaterThan(0);
  await viewButton.click();

  const detail = page.getByRole('region', { name: 'PO ageing detail' });
  await expect(detail).toBeVisible();
  await expect(detail.getByRole('region', { name: 'Ageing line list' })
    .getByRole('cell', { name: '4500000099', exact: true })).toBeVisible();
  const saved = await page.evaluate(() => {
    const storage = globalThis.sessionStorage;
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key?.startsWith('jod-po-overview-age-list:')) return JSON.parse(storage.getItem(key));
    }
    return null;
  });
  expect(saved).toMatchObject({
    tab: 'rows',
    filters: { company_code: 'S001', label: 'Company S001' },
    sort: 'bucket',
    page: 1,
  });
  expect(saved.expandedGroup).toBeTruthy();
  expect(saved.focusTarget).toMatch(/^po-age-view:/);
  expect(saved.scroll).toBeGreaterThan(0);

  await page.goBack();
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.report-frame-slice-chip')).toContainText('Company S001');
  const restored = page.getByRole('region', { name: 'Age of open POs' });
  await expect(restored.getByLabel('Sort age groups')).toHaveValue('bucket');
  await expect(restored.getByText('Page 2 of 2')).toBeVisible();
  await expect(restored.getByText(/Group facts:/)).toBeVisible();
  await expect(restored.getByRole('button', { name: 'Collapse group S001 DOCUMENT EUR PO B25' }))
    .toHaveAttribute('aria-expanded', 'true');
  await expect(restored.getByRole('button', { name: 'View those POs for S001 DOCUMENT EUR PO B25' })).toBeFocused();
  await expect.poll(() => page.evaluate(() => globalThis.scrollY)).toBe(saved.scroll);
  expect(decodeURIComponent(await page.evaluate(() => globalThis.location.hash))).not.toContain('ageGroup=');
  expect(mock.reads.some((read) => read.key === 'poAgeingDetail')).toBe(true);
});

test('ageing detail pages the capped line list with Previous/Next, an honest count and no ids in the URL', async ({ page }) => {
  const allLines = Array.from({ length: 130 }, (_, i) => ({
    ...DETAIL_LINE,
    document_key: String(4500000000 + i),
    line_key: String(i).padStart(5, '0'),
    age_days: 41 + i,
  }));
  const requests = [];
  await mockServices(page, { onDetail: (url) => {
    const request = detailRequest(url);
    if (!request?.group) return null;
    requests.push(request);
    const base = detailForGroup(request.group);
    return { json: { ...base, lines: 130, total_lines: 130, truncated: true,
      rows: allLines.slice(request.skip, request.skip + request.top) } };
  } });
  await openOverview(page);
  const ageing = page.getByRole('region', { name: 'Age of open POs' });
  await ageing.getByRole('button', { name: 'View those POs for S001 DOCUMENT EUR PO 0-30' }).click();
  const detail = page.getByRole('region', { name: 'PO ageing detail' });
  const lines = detail.getByRole('region', { name: 'Ageing line list' });
  const pages = detail.getByRole('group', { name: 'Ageing line pages' });
  await expect(detail.getByText('Showing 1–50 of 130 lines')).toBeVisible();
  await expect(detail.getByText('Page 1 of 3')).toBeVisible();
  await expect(lines.locator('tbody tr')).toHaveCount(50);
  await expect(lines.getByRole('cell', { name: '4500000000', exact: true })).toBeVisible();
  await expect(lines.getByRole('cell', { name: '4500000050', exact: true })).toHaveCount(0);
  await expect(detail.getByText(/capped published list/)).toBeVisible();
  expect(requests.at(-1)).toMatchObject({ skip: 0, top: 50 });
  await pages.getByRole('button', { name: 'Next page' }).click();
  await expect(detail.getByText('Showing 51–100 of 130 lines')).toBeVisible();
  await expect(detail.getByText('Page 2 of 3')).toBeVisible();
  await expect(lines.getByRole('cell', { name: '4500000050', exact: true })).toBeVisible();
  await expect(lines.locator('tbody tr')).toHaveCount(50);
  expect(requests.at(-1)).toMatchObject({ skip: 50, top: 50 });
  await pages.getByRole('button', { name: 'Next page' }).click();
  await expect(detail.getByText('Showing 101–130 of 130 lines')).toBeVisible();
  await expect(detail.getByText('Page 3 of 3')).toBeVisible();
  await expect(lines.locator('tbody tr')).toHaveCount(30);
  await expect(pages.getByRole('button', { name: 'Next page' })).toBeDisabled();
  await pages.getByRole('button', { name: 'Previous page' }).click();
  await expect(detail.getByText('Showing 51–100 of 130 lines')).toBeVisible();
  await expect(detail.getByText('Page 2 of 3')).toBeVisible();
  expect(requests.map((request) => request.skip)).toEqual([0, 50, 100, 50]);
  expect(requests.every((request) => request.top === 50)).toBe(true);
  const hash = decodeURIComponent(await page.evaluate(() => globalThis.location.hash));
  expect(hash).not.toContain('4500000000');
  expect(hash).not.toContain('document_key');
  expect(hash).not.toMatch(/skip=|top=/);
  await detail.getByRole('button', { name: 'Back to list' }).click();
  await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
});

test('a copied ageing link rechecks company access and fails generically for another company', async ({ page }) => {
  const key = encodeGroupKey({
    measure: 'commitment-ageing', company_code: 'S002', basis: 'DOCUMENT', currency: 'EUR',
    category: 'PO', bucket: '0-30', version: 12,
  });
  let requested = null;
  await mockServices(page, { onDetail: (url) => {
    requested = url.href;
    const request = detailRequest(url);
    const companies = (request?.companies ?? '').split(',');
    if (!request?.group || !companies.includes(request.group.company_code)) {
      return { status: 404, json: { error: { code: 'NotFound', message: 'Ageing group not found' } } };
    }
    return { json: detailForGroup(request.group) };
  } });
  await page.goto(`/#/report/po-overview?slice=${encodeURIComponent(`ageGroup=${key}`)}`);
  await expect(page.getByText('Choose a scope to continue')).toBeVisible();
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
  const detail = page.getByRole('region', { name: 'PO ageing detail' });
  await expect(detail).toBeVisible();
  await expect(detail.getByRole('alert')).toHaveText('This ageing group is not available for the selected company scope.');
  await expect(detail.getByRole('button', { name: 'Back to list' })).toBeVisible();
  await expect(detail.getByRole('table')).toHaveCount(0);
  await expect(detail).not.toContainText('S002');
  expect(requested).toBeTruthy();
  expect(decodeURIComponent(requested)).toContain("companies='S001'");
  expect(decodeURIComponent(requested)).toContain(`group='${key}'`);
  expect(requested).not.toContain('4500000099');
});

test('a 409 on ageing detail keeps the last-good lines and shows the refresh message', async ({ page }) => {
  let detailCalls = 0;
  await mockServices(page, { onDetail: (url) => {
    detailCalls += 1;
    const request = detailRequest(url);
    if (detailCalls === 1 && request?.group) return { json: detailForGroup(request.group) };
    return { status: 409, json: { error: { code: 'VersionChanged', message: 'The data has changed since this view was loaded; refresh to continue' } } };
  } });
  await openOverview(page);
  const ageing = page.getByRole('region', { name: 'Age of open POs' });
  await ageing.getByRole('button', { name: 'View those POs for S001 DOCUMENT EUR PO 31-60' }).click();
  const detail = page.getByRole('region', { name: 'PO ageing detail' });
  await expect(detail).toBeVisible();
  const lines = detail.getByRole('region', { name: 'Ageing line list' });
  await expect(lines.getByRole('cell', { name: '4500000099', exact: true })).toBeVisible();
  await expect(detail.getByRole('button', { name: 'Refresh lines' })).toBeVisible();
  await detail.getByRole('button', { name: 'Refresh lines' }).click();
  await expect(detail.getByRole('alert')).toContainText('A newer snapshot is available - refresh');
  await expect(lines.getByRole('cell', { name: '4500000099', exact: true })).toBeVisible();
  await expect(lines.getByRole('cell', { name: /-12\.340000/ })).toBeVisible();
  await expect(detail.getByRole('heading', { name: /Ageing lines for S001 · DOCUMENT · EUR · PO · 31-60/ })).toBeVisible();
  expect(detailCalls).toBe(2);
});

test('PO Overview report shell: back link, star, definition, question, coverage, filters, chart figure, export and Continue exploring', async ({ page }) => {
  const mock = await mockServices(page);
  await openOverview(page);
  const panel = page.getByRole('region', { name: 'PO Overview' });

  await expect(panel.getByRole('link', { name: /Back to Procurement/ })).toHaveAttribute('href', '#/area/procurement');
  await expect(panel.getByRole('button', { name: 'Pin PO Overview' })).toHaveAttribute('aria-pressed', 'false');
  await panel.getByRole('button', { name: 'Pin PO Overview' }).click();
  await expect(panel.getByRole('button', { name: 'Unpin PO Overview' })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('jod-pinned-reports')))).toContain('po-overview');
  await panel.getByRole('button', { name: 'Unpin PO Overview' }).click();

  await expect(panel.getByText(/No dashboard date filter/)).toBeVisible();
  await expect(panel.getByText(/Four independent services; each card below shows its own version and state/)).toBeVisible();
  await expect(panel.getByRole('heading', { level: 2, name: 'Where are orders getting stuck?' })).toBeVisible();
  await expect(panel.getByText(/no figure is summed across services, currencies or bases/)).toBeVisible();
  await expect(panel.getByText('All dates · not applied')).toBeVisible();
  await expect(panel.getByText('Document & company currency separate')).toBeVisible();
  await expect(panel.getByText(/Group EUR is unavailable/)).toBeVisible();

  await panel.getByRole('button', { name: 'Definition' }).click();
  const definition = page.getByRole('dialog', { name: 'PO Overview' });
  await expect(definition).toBeVisible();
  await expect(definition.getByText('company code')).toBeVisible();
  await expect(definition.getByText(/Group EUR is unavailable/)).toBeVisible();
  await expect(definition.getByText(/PO counts, Open Commitment, Commitment Ageing and Lifecycle/)).toBeVisible();
  await definition.getByRole('button', { name: 'Close definition' }).click();
  await expect(definition).toHaveCount(0);

  await panel.getByRole('button', { name: '4 / 4 reporting' }).click();
  const coverage = page.getByRole('dialog', { name: 'Report coverage' });
  await expect(coverage).toBeVisible();
  for (const [service, version] of [['PO counts', 7], ['Open Commitment', 11], ['Commitment Ageing', 12], ['Lifecycle statuses', 17]]) {
    const item = coverage.getByRole('listitem').filter({ hasText: service });
    await expect(item).toContainText(`Published · version ${version}`);
  }
  await expect(coverage.getByText(/reporting counts cards with a returned service version, not companies/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(coverage).toHaveCount(0);

  await panel.getByRole('button', { name: 'S001', exact: true }).click();
  const scopeDialog = page.getByRole('dialog', { name: 'Report scope' });
  await expect(scopeDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(scopeDialog).toHaveCount(0);

  const chart = panel.getByRole('figure', { name: /PO Counts company comparison/ });
  const figure = panel.getByRole('figure', { name: 'PO Overview figure' });
  await expect(chart).toBeVisible();
  await expect(figure).toContainText('4 / 4');
  await expect(figure).toContainText('Version 7');
  await expect(figure).toContainText('Version 17');
  expect(await panel.locator('.report-frame-chart-pair > *').count()).toBe(2);

  const resultsHead = panel.locator('.report-frame-results-head');
  await expect(resultsHead.locator('.report-frame-result-count')).toContainText('Loaded rows by service');
  await expect(resultsHead.locator('.report-frame-result-count')).toContainText('PO counts: 1 row');
  const exportMenu = panel.locator('details.po-overview-export-menu');
  await expect(exportMenu.locator('summary')).toHaveText(/Export/);
  await exportMenu.locator('summary').click();
  await expect(panel.getByRole('button', { name: 'Export PO count coverage CSV', exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Export Commitment Ageing Groups Excel', exact: true })).toBeVisible();
  await exportMenu.locator('summary').click();

  const explore = panel.getByRole('region', { name: 'Continue exploring' });
  const exploreLinks = explore.getByRole('link');
  await expect(exploreLinks).toHaveCount(3);
  await expect(exploreLinks.nth(0)).toHaveAttribute('href', '#/report/commitment-ageing');
  await expect(exploreLinks.nth(1)).toHaveAttribute('href', '#/report/received');
  await expect(exploreLinks.nth(2)).toHaveAttribute('href', '#/report/po-counts');

  await page.getByRole('tab', { name: 'Rows' }).click();
  const countsTable = panel.getByRole('region', { name: 'Company count rows' });
  await expect(countsTable.getByRole('columnheader', { name: 'Distinct eligible PO documents' })).toHaveAttribute('aria-sort', 'descending');
  await expect(countsTable.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'none');
  expect(mock.reads.some((read) => read.key === 'counts' && read.query.get('$orderby')?.startsWith('po_headers desc'))).toBe(true);
  const asc = page.waitForResponse((response) => response.url().includes('/odata/v4/po-counts/Companies?')
    && new URL(response.url()).searchParams.get('$orderby')?.startsWith('company_code,'));
  await countsTable.getByRole('button', { name: 'Company' }).click();
  await asc;
  await expect(countsTable.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'ascending');
  const sorted = page.waitForResponse((response) => response.url().includes('/odata/v4/po-counts/Companies?')
    && new URL(response.url()).searchParams.get('$orderby')?.startsWith('company_code desc'));
  await countsTable.getByRole('button', { name: 'Company' }).click();
  await sorted;
  await expect(countsTable.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'descending');
  expect(mock.reads.some((read) => read.key === 'counts' && read.query.get('$orderby')?.startsWith('company_code desc'))).toBe(true);

  // The other Rows datasets also open highest-first for their count/amount/date default.
  const commitmentTable = panel.getByRole('region', { name: 'Commitment group rows' });
  await expect(commitmentTable.getByRole('columnheader', { name: 'Exact open commitment' })).toHaveAttribute('aria-sort', 'descending');
  expect(mock.reads.some((read) => read.key === 'commitment' && read.query.get('$orderby')?.startsWith('open_commitment desc'))).toBe(true);
  const ageingCoverageTable = panel.getByRole('region', { name: 'Ageing coverage rows' });
  await expect(ageingCoverageTable.getByRole('columnheader', { name: 'Business date' })).toHaveAttribute('aria-sort', 'descending');
  expect(mock.reads.some((read) => read.key === 'ageCoverage' && read.query.get('$orderby')?.startsWith('business_date desc'))).toBe(true);
  const lifecycleTable = panel.getByRole('region', { name: 'Lifecycle status rows' });
  await expect(lifecycleTable.getByRole('columnheader', { name: 'Count and unit' })).toHaveAttribute('aria-sort', 'descending');
  expect(mock.reads.some((read) => read.key === 'lifecycle' && read.query.get('$orderby')?.startsWith('line_count desc'))).toBe(true);
});

test('Group EUR keeps the company-currency ageing line drill off, and says why', async ({ page }) => {
  await mockServices(page);
  await page.route('**/odata/v4/lifecycle/StatusesEur**', (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('$select=version,rate_type')) {
      return route.fulfill({ json: { value: [{ version: 17, rate_type: 'EURX' }], '@odata.count': '1' } });
    }
    return route.fulfill({ json: { value: [], '@odata.count': '0' } });
  });
  await openOverview(page, { companies: ['S001'] });
  await page.getByRole('group', { name: 'Currency', exact: true }).getByRole('button', { name: 'Group EUR', exact: true }).click();
  await expect(page).toHaveURL(/currency=EUR/);
  const ageing = page.getByRole('region', { name: 'Age of open POs' });
  await expect(ageing.getByRole('note')).toContainText('Line detail for an ageing group is not available in Group EUR yet');
  await expect(ageing.getByRole('button', { name: /View those POs/ })).toHaveCount(0);
  await ageing.getByRole('button', { name: 'Expand group S001 DOCUMENT EUR PO 0-30' }).click();
  await expect(ageing).toContainText('Line detail for this ageing group is not available in Group EUR yet');
});
