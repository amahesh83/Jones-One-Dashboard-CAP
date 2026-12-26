import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const numeric = (value) => typeof value === 'number' || /^-?\d+(?:\.\d+)?$/.test(String(value ?? ''));

function orderRows(rows, orderby) {
  const clauses = String(orderby ?? '').split(',').filter(Boolean).map((token) => {
    const [field, ...rest] = token.trim().split(/\s+/);
    return { field, direction: rest.includes('desc') ? 'desc' : 'asc' };
  });
  const compareValue = (a, b, clause) => {
    const aMissing = a === null || a === undefined || a === '';
    const bMissing = b === null || b === undefined || b === '';
    if (aMissing || bMissing) return aMissing && bMissing ? 0 : (aMissing ? 1 : -1);
    let compared;
    if (numeric(a) && numeric(b)) {
      const left = Number(a); const right = Number(b);
      if (left === right) return 0;
      compared = left < right ? -1 : 1;
      return clause.direction === 'desc' ? -compared : compared;
    }
    compared = String(a).localeCompare(String(b), 'en', { numeric: true });
    return clause.direction === 'desc' ? -compared : compared;
  };
  return [...rows].sort((left, right) => {
    for (const clause of clauses) {
      const compared = compareValue(left?.[clause.field], right?.[clause.field], clause);
      if (compared !== 0) return compared;
    }
    return 0;
  });
}

async function openScope(page) {
  await page.locator('.scope-summary').click();
  await expect(page.getByRole('dialog', { name: 'Report scope' })).toBeVisible();
}

async function chooseCompanies(page, companies) {
  for (const company of companies) await page.getByRole('checkbox', { name: company, exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
}

async function expectSortControl(page, panel, label, value) {
  const select = panel.getByLabel(label);
  await expect(select).toBeVisible();
  await expect(select).toHaveValue(value);
  await expect(select).toHaveJSProperty('tagName', 'SELECT');
  const style = await select.evaluate((element) => {
    const computed = element.ownerDocument.defaultView.getComputedStyle(element);
    return {
      borderRadius: computed.borderRadius,
      minHeight: computed.minHeight,
      color: computed.color,
      background: computed.backgroundColor,
    };
  });
  expect(Number.parseFloat(style.borderRadius)).toBeGreaterThan(0);
  expect(Number.parseFloat(style.minHeight)).toBeGreaterThanOrEqual(30);
  expect(style.color).not.toBe('rgba(0, 0, 0, 0)');
  expect(style.background).not.toBe('rgba(0, 0, 0, 0)');
  await select.focus();
  await expect(select).toBeFocused();
  return select;
}

async function expectNoAxeViolations(page, panel) {
  await page.addScriptTag({ content: axe.source });
  const violations = await panel.evaluate(async (element) => (await element.ownerDocument.defaultView.axe.run(element))
    .violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) })));
  expect(violations).toEqual([]);
}

test('Invoiced by company sorts exact amounts client-side and has an accessible styled control', async ({ page }) => {
  let summaryReads = 0;
  const totals = [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', origin: 'NON_PO', total: '100', lines: 10 },
    { company_code: 'S002', basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '9.99', lines: 1 },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '9007199254740993.126', lines: 2 },
  ];
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => {
    summaryReads += 1;
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ readiness: 'ready', version: 7, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [], totals }),
    });
  });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('button', { name: 'Expand Group finance reports' }).click();
  await page.getByRole('navigation', { name: 'Registered reports' }).getByRole('button', { name: 'Invoiced by company', exact: true }).click();
  await openScope(page);
  await chooseCompanies(page, ['S001', 'S002']);
  const panel = page.getByRole('region', { name: 'Invoiced by company report' });
  const select = await expectSortControl(page, panel, 'Sort summary rows by', 'total:desc');
  const table = panel.getByRole('table');
  // Company heading rows have no cells; each amount cell carries its exact source value.
  const rows = () => table.locator('tbody tr:has(td)').evaluateAll((items) => items.map((row) => `${row.children[0].textContent}|${/exact source (-?\d+(?:\.\d+)?)/.exec(row.children[4].textContent)?.[1]}`));
  await expect.poll(rows).toEqual(['S001|9007199254740993.126', 'S001|100', 'S002|9.99']);
  const bars = panel.getByRole('group', { name: 'Invoiced amount bars by company' });
  await expect.poll(async () => (await bars.locator('.invoiced-by-company-bar-label').allTextContents()).map((text) => text.trim()))
    .toEqual(['S001 · PO', 'S001 · No PO', 'S002 · PO']);

  await select.selectOption('total:asc');
  await expect.poll(rows).toEqual(['S002|9.99', 'S001|100', 'S001|9007199254740993.126']);
  await select.selectOption('company_code:asc');
  await expect.poll(rows).toEqual(['S001|100', 'S001|9007199254740993.126', 'S002|9.99']);
  expect(summaryReads).toBe(1);
  await expectNoAxeViolations(page, panel);
});

