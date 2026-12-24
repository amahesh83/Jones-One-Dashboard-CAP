import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const VERSION = 11;
const chain = (company_code, currency, chain_id, more = {}) => ({ version: VERSION, company_code, currency, chain_id,
  purchase_order: '4500001', purchase_order_item: '10', vendor_code: 'V001', flags: '["end-of-job","retention"]',
  certified_period: '100.000000', certified_running_total: '165.000000', awaiting_release: '15.250000',
  released: '90.000000', payable: '80.000000', retention_held: '10.000000', paid: '40.000000', still_to_pay: '40.000000',
  contributing_row_keys: '["D1/1","D1/2"]', vendor_name: 'Restricted synthetic name', company_name: 'Restricted synthetic name',
  ...more });

const rows = [
  chain('S001', 'EUR', 'C100'),
  chain('S001', 'EUR', 'C101', { purchase_order: '4500002', certified_period: '0.000000', still_to_pay: '-2.500000' }),
  chain('S002', 'JPY', 'C200', { purchase_order: '4500100', certified_period: '-2.000000', certified_running_total: '5.000000', flags: '[]' }),
];

async function mockChains(page, options = {}) {
  const requests = [];
  let version = VERSION;
  let conflictSent = false;
  const first = options.firstRows ?? rows;
  const second = options.secondRows ?? [];
  await page.route(/\/odata\/v4\/down-payment-chains\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    const query = url.searchParams;
    requests.push({ path, query });
    if (path.endsWith('/Chains')) {
      if (options.unpublished) {
        return route.fulfill({ status: 424, json: { error: { code: 'SourceNotPublished', message: 'Not published for this selection' } } });
      }
      const skip = Number(query.get('$skip') ?? 0);
      const expected = query.get('expected_version');
      if (options.conflictOnSecondPage && skip > 0 && !conflictSent) {
        conflictSent = true; version += 1;
        return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'Synthetic chain snapshot changed' } } });
      }
      if (options.failSecondPage && skip > 0) {
        return route.fulfill({ status: 503, json: { error: { message: 'Synthetic page failure' } } });
      }
      if (expected && expected !== String(version)) {
        return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'Synthetic chain snapshot changed' } } });
      }
      // A Rows slice is a server $filter on company_code and currency.
      const filter = query.get('$filter');
      if (filter) {
        const company = /company_code eq '((?:[^']|'')*)'/.exec(filter)?.[1]?.replaceAll("''", "'");
        const currency = /currency eq '((?:[^']|'')*)'/.exec(filter)?.[1]?.replaceAll("''", "'");
        const filtered = [...first, ...second].filter((row) => (!company || row.company_code === company) && (!currency || row.currency === currency));
        return route.fulfill({ json: { value: filtered.slice(skip, skip + Number(query.get('$top') ?? 200)).map((row) => ({ ...row, version })) } });
      }
      const source = skip === 0 ? first : second;
      return route.fulfill({ json: { value: source.map((row) => ({ ...row, version })) } });
    }
    if (path.includes('/exportChains(')) {
      if (options.exportUnpublished) {
        return route.fulfill({ status: 424, json: { error: { code: 'SourceNotPublished', message: 'Not published for this selection' } } });
      }
      if (options.exportFails) {
        return route.fulfill({ status: 503, json: { error: { message: 'Synthetic export failure' } } });
      }
      const xlsx = path.includes("format='xlsx'");
      return route.fulfill({ status: 200, contentType: xlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv', body: 'synthetic chain export' });
    }
    return route.continue();
  });
  return { requests };
}

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function openList(page) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/dpc-chain-list'; });
  await expect(page.getByText('Choose a scope to continue')).toBeVisible();
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('checkbox', { name: 'S002', exact: true }).check();
  await page.getByLabel('Posted from').fill('2026-01-01');
  await page.getByLabel('Posted to').fill('2026-03-31');
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page.getByRole('region', { name: 'Down Payment Chain List', exact: true })).toBeVisible();
}

const violations = (panel) => panel.evaluate(async (el) => (await el.ownerDocument.defaultView.axe.run(el)).violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) })));

test('Chain rows keep their identity, separate measures, version and version-pinned exports', async ({ page }) => {
  const mock = await mockChains(page);
  await openList(page);
  const panel = page.getByRole('region', { name: 'Down Payment Chain List', exact: true });
  await expect(panel.getByText('Synthetic list · source mapping unverified · not reconciled or certified to SAP')).toBeVisible();
  await expect(panel.getByText(/Dashboard dates \(2026-01-01 to 2026-03-31\) are not applied/)).toBeVisible();
  await expect(panel.getByText('Applied company scope: S001, S002')).toBeVisible();
  await expect(panel.getByText('Data version 11 · first page bounded to 200 rows')).toBeVisible();
  await expect(panel.getByText('3 chains currently loaded; not a total.')).toBeVisible();
  await expect(panel.getByRole('row', { name: /^S001 EUR C100 4500001 10 V001 .*Certified this period: EUR 100\.00;.*exact source 100\.000000.*Certified running total: EUR 165\.00;.*exact source 165\.000000.*Awaiting release: EUR 15\.25;.*exact source 15\.250000.*Released: EUR 90\.00;.*exact source 90\.000000.*Payable: EUR 80\.00;.*exact source 80\.000000.*Retention held: EUR 10\.00;.*exact source 10\.000000.*Paid: EUR 40\.00;.*exact source 40\.000000.*Still to pay: EUR 40\.00;.*exact source 40\.000000/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /^S001 EUR C101 4500002 10 V001 .*Certified this period: EUR 0\.00;.*status Published zero;.*exact source 0\.000000.*Certified running total: EUR 165\.00;.*Still to pay: EUR \(2\.50\);.*exact source -2\.500000/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /^S002 JPY C200 4500100 10 V001 .*Certified this period: JPY \(2\.00\);.*exact source -2\.000000.*Certified running total: JPY 5\.00;.*exact source 5\.000000/ })).toBeVisible();
  await expect(panel.getByText('Restricted synthetic name')).toHaveCount(0);
  const firstRow = panel.getByRole('row', { name: /S001 EUR C100/ });
  await firstRow.locator('details').nth(0).locator('summary').click();
  await expect(firstRow.locator('code').nth(0)).toHaveText('["end-of-job","retention"]');
  await firstRow.locator('details').nth(1).locator('summary').click();
  await expect(firstRow.locator('code').nth(1)).toHaveText('["D1/1","D1/2"]');

  const reads = mock.requests.filter(({ path }) => path.endsWith('/Chains'));
  expect(reads).toHaveLength(1);
  expect(reads[0].query.get('companies')).toBe('S001,S002');
  expect(reads[0].query.get('expected_version')).toBeNull();
  expect(reads[0].query.get('$top')).toBe('200');
  expect(reads[0].query.get('$skip')).toBe('0');
  expect(reads[0].query.get('$orderby')).toBe('still_to_pay desc,company_code,currency,chain_id');
  expect(reads[0].query.get('$select')).toContain('chain_id');
  expect(reads[0].query.get('$select')).not.toContain('vendor_name');
  expect(reads[0].query.get('$select')).not.toContain('company_name');
  expect(reads[0].query.has('$filter')).toBe(false);
  expect(reads[0].query.has('date_from')).toBe(false);
  expect(reads[0].query.has('date_to')).toBe(false);

  // ReportFrame tabs: exports live only on the Exports tab.
  await expect(panel.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('group', { name: 'Export Down Payment Chain List' })).toHaveCount(0);
  await panel.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByRole('tab', { name: 'Exports' })).toHaveAttribute('aria-selected', 'true');
  for (const format of ['csv', 'xlsx']) {
    const download = page.waitForEvent('download');
    await panel.getByRole('group', { name: 'Export Down Payment Chain List' }).getByRole('button', { name: format === 'csv' ? 'CSV' : 'Excel' }).click();
    expect((await download).suggestedFilename()).toBe(`jod_down-payment-chains_v11.${format}`);
  }
  const exports = mock.requests.filter(({ path }) => path.includes('/exportChains('));
  expect(exports).toHaveLength(2);
  for (const { path } of exports) {
    expect(path).toContain("companies='S001,S002'");
    expect(path).toContain('expected_version=11');
    expect(path).toMatch(/format='(?:csv|xlsx)'/);
    expect(path).not.toMatch(/date_from|date_to/);
  }

  await panel.getByRole('tab', { name: 'Overview' }).click();
  await page.addScriptTag({ content: axe.source });
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      const table = panel.getByRole('region', { name: 'Down Payment Chain List table' });
      expect(await table.evaluate((el) => el.scrollWidth)).toBeGreaterThan(await table.evaluate((el) => el.clientWidth));
      await table.evaluate((el) => { el.scrollLeft = 0; });
      await table.focus(); await table.press('ArrowRight');
      expect(await table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    }
    expect(await violations(panel)).toEqual([]);
  }

  // A chart bar sets a slice and re-queries Chains on the server with $filter;
  // clearing the slice restores the unfiltered read. (Back on Overview after axe.)
  await panel.getByRole('button', { name: /S001 · EUR · C100 · EUR 100\.00, Certified this period\..*Filter rows by this company and currency/ }).click();
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.locator('.report-frame-slice-chip')).toContainText('S001 · EUR');
  await expect(panel.getByRole('row', { name: /S001 EUR C100/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S002 JPY C200/ })).toHaveCount(0);
  await expect(panel.getByText('2 chains currently loaded; not a total.')).toBeVisible();
  await expect.poll(() => mock.requests.filter(({ query }) => query.get('$filter')).length).toBeGreaterThan(0);
  const sliced = mock.requests.filter(({ query }) => query.get('$filter')).at(-1);
  expect(sliced.path.endsWith('/Chains')).toBe(true);
  expect(sliced.query.get('$filter')).toContain("company_code eq 'S001'");
  expect(sliced.query.get('$filter')).toContain("currency eq 'EUR'");
  await panel.getByRole('button', { name: 'Clear slice filter' }).click();
  await expect(panel.getByText('3 chains currently loaded; not a total.')).toBeVisible();
  await expect(panel.getByRole('row', { name: /S002 JPY C200/ })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Clear slice filter' })).toHaveCount(0);
});