test('Invoice Timing default highest counts, server $orderby reset and nulls-last client sort work with an accessible control', async ({ page }) => {
  const VERSION = 31;
  const coverage = [
    { version: VERSION, company_code: 'S001', loaded_at: '2026-12-12T15:45:00.000Z', source_invoice_count: 5, pair_rows: 100, ambiguous_invoices: 1 },
    { version: VERSION, company_code: 'S002', loaded_at: '2026-12-12T15:45:00.000Z', source_invoice_count: 9, pair_rows: 2, ambiguous_invoices: 3 },
  ];
  const groups = [
    { version: VERSION, company_code: 'S002', metric_revision: 'v1', definition: 'Synthetic lag definition', status: 'available', measured: 8, unknown: 1, ambiguous_invoices: 0, median_days: null, exception_count: 5, earliest_exception_days: -2, latest_exception_days: -1 },
    { version: VERSION, company_code: 'S001', metric_revision: 'v1', definition: 'Synthetic lag definition', status: 'available', measured: 3, unknown: 1, ambiguous_invoices: 0, median_days: '4.0', exception_count: 1, earliest_exception_days: -2, latest_exception_days: -1 },
  ];
  const requests = [];
  await page.route(/\/odata\/v4\/invoice-timing\//, (route) => {
    const url = new URL(route.request().url());
    const query = url.searchParams;
    requests.push(query);
    const entity = url.pathname.endsWith('/Coverage') ? 'Coverage' : url.pathname.endsWith('/Groups') ? 'Groups' : null;
    if (!entity) return route.continue();
    const source = entity === 'Coverage' ? coverage : groups;
    const selected = query.get('companies');
    const scoped = selected === 'all' ? source : source.filter((row) => selected.split(',').includes(row.company_code));
    const skip = Number(query.get('$skip') ?? 0);
    return route.fulfill({ json: { value: scoped.slice(skip, skip + Number(query.get('$top') ?? 200)) } });
  });
  await page.goto('/#/report/invoice-timing');
  await expect(page.getByRole('heading', { level: 1, name: 'Invoice Timing' })).toBeVisible();
  await openScope(page);
  await chooseCompanies(page, ['S001', 'S002']);
  const panel = page.getByRole('region', { name: 'Invoice Timing report' });
  const coverageSelect = await expectSortControl(page, panel, 'Sort coverage rows by', 'source_invoice_count:desc');
  const groupsSelect = await expectSortControl(page, panel, 'Sort results rows by', 'measured:desc');
  const coverageTable = panel.getByRole('region', { name: 'Invoice Timing coverage table' });
  const resultsTable = panel.getByRole('region', { name: 'Invoice Timing results table' });
  const companies = (table) => table.locator('tbody tr th').allTextContents();
  await expect.poll(() => companies(coverageTable)).toEqual(['S002', 'S001']);
  await expect.poll(() => companies(resultsTable)).toEqual(['S002', 'S001']);
  expect(requests[0].get('$orderby')).toBe('source_invoice_count desc,company_code');
  expect(requests[1].get('$orderby')).toBe('measured desc,company_code');

  const pairResponse = page.waitForResponse((response) => {
    if (!response.url().includes('/odata/v4/invoice-timing/Coverage?')) return false;
    const query = new URL(response.url()).searchParams;
    return query.get('$orderby') === 'pair_rows desc,company_code' && query.get('$skip') === '0';
  });
  await coverageSelect.selectOption('pair_rows:desc');
  await pairResponse;
  await expect.poll(() => companies(coverageTable)).toEqual(['S001', 'S002']);
  expect(await panel.getByRole('group', { name: 'Source invoices by company bars' }).getByRole('button').first().textContent()).toContain('S001');

  const medianResponse = page.waitForResponse((response) => {
    if (!response.url().includes('/odata/v4/invoice-timing/Groups?')) return false;
    const query = new URL(response.url()).searchParams;
    return query.get('$orderby') === 'median_days,company_code' && query.get('$skip') === '0'
      && query.get('expected_version') === String(VERSION);
  });
  await groupsSelect.selectOption('median_days:asc');
  await medianResponse;
  await expect.poll(() => companies(resultsTable)).toEqual(['S001', 'S002']);
  await expect(resultsTable.getByRole('row', { name: /^S002 .*Median days: No value was returned for this figure\. This is not zero\./ })).toBeVisible();
  await groupsSelect.selectOption('company_code:asc');
  await expect.poll(() => companies(resultsTable)).toEqual(['S001', 'S002']);
  await expectNoAxeViolations(page, panel);
});