test('More chains asks for the next page on the version already on screen', async ({ page }) => {
  const first = Array.from({ length: 200 }, (_, index) => chain('S001', 'EUR', `C${String(index).padStart(3, '0')}`));
  const second = [chain('S001', 'EUR', 'C2000')];
  const mock = await mockChains(page, { firstRows: first, secondRows: second });
  await openList(page);
  const panel = page.getByRole('region', { name: 'Down Payment Chain List', exact: true });
  await expect(panel.getByText('200 chains currently loaded; not a total.')).toBeVisible();
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await panel.getByRole('button', { name: 'More chains' }).click();
  await expect(panel.getByText('201 chains currently loaded; not a total.')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'More chains' })).toHaveCount(0);
  const reads = mock.requests.filter(({ path }) => path.endsWith('/Chains'));
  expect(reads).toHaveLength(2);
  expect(reads[1].query.get('expected_version')).toBe('11');
  expect(reads[1].query.get('$skip')).toBe('200');
  await expect(panel.getByRole('row', { name: /S001 EUR C2000/ })).toBeVisible();
});

test('A failed next page keeps the loaded rows and offers a retry', async ({ page }) => {
  const first = Array.from({ length: 200 }, (_, index) => chain('S001', 'EUR', `C${String(index).padStart(3, '0')}`));
  await mockChains(page, { firstRows: first, secondRows: [chain('S001', 'EUR', 'C2000')], failSecondPage: true });
  await openList(page);
  const panel = page.getByRole('region', { name: 'Down Payment Chain List', exact: true });
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await panel.getByRole('button', { name: 'More chains' }).click();
  await expect(panel.getByRole('alert')).toContainText('The next page of chains could not be loaded');
  await expect(panel.getByText('200 chains currently loaded; not a total.')).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001 EUR C000/ })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Retry list' })).toBeVisible();
});

test('An unpublished source says Not published for this selection and offers no rows or exports', async ({ page }) => {
  await mockChains(page, { unpublished: true });
  await openList(page);
  const panel = page.getByRole('region', { name: 'Down Payment Chain List', exact: true });
  // AUD-72: the sentence under the heading does not repeat the heading.
  await expect(panel.getByText(/Not published for this selection\. Missing/)).toHaveCount(0);
  await expect(panel.getByText('Not published for this selection', { exact: true })).toBeVisible();
  await expect(panel.getByText(/Missing publication is not an empty result and does not mean zero\./)).toBeVisible();
  await expect(panel.getByText(/SourceNotPublished/)).toHaveCount(0);
  await expect(panel.getByText(/shared with the Down Payment Chains summary/)).toBeVisible();
  await expect(panel).not.toContainText('Not loaded yet');
  await expect(panel).not.toContainText('No published data is available');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('group', { name: 'Export Down Payment Chain List' })).toHaveCount(0);
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Refresh list' })).toHaveCount(0);
});

test('A version change on the next page withholds the rows and offers a refresh', async ({ page }) => {
  const first = Array.from({ length: 200 }, (_, index) => chain('S001', 'EUR', `C${String(index).padStart(3, '0')}`));
  await mockChains(page, { firstRows: first, secondRows: [chain('S001', 'EUR', 'C9000')], conflictOnSecondPage: true });
  await openList(page);
  const panel = page.getByRole('region', { name: 'Down Payment Chain List', exact: true });
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await panel.getByRole('button', { name: 'More chains' }).click();
  await expect(panel.getByRole('alert')).toContainText('The publication version changed');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('group', { name: 'Export Down Payment Chain List' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Refresh list' }).click();
  // Wait by selector first. When a text check misses, Playwright also reads the whole page for its failure
  // message; with 200 rows that read takes seconds and uses up the assertion's own time (AUD-25).
  await page.locator('.dpcl-version', { hasText: 'Data version 12' }).waitFor({ timeout: 5000 });
  await expect(panel.getByText('Data version 12 · first page bounded to 200 rows')).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001 EUR C000/ })).toBeVisible();
});

test('An unpublished export withdraws the rows rather than showing a stale list', async ({ page }) => {
  await mockChains(page, { exportUnpublished: true });
  await openList(page);
  const panel = page.getByRole('region', { name: 'Down Payment Chain List', exact: true });
  await panel.getByRole('tab', { name: 'Exports' }).click();
  await panel.getByRole('group', { name: 'Export Down Payment Chain List' }).getByRole('button', { name: 'CSV' }).click();
  // AUD-72: the sentence under the heading does not repeat the heading.
  await expect(panel.getByText(/Not published for this selection\. Missing/)).toHaveCount(0);
  await expect(panel.getByText('Not published for this selection', { exact: true }).last()).toBeVisible();
  await expect(panel.getByText(/Missing publication is not an empty result and does not mean zero\./).last()).toBeVisible();
  await expect(panel).not.toContainText('Not loaded yet');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Refresh list' })).toBeVisible();
});

test('A failed export keeps the loaded rows visible', async ({ page }) => {
  await mockChains(page, { exportFails: true });
  await openList(page);
  const panel = page.getByRole('region', { name: 'Down Payment Chain List', exact: true });
  await panel.getByRole('tab', { name: 'Exports' }).click();
  await panel.getByRole('group', { name: 'Export Down Payment Chain List' }).getByRole('button', { name: 'Excel' }).click();
  await expect(panel.getByRole('alert')).toContainText(/The export failed: .*The rows loaded from this version remain displayed/);
  await panel.getByRole('button', { name: 'Dismiss' }).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  // The loaded rows remain behind the Exports tab; show them on Rows.
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByRole('row', { name: /S001 EUR C100/ })).toBeVisible();
  await expect(panel.getByText('3 chains currently loaded; not a total.')).toBeVisible();
});