test('Payables Ageing sorts exact total_text client-side, resets server sorts and preserves nulls last with accessible controls', async ({ page }) => {
  const VERSION = 41;
  const coverage = [
    { version: VERSION, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', age_basis: 'posting_date', as_of: '2026-06-30', source_rows: 1, open_rows: 1, cleared_rows: 0, eligible_rows: 1, zero_open_rows: 0 },
    { version: VERSION, company_code: 'S002', basis: 'DOCUMENT', currency: 'EUR', age_basis: 'posting_date', as_of: '2026-06-30', source_rows: 5, open_rows: 1, cleared_rows: 0, eligible_rows: 1, zero_open_rows: 0 },
    { version: VERSION, company_code: 'S001', basis: 'LOCAL', currency: 'EUR', age_basis: 'posting_date', as_of: '2026-06-30', source_rows: 3, open_rows: 1, cleared_rows: 0, eligible_rows: 1, zero_open_rows: 0 },
  ];
  const groups = [
    { version: VERSION, company_code: 'S002', basis: 'DOCUMENT', currency: 'EUR', bucket: 'B0', age_basis: 'posting_date', as_of: '2026-06-30', total_text: '9.99', line_count: 1 },
    { version: VERSION, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', bucket: 'B1', age_basis: 'posting_date', as_of: '2026-06-30', total_text: '100', line_count: 10 },
    { version: VERSION, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', bucket: 'B0', age_basis: 'posting_date', as_of: '2026-06-30', total_text: '9007199254740993.126', line_count: 2 },
    { version: VERSION, company_code: 'S002', basis: 'DOCUMENT', currency: 'EUR', bucket: 'B1', age_basis: 'posting_date', as_of: '2026-06-30', total_text: null, line_count: 3 },
  ];
  const requests = [];
  await page.route(/\/odata\/v4\/payables-ageing\//, (route) => {
    const url = new URL(route.request().url());
    const query = url.searchParams;
    const entity = url.pathname.endsWith('/Coverage') ? 'Coverage' : url.pathname.endsWith('/Groups') ? 'Groups' : null;
    // Only the reads of rows are counted: the EUR totals the page also asks for are a function, with nothing to sort.
    if (!entity) return route.continue();
    requests.push({ path: url.pathname, query });
    const source = entity === 'Coverage' ? coverage : groups;
    const selected = query.get('companies');
    const scoped = selected === 'all' ? source : source.filter((row) => selected.split(',').includes(row.company_code));
    const skip = Number(query.get('$skip') ?? 0);
    return route.fulfill({ json: { value: scoped.slice(skip, skip + Number(query.get('$top') ?? 200)) } });
  });
  await page.goto('/#/report/payables-ageing');
  await expect(page.getByRole('heading', { level: 1, name: 'Payables Ageing' })).toBeVisible();
  await openScope(page);
  await chooseCompanies(page, ['S001', 'S002']);
  const panel = page.getByRole('region', { name: 'Payables Ageing report' });
  const coverageSelect = await expectSortControl(page, panel, 'Sort coverage rows by', 'source_rows:desc');
  const coverageTable = panel.getByRole('region', { name: 'Payables Ageing coverage table' });
  const coverageOrder = () => coverageTable.locator('tbody tr').evaluateAll((rows) => rows.map((row) => `${row.children[0].textContent}|${row.children[1].textContent}`));
  await expect.poll(coverageOrder).toEqual(['S002|DOCUMENT', 'S001|LOCAL', 'S001|DOCUMENT']);
  expect(requests[0].query.get('$orderby')).toBe('source_rows desc,company_code,basis,currency');
  expect(requests[1].query.get('$orderby')).toBe('company_code,basis,currency,bucket');

  await panel.getByRole('tab', { name: 'Rows' }).click();
  const groupsSelect = await expectSortControl(page, panel, 'Sort age-bucket groups by', 'total_text:desc');
  const groupsTable = panel.getByRole('region', { name: 'Payables Ageing groups table' });
  const groupOrder = () => groupsTable.locator('tbody tr').evaluateAll((rows) => rows.map((row) => `${row.children[0].textContent}|${row.children[3].textContent}`));
  await expect.poll(groupOrder).toEqual(['S001|B0', 'S001|B1', 'S002|B0', 'S002|B1']);
  await groupsSelect.selectOption('total_text:asc');
  await expect.poll(groupOrder).toEqual(['S002|B0', 'S001|B1', 'S001|B0', 'S002|B1']);

  const lineResponse = page.waitForResponse((response) => response.url().includes('/payables-ageing/Groups?')
    && new URL(response.url()).searchParams.get('$orderby') === 'line_count desc,company_code,basis,currency,bucket');
  await groupsSelect.selectOption('line_count:desc');
  await lineResponse;
  await expect.poll(groupOrder).toEqual(['S001|B1', 'S002|B1', 'S001|B0', 'S002|B0']);
  const lineRead = requests.filter(({ path }) => path.endsWith('/Groups')).at(-1);
  expect(lineRead.query.get('$skip')).toBe('0');
  expect(lineRead.query.get('expected_version')).toBe(String(VERSION));

  await panel.getByRole('tab', { name: 'Overview' }).click();
  const coverageSortResponse = page.waitForResponse((response) => response.url().includes('/payables-ageing/Coverage?')
    && new URL(response.url()).searchParams.get('$orderby') === 'company_code,basis,currency');
  await coverageSelect.selectOption('company_code:asc');
  await coverageSortResponse;
  await expect.poll(coverageOrder).toEqual(['S001|DOCUMENT', 'S001|LOCAL', 'S002|DOCUMENT']);
  await expectNoAxeViolations(page, panel);
});

test('Down Payment Chains summary defaults to company ordering for coverage and highest still_to_pay for groups with server $orderby', async ({ page }) => {
  const VERSION = 51;
  const coverage = [
    { version: VERSION, company_code: 'S002', period_from: '2026-01-01', period_through: '2026-03-31', running_from: '2026-01-01', running_through: '2026-03-31', chain_rows: 9, document_rows: 4, segment_rows: 5 },
    { version: VERSION, company_code: 'S001', period_from: '2026-01-01', period_through: '2026-03-31', running_from: '2026-01-01', running_through: '2026-03-31', chain_rows: 2, document_rows: 1, segment_rows: 1 },
  ];
  const groups = [
    { version: VERSION, company_code: 'S002', currency: 'JPY', certified_period: '300.000000', certified_running_total: '300.000000', awaiting_release: '0.000000', released: '0.000000', payable: '0.000000', retention_held: '0.000000', paid: '0.000000', still_to_pay: '5.000000', reconciliation_verdict: 'matched', awaiting_ledger: '0.000000', awaiting_control: '0.000000', awaiting_difference: '0.000000', awaiting_verdict: 'matched', retention_ledger: '0.000000', retention_control: '0.000000', retention_difference: '0.000000', retention_verdict: 'matched', contributing_row_keys: '[]' },
    { version: VERSION, company_code: 'S001', currency: 'USD', certified_period: '20.000000', certified_running_total: '20.000000', awaiting_release: '0.000000', released: '0.000000', payable: '0.000000', retention_held: '0.000000', paid: '0.000000', still_to_pay: '-1.000000', reconciliation_verdict: 'matched', awaiting_ledger: '0.000000', awaiting_control: '0.000000', awaiting_difference: '0.000000', awaiting_verdict: 'matched', retention_ledger: '0.000000', retention_control: '0.000000', retention_difference: '0.000000', retention_verdict: 'matched', contributing_row_keys: '[]' },
    { version: VERSION, company_code: 'S001', currency: 'EUR', certified_period: '10.000000', certified_running_total: '10.000000', awaiting_release: '0.000000', released: '0.000000', payable: '0.000000', retention_held: '0.000000', paid: '0.000000', still_to_pay: '50.000000', reconciliation_verdict: 'matched', awaiting_ledger: '0.000000', awaiting_control: '0.000000', awaiting_difference: '0.000000', awaiting_verdict: 'matched', retention_ledger: '0.000000', retention_control: '0.000000', retention_difference: '0.000000', retention_verdict: 'matched', contributing_row_keys: '[]' },
  ];
  const requests = [];
  await page.route(/\/odata\/v4\/down-payment-chains\//, (route) => {
    const url = new URL(route.request().url());
    const query = url.searchParams;
    requests.push({ path: url.pathname, query });
    const entity = url.pathname.endsWith('/Coverage') ? 'Coverage' : url.pathname.endsWith('/Groups') ? 'Groups' : null;
    if (!entity) return route.continue();
    const source = orderRows(entity === 'Coverage' ? coverage : groups, query.get('$orderby'));
    const selected = query.get('companies');
    const scoped = selected === 'all' ? source : source.filter((row) => selected.split(',').includes(row.company_code));
    const skip = Number(query.get('$skip') ?? 0);
    return route.fulfill({ json: { value: scoped.slice(skip, skip + Number(query.get('$top') ?? 200)) } });
  });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/down-payment-summary'; });
  await expect(page.getByText('Choose a scope to continue')).toBeVisible();
  await openScope(page);
  await chooseCompanies(page, ['S001', 'S002']);
  const panel = page.getByRole('region', { name: 'Down Payment Chains summary' });
  const coverageSelect = await expectSortControl(page, panel, 'Sort coverage rows by', 'company_code:asc');
  const groupsSelect = await expectSortControl(page, panel, 'Sort group rows by', 'still_to_pay:desc');
  const coverageTable = panel.getByRole('region', { name: 'Down Payment Chains coverage table' });
  const coverageOrder = () => coverageTable.locator('tbody tr th').allTextContents();
  await expect.poll(coverageOrder).toEqual(['S001', 'S002']);
  const amounts = panel.getByRole('region', { name: 'Down Payment Chains amounts table' });
  const diagnostics = panel.getByRole('region', { name: 'Down Payment Chains reconciliation diagnostics table' });
  const groupOrder = (table) => table.locator('tbody tr').evaluateAll((rows) => rows.map((row) => `${row.children[0].textContent}|${row.children[1].textContent}`));
  await expect.poll(() => groupOrder(amounts)).toEqual(['S001|EUR', 'S002|JPY', 'S001|USD']);
  await expect.poll(() => groupOrder(diagnostics)).toEqual(['S001|EUR', 'S002|JPY', 'S001|USD']);
  const reads = requests.filter(({ path }) => path.endsWith('/Coverage') || path.endsWith('/Groups'));
  expect(reads[0].query.get('$orderby')).toBe('company_code');
  expect(reads[1].query.get('$orderby')).toBe('still_to_pay desc,company_code,currency');

  const ascResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/down-payment-chains/Groups?')
    && new URL(response.url()).searchParams.get('$orderby') === 'still_to_pay,company_code,currency');
  await groupsSelect.selectOption('still_to_pay:asc');
  await ascResponse;
  await expect.poll(() => groupOrder(amounts)).toEqual(['S001|USD', 'S002|JPY', 'S001|EUR']);
  const coverageSortResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/down-payment-chains/Coverage?')
    && new URL(response.url()).searchParams.get('$orderby') === 'chain_rows desc,company_code');
  await coverageSelect.selectOption('chain_rows:desc');
  await coverageSortResponse;
  await expect.poll(coverageOrder).toEqual(['S002', 'S001']);
  await expectNoAxeViolations(page, panel);
});