test('Rows without a complete, unique chain identity are flagged and still shown', async ({ page }) => {
  await mockChains(page, { firstRows: [chain('S001', 'EUR', 'C100'), chain('S001', 'EUR', 'C100'), chain('S001', 'EUR', '')] });
  await openList(page);
  const panel = page.getByRole('region', { name: 'Down Payment Chain List', exact: true });
  await expect(panel.getByText(/rows without a complete, unique chain identity/)).toBeVisible();
  await expect(panel.getByText(/repeated chain S001\|EUR\|C100/)).toBeVisible();
  await expect(panel.getByText(/missing\s+chain_id/)).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001 EUR C100/ })).toHaveCount(2);
});

test('a chain with blank or whitespace-only company or currency does not slice rows', async ({ page }) => {
  const mock = await mockChains(page, { firstRows: [
    chain('S001', 'EUR', 'C100'),
    chain('   ', 'EUR', 'CBLANKCOMPANY', { certified_period: '7.000000' }),
    chain('S001', ' ', 'CBLANKCURRENCY', { certified_period: '9.000000' }),
    chain('S001', '', 'CEMPTYCURRENCY', { certified_period: '11.000000' }),
  ] });
  await openList(page);
  const panel = page.getByRole('region', { name: 'Down Payment Chain List', exact: true });
  await expect(panel.getByText(/rows without a complete, unique chain identity/)).toBeVisible();
  const blankBars = panel.getByRole('button', { name: /does not filter rows/ });
  await expect(blankBars).toHaveCount(3);
  await expect(panel.getByRole('button', { name: /Filter rows by this company and currency/ })).toHaveCount(1);
  for (let index = 0; index < 3; index += 1) await blankBars.nth(index).click();
  await expect(panel.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.locator('.report-frame-slice-chip')).toHaveCount(0);
  await expect(blankBars.first()).toHaveAttribute('aria-pressed', 'false');
  expect(mock.requests.filter(({ query }) => query.get('$filter'))).toHaveLength(0);
  await expect(panel.getByRole('row', { name: /S001 EUR C100/ })).toBeVisible();
});

test('visible sort control defaults to exact highest still_to_pay first and switches with allow-listed $orderby', async ({ page }) => {
  const firstRows = [
    chain('S002', 'JPY', 'C300', { still_to_pay: '9007199254740992.999', certified_period: '5.000000' }),
    chain('S001', 'EUR', 'C100', { still_to_pay: '9007199254740993.126', certified_period: '10.000000' }),
    chain('S001', 'EUR', 'C101', { still_to_pay: '9007199254740993.125', certified_period: '300.000000' }),
  ];
  const mock = await mockChains(page, { firstRows });
  await openList(page);
  const panel = page.getByRole('region', { name: 'Down Payment Chain List', exact: true });
  const select = panel.getByLabel('Sort chains by');
  await expect(select).toHaveValue('still_to_pay:desc');
  await expect(select).toHaveAttribute('id', 'dpc-chain-list-sort-sort');
  const table = panel.getByRole('region', { name: 'Down Payment Chain List table' });
  const chainOrder = () => table.locator('tbody tr td:nth-child(3)').allTextContents();
  await expect.poll(chainOrder).toEqual(['C100', 'C101', 'C300']);
  const reads = mock.requests.filter(({ path }) => path.endsWith('/Chains'));
  expect(reads[0].query.get('$orderby')).toBe('still_to_pay desc,company_code,currency,chain_id');

  const sortRequest = (orderby) => page.waitForResponse((response) => response.url().includes('/odata/v4/down-payment-chains/Chains?')
    && new URL(response.url()).searchParams.get('$orderby') === orderby);
  const asc = sortRequest('still_to_pay,company_code,currency,chain_id');
  await select.selectOption('still_to_pay:asc');
  await asc;
  await expect.poll(chainOrder).toEqual(['C300', 'C101', 'C100']);
  const ascRead = mock.requests.filter(({ path }) => path.endsWith('/Chains')).at(-1);
  expect(ascRead.query.get('$skip')).toBe('0');
  expect(ascRead.query.get('expected_version')).toBeNull();

  const certified = sortRequest('certified_period desc,company_code,currency,chain_id');
  await select.selectOption('certified_period:desc');
  await certified;
  await expect.poll(chainOrder).toEqual(['C101', 'C100', 'C300']);

  const company = sortRequest('company_code,currency,chain_id');
  await select.selectOption('company_code:asc');
  await company;
  await expect.poll(chainOrder).toEqual(['C100', 'C101', 'C300']);

  const currency = sortRequest('currency,company_code,chain_id');
  await select.selectOption('currency:asc');
  await currency;
  await expect.poll(chainOrder).toEqual(['C100', 'C101', 'C300']);

  const chainId = sortRequest('chain_id,company_code,currency');
  await select.selectOption('chain_id:asc');
  await chainId;
  await expect.poll(chainOrder).toEqual(['C100', 'C101', 'C300']);
});

test('Down Payment Chain List target report shell: back link, question, document currency, coverage, loaded search, figure and Continue exploring', async ({ page }) => {
  await mockChains(page);
  await openList(page);
  const panel = page.getByRole('region', { name: 'Down Payment Chain List', exact: true });

  await expect(panel.getByRole('link', { name: /Projects & Margins/ })).toHaveAttribute('href', '#/area/projects');
  const pin = panel.getByRole('button', { name: 'Pin Down Payment Chain List' });
  await pin.click();
  await expect(panel.getByRole('button', { name: 'Unpin Down Payment Chain List' })).toHaveAttribute('aria-pressed', 'true');
  await panel.getByRole('button', { name: 'Unpin Down Payment Chain List' }).click();
  await panel.getByRole('button', { name: /Definition/ }).click();
  const definition = page.getByRole('dialog');
  await expect(definition.getByText(/source mapping unverified/)).toBeVisible();
  await page.getByRole('button', { name: 'Close definition' }).click();

  await expect(panel.getByRole('heading', { name: 'Which contracts explain the balance?' })).toBeVisible();
  await expect(panel.getByText(/No dashboard date filter · Published data · version 11\./)).toBeVisible();
  await expect(panel.getByText('Document currency', { exact: true })).toBeVisible();
  await expect(panel.getByText('Dates not applied')).toBeVisible();
  await expect(panel.locator('.dpcl-figure')).toContainText('3');
  await expect(panel.getByRole('button', { name: 'Export', exact: true })).toBeVisible();

  await panel.getByRole('button', { name: '2 / 2 reporting' }).click();
  const coverageDialog = page.getByRole('dialog');
  await expect(coverageDialog.getByText('Report coverage')).toBeVisible();
  await expect(coverageDialog.getByText(/2 chains loaded/)).toBeVisible();
  await page.getByRole('button', { name: 'Close report coverage' }).click();

  const search = panel.getByLabel('Search loaded rows');
  await search.fill('C200');
  await expect(panel.getByRole('row', { name: /S002 JPY C200/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001 EUR C100/ })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(panel.getByRole('row', { name: /S001 EUR C100/ })).toBeVisible();

  await expect(panel.getByRole('heading', { name: 'Continue exploring' })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Down Payment Chains' })).toHaveAttribute('href', '#/report/down-payment-summary');
  await expect(panel.getByRole('link', { name: 'Committed' })).toHaveAttribute('href', '#/report/committed');
});

test('a mixed-currency chart never measures one currency against another (AUD-34)', async ({ page }) => {
  await mockChains(page, { firstRows: [
    chain('S001', 'EUR', 'C100', { certified_period: '100.000000' }),
    chain('S001', 'EUR', 'C101', { purchase_order: '4500002', certified_period: '50.000000' }),
    chain('S002', 'DKK', 'C200', { purchase_order: '4500100', certified_period: '800.000000' }),
  ] });
  await openList(page);
  const chart = page.getByRole('region', { name: 'Certified this period by chain' });
  const widths = (currency) => chart.getByRole('group', { name: `${currency} bars` }).locator('.dpcl-chart-fill')
    .evaluateAll((fills) => fills.map((fill) => fill.style.width));
  await expect(chart.getByRole('heading', { name: 'EUR', exact: true })).toBeVisible();
  expect(await widths('EUR')).toEqual(['50%', '25%']);
  expect(await widths('DKK')).toEqual(['50%']);
});