test('Down Payment Chain List defaults to exact highest still_to_pay first and switches with allow-listed server $orderby', async ({ page }) => {
  const VERSION = 61;
  const chain = (company_code, currency, chain_id, still_to_pay, certified_period) => ({
    version: VERSION, company_code, currency, chain_id, purchase_order: '4500001', purchase_order_item: '10',
    vendor_code: 'V001', flags: '[]', certified_period, certified_running_total: certified_period,
    awaiting_release: '0.000000', released: '0.000000', payable: '0.000000', retention_held: '0.000000',
    paid: '0.000000', still_to_pay, contributing_row_keys: '[]',
  });
  const rows = [
    chain('S002', 'JPY', 'C300', '9007199254740992.999', '5.000000'),
    chain('S001', 'EUR', 'C100', '9007199254740993.126', '10.000000'),
    chain('S001', 'EUR', 'C101', '9007199254740993.125', '300.000000'),
  ];
  const requests = [];
  await page.route(/\/odata\/v4\/down-payment-chains\//, (route) => {
    const url = new URL(route.request().url());
    const query = url.searchParams;
    // Only the reads of chain rows are counted: the EUR totals the page also asks for are a function, with nothing to sort.
    if (!url.pathname.endsWith('/Chains')) return route.continue();
    requests.push({ path: url.pathname, query });
    const selected = query.get('companies');
    const scoped = selected === 'all' ? rows : rows.filter((row) => selected.split(',').includes(row.company_code));
    const skip = Number(query.get('$skip') ?? 0);
    return route.fulfill({ json: { value: scoped.slice(skip, skip + Number(query.get('$top') ?? 200)) } });
  });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/dpc-chain-list'; });
  await expect(page.getByText('Choose a scope to continue')).toBeVisible();
  await openScope(page);
  await chooseCompanies(page, ['S001', 'S002']);
  const panel = page.getByRole('region', { name: 'Down Payment Chain List', exact: true });
  const select = await expectSortControl(page, panel, 'Sort chains by', 'still_to_pay:desc');
  const table = panel.getByRole('region', { name: 'Down Payment Chain List table' });
  const chainOrder = () => table.locator('tbody tr td:nth-child(3)').allTextContents();
  await expect.poll(chainOrder).toEqual(['C100', 'C101', 'C300']);
  expect(requests[0].query.get('$orderby')).toBe('still_to_pay desc,company_code,currency,chain_id');

  const ascResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/down-payment-chains/Chains?')
    && new URL(response.url()).searchParams.get('$orderby') === 'still_to_pay,company_code,currency,chain_id'
    && new URL(response.url()).searchParams.get('$skip') === '0');
  await select.selectOption('still_to_pay:asc');
  await ascResponse;
  await expect.poll(chainOrder).toEqual(['C300', 'C101', 'C100']);

  const chainResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/down-payment-chains/Chains?')
    && new URL(response.url()).searchParams.get('$orderby') === 'chain_id,company_code,currency');
  await select.selectOption('chain_id:asc');
  await chainResponse;
  await expect.poll(chainOrder).toEqual(['C100', 'C101', 'C300']);
  await expectNoAxeViolations(page, panel);
});
