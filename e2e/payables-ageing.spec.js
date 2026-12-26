import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const VERSION = 12;
const LONG_TOTAL = '12345678901234567890.123456';

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function countAria(label, value, company, asOf = '30 Jun 2026') {
  const source = String(value);
  const status = source === '0' ? 'Published zero' : 'Published';
  return `${label}: ${source}; company ${company}; effective as of ${asOf}; status ${status}; exact source ${source}`;
}

function coverageRowName({ company, basis, currency, ageBasis = 'posting_date', asOf = '30 Jun 2026', source, open, cleared, eligible, zero }) {
  return new RegExp('^' + [
    company, basis, currency, ageBasis, asOf,
    countAria('Source rows', source, company, asOf),
    countAria('Open rows', open, company, asOf),
    countAria('Cleared rows', cleared, company, asOf),
    countAria('Eligible rows', eligible, company, asOf),
    countAria('Zero open rows', zero, company, asOf),
  ].map(escapeRegExp).join(' ') + '$');
}

function groupRowName({
  company, basis, currency, bucket, ageBasis = 'posting_date', asOf = '30 Jun 2026',
  totalText, display, lineCount,
}) {
  const amountAria = display ?? `${currency} ${totalText}`;
  const status = String(totalText) === '0.00' || String(totalText) === '0' ? 'Published zero' : 'Published';
  const lineAria = countAria('Lines', lineCount, company, asOf);
  const text = `${company} ${basis} ${currency} ${bucket} ${ageBasis} ${asOf} `
    + `Open amount: ${amountAria}; currency ${currency}; company ${company}; basis ${basis}; `
    + `effective as of ${asOf}; status ${status}; exact source ${totalText} ${lineAria}`;
  return new RegExp('^' + escapeRegExp(text) + '$');
}

const coverageRow = (company_code, more = {}) => ({
  version: VERSION, company_code, basis: 'DOCUMENT', currency: 'EUR',
  age_basis: 'posting_date', as_of: '2026-06-30',
  source_rows: 2, open_rows: 2, cleared_rows: 0, eligible_rows: 2, zero_open_rows: 0,
  ...more,
});

const groupRow = (company_code, basis, currency, bucket, total_text, line_count, more = {}) => ({
  version: VERSION, company_code, basis, currency, bucket,
  age_basis: 'posting_date', as_of: '2026-06-30', total_text, line_count,
  ...more,
});

async function mockPayablesAgeing(page, options = {}) {
  const requests = [];
  let failedGroups = false;
  let currentVersion = options.version ?? VERSION;
  const baseCoverage = options.coverage ?? [
    coverageRow('S001', { basis: 'DOCUMENT', currency: 'EUR', source_rows: 3, open_rows: 2, cleared_rows: 1, eligible_rows: 2, zero_open_rows: 0 }),
    coverageRow('S001', { basis: 'LOCAL', currency: 'EUR', source_rows: 1, open_rows: 1, cleared_rows: 0, eligible_rows: 1, zero_open_rows: 0 }),
    coverageRow('S002', { basis: 'DOCUMENT', currency: 'JPY', source_rows: 1, open_rows: 1, cleared_rows: 0, eligible_rows: 1, zero_open_rows: 0 }),
  ];
  const baseGroups = options.groups ?? [
    groupRow('S001', 'DOCUMENT', 'EUR', '0-30', LONG_TOTAL, 2),
    groupRow('S001', 'DOCUMENT', 'EUR', '31-60', '20.00', 1),
    groupRow('S001', 'LOCAL', 'EUR', '91+', '40.00', 1),
    groupRow('S002', 'DOCUMENT', 'JPY', '91+', '100', 1),
  ];
  await page.route(/\/odata\/v4\/payables-ageing\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    const query = url.searchParams;
    requests.push({ path, query });
    if (!path.endsWith('/Coverage') && !path.endsWith('/Groups')) return route.continue();
    if (options.unpublished) {
      return route.fulfill({
        status: 424, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Not published for this selection' } }),
      });
    }
    if (options.failGroupsOnce && path.endsWith('/Groups') && !failedGroups) {
      failedGroups = true;
      return route.fulfill({
        status: 409, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published publication changed' } }),
      });
    }
    const expected = query.get('expected_version');
    if (expected && expected !== String(currentVersion)) {
      return route.fulfill({
        status: 409, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published publication changed' } }),
      });
    }
    const source = path.endsWith('/Coverage') ? baseCoverage : baseGroups;
    const entity = source.map((row) => ({ ...row, version: currentVersion }));
    const selected = query.get('companies');
    const filter = query.get('$filter');
    const applyFilter = (rows) => {
      if (!filter) return rows;
      let filtered = rows;
      for (const predicate of filter.split(' and ')) {
        const match = /^(\w+) eq '([^']*)'$/.exec(predicate.trim());
        if (!match) continue;
        const [, field, value] = match;
        filtered = filtered.filter((row) => String(row[field]) === value);
      }
      return filtered;
    };
    const scoped = applyFilter(selected === 'all' || !selected
      ? entity
      : entity.filter((row) => selected.split(',').includes(row.company_code)));
    const skip = Number(query.get('$skip') ?? 0);
    const top = Number(query.get('$top') ?? 200);
    if (typeof options.beforeFulfill === 'function') await options.beforeFulfill({ path, query });
    try {
      return await route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ value: scoped.slice(skip, skip + top) }),
      });
    } catch {
      return undefined;
    }
  });
  return {
    requests,
    setVersion(next) { currentVersion = next; },
  };
}

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function applyCompanies(page, companies) {
  for (const company of companies) await page.getByRole('checkbox', { name: company, exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
}

async function openPayablesAgeing(page, companies = ['S001', 'S002']) {
  await page.goto('/#/report/payables-ageing');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Payables Ageing' })).toBeVisible();
  await openScope(page);
  await applyCompanies(page, companies);
  await expect(page.getByRole('region', { name: 'Payables Ageing report' })).toBeVisible();
}

const violations = (panel) => panel.evaluate(async (el) => (await el.ownerDocument.defaultView.axe.run(el))
  .violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) })));

test('ready publication shows exact coverage and age-bucket rows, verbatim basis, limits, no Group EUR and honest exports', async ({ page }) => {
  const mock = await mockPayablesAgeing(page);
  await openPayablesAgeing(page);
  const panel = page.getByRole('region', { name: 'Payables Ageing report' });

  await expect(panel.getByRole('link', { name: /Finance & Payables/ })).toHaveAttribute('href', '#/area/payables');
  await expect(panel.getByRole('heading', { name: 'How long have unpaid invoices been open?' })).toBeVisible();
  await expect(panel.getByText(/Open supplier invoice balances aged by posting date into whole-day buckets/)).toBeVisible();
  await expect(panel.getByRole('button', { name: '2 / 2 reporting' })).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Open amount by age bucket' })).toBeVisible();
  const figure = panel.locator('.payables-ageing-figure');
  await expect(figure).toContainText('posting_date');
  await expect(figure).toContainText('30 Jun 2026');
  await expect(figure).toContainText(/Aggregate groups only; no due-date implication/);
  await expect(panel.getByRole('heading', { name: 'Continue exploring' })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Invoice Timing' })).toHaveAttribute('href', '#/report/invoice-timing');
  await expect(panel.getByRole('link', { name: 'Paid' })).toHaveAttribute('href', '#/report/paid');
  await expect(panel.getByLabel('Search loaded rows')).toBeVisible();
  await expect(panel.getByText('Data version 12', { exact: true })).toBeVisible();
  await expect(panel.getByText('Applied company scope: S001, S002')).toBeVisible();
  await expect(panel.getByText('Synthetic aggregate publication · not SAP-certified', { exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: '2 / 2 reporting' })).toBeVisible();
  await expect(panel.getByText(/No full as-of reconstruction from cash, credits and clearing events/)).toBeVisible();
  await expect(panel.getByText(/no due-date ageing/i)).toBeVisible();
  await expect(panel.getByText(/AR is in the first finance pack is unclear/i)).toBeVisible();
  await expect(panel.getByText(/dashboard date range \(none selected\) does not filter this as-of publication/)).toBeVisible();
  await expect(panel.getByText(/no reporting-currency or group total is shown/i)).toBeVisible();
  await expect(panel.getByText(/Group EUR is converted by the server and has its own view/)).toBeVisible();
  // These rows are made up and the test server holds no EUR for them: the choice is there and cannot be taken.
  await expect(panel.getByRole('button', { name: 'Group EUR', exact: true })).toBeDisabled();
  await expect(panel.getByText('How is this calculated?')).toHaveCount(1);
  await panel.getByText('How is this calculated?').click();
  await expect(panel.getByText('Valuation', { exact: true })).toBeVisible();
  await expect(panel.getByText(/Finance decision 0\.9 must set the invoice-age basis/)).toBeVisible();

  const coverageTable = panel.getByRole('region', { name: 'Payables Ageing coverage table' });
  await expect(coverageTable.getByRole('row', { name: coverageRowName({ company: 'S001', basis: 'DOCUMENT', currency: 'EUR', source: 3, open: 2, cleared: 1, eligible: 2, zero: 0 }) })).toBeVisible();
  await expect(coverageTable.getByRole('row', { name: coverageRowName({ company: 'S001', basis: 'LOCAL', currency: 'EUR', source: 1, open: 1, cleared: 0, eligible: 1, zero: 0 }) })).toBeVisible();
  await expect(coverageTable.getByRole('row', { name: coverageRowName({ company: 'S002', basis: 'DOCUMENT', currency: 'JPY', source: 1, open: 1, cleared: 0, eligible: 1, zero: 0 }) })).toBeVisible();

  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);

  await panel.getByRole('tab', { name: 'Rows' }).click();
  const groupsTable = panel.getByRole('region', { name: 'Payables Ageing groups table' });
  for (const name of [
    groupRowName({ company: 'S001', basis: 'DOCUMENT', currency: 'EUR', bucket: '0-30', totalText: LONG_TOTAL, display: 'EUR 12,345,678,901,234,567,890.12 (exact EUR 12,345,678,901,234,567,890.123456)', lineCount: 2 }),
    groupRowName({ company: 'S001', basis: 'DOCUMENT', currency: 'EUR', bucket: '31-60', totalText: '20.00', display: 'EUR 20.00', lineCount: 1 }),
    groupRowName({ company: 'S001', basis: 'LOCAL', currency: 'EUR', bucket: '91+', totalText: '40.00', display: 'EUR 40.00', lineCount: 1 }),
    groupRowName({ company: 'S002', basis: 'DOCUMENT', currency: 'JPY', bucket: '91+', totalText: '100', display: 'JPY 100.00', lineCount: 1 }),
  ]) await expect(groupsTable.getByRole('row', { name })).toBeVisible();
  await expect(groupsTable.locator('tbody tr')).toHaveCount(4);
  await expect(groupsTable.locator('tfoot')).toHaveCount(0);
  await expect(panel.getByText(/rows are not summed, netted, converted or combined across currencies or buckets/i)).toBeVisible();
  expect(await violations(panel)).toEqual([]);

  const coverageReads = mock.requests.filter(({ path }) => path.endsWith('/Coverage'));
  const groupReads = mock.requests.filter(({ path }) => path.endsWith('/Groups'));
  expect(coverageReads).toHaveLength(1);
  expect(groupReads).toHaveLength(1);
  expect(coverageReads[0].query.get('companies')).toBe('S001,S002');
  expect(coverageReads[0].query.get('expected_version')).toBeNull();
  expect(coverageReads[0].query.get('$select')).toContain('age_basis');
  expect(coverageReads[0].query.get('$select')).toContain('as_of');
  expect(coverageReads[0].query.get('$select')).not.toMatch(/name/i);
  expect(groupReads[0].query.get('companies')).toBe('S001,S002');
  expect(groupReads[0].query.get('expected_version')).toBe('12');
  expect(groupReads[0].query.get('$orderby')).toBe('company_code,basis,currency,bucket');
  expect(groupReads[0].query.get('$select')).toContain('total_text');
  expect(groupReads[0].query.get('$select')).toContain('line_count');

  await panel.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByText('Exports are not available for Payables Ageing. This report has no export functions, so no CSV or Excel file can be produced from this screen.')).toBeVisible();
  await expect(panel.getByRole('button', { name: /CSV|Excel|export/i })).toHaveCount(0);
});

test('visible sort controls default to highest source_rows and exact highest total_text, with allow-listed $orderby on server-backed fields', async ({ page }) => {
  const mock = await mockPayablesAgeing(page, {
    coverage: [
      coverageRow('S001', { basis: 'DOCUMENT', currency: 'EUR', source_rows: 1 }),
      coverageRow('S001', { basis: 'LOCAL', currency: 'EUR', source_rows: 5 }),
      coverageRow('S002', { basis: 'DOCUMENT', currency: 'JPY', source_rows: 3 }),
    ],
    groups: [
      groupRow('S001', 'DOCUMENT', 'EUR', 'B0', '9007199254740993.126', 2),
      groupRow('S001', 'DOCUMENT', 'EUR', 'B1', '100', 10),
      groupRow('S002', 'DOCUMENT', 'JPY', 'B0', '9.99', 1),
      groupRow('S002', 'DOCUMENT', 'JPY', 'B1', null, 3),
    ],
  });
  await openPayablesAgeing(page);
  const panel = page.getByRole('region', { name: 'Payables Ageing report' });
  const coverageSelect = panel.getByLabel('Sort coverage rows by');
  await expect(coverageSelect).toHaveValue('source_rows:desc');
  const coverageTable = panel.getByRole('region', { name: 'Payables Ageing coverage table' });
  const coverageOrder = () => coverageTable.locator('tbody tr').evaluateAll((rows) => rows.map((row) => `${row.children[0].textContent}|${row.children[1].textContent}|${row.children[2].textContent}`));
  await expect.poll(coverageOrder).toEqual(['S001|LOCAL|EUR', 'S002|DOCUMENT|JPY', 'S001|DOCUMENT|EUR']);
  const initialCoverage = mock.requests.find(({ path }) => path.endsWith('/Coverage'));
  expect(initialCoverage.query.get('$orderby')).toBe('source_rows desc,company_code,basis,currency');
  const initialGroups = mock.requests.find(({ path }) => path.endsWith('/Groups'));
  expect(initialGroups.query.get('$orderby')).toBe('company_code,basis,currency,bucket');

  const coverageSort = page.waitForResponse((response) => response.url().includes('/payables-ageing/Coverage?')
    && new URL(response.url()).searchParams.get('$orderby') === 'company_code,basis,currency');
  await coverageSelect.selectOption('company_code:asc');
  await coverageSort;
  await expect.poll(coverageOrder).toEqual(['S001|DOCUMENT|EUR', 'S001|LOCAL|EUR', 'S002|DOCUMENT|JPY']);
  const companyCoverage = mock.requests.filter(({ path }) => path.endsWith('/Coverage')).at(-1);
  expect(companyCoverage.query.get('$skip')).toBe('0');
  expect(companyCoverage.query.get('expected_version')).toBe('12');

  await panel.getByRole('tab', { name: 'Rows' }).click();
  const groupsSelect = panel.getByLabel('Sort age-bucket groups by');
  await expect(groupsSelect).toHaveValue('total_text:desc');
  const groupsTable = panel.getByRole('region', { name: 'Payables Ageing groups table' });
  const groupOrder = () => groupsTable.locator('tbody tr').evaluateAll((rows) => rows.map((row) => `${row.children[0].textContent}|${row.children[3].textContent}`));
  await expect.poll(groupOrder).toEqual(['S001|B0', 'S001|B1', 'S002|B0', 'S002|B1']);
  await groupsSelect.selectOption('total_text:asc');
  await expect.poll(groupOrder).toEqual(['S002|B0', 'S001|B1', 'S001|B0', 'S002|B1']);

  const lineSort = page.waitForResponse((response) => response.url().includes('/payables-ageing/Groups?')
    && new URL(response.url()).searchParams.get('$orderby') === 'line_count desc,company_code,basis,currency,bucket');
  await groupsSelect.selectOption('line_count:desc');
  await lineSort;
  await expect.poll(groupOrder).toEqual(['S001|B1', 'S002|B1', 'S001|B0', 'S002|B0']);
  const lineRead = mock.requests.filter(({ path }) => path.endsWith('/Groups')).at(-1);
  expect(lineRead.query.get('$skip')).toBe('0');
  expect(lineRead.query.get('expected_version')).toBe('12');

  const bucketSort = page.waitForResponse((response) => response.url().includes('/payables-ageing/Groups?')
    && new URL(response.url()).searchParams.get('$orderby') === 'company_code,basis,currency,bucket');
  await groupsSelect.selectOption('company_code:asc');
  await bucketSort;
  await expect.poll(groupOrder).toEqual(['S001|B0', 'S001|B1', 'S002|B0', 'S002|B1']);
});

test('exact total sorting says it covers loaded rows while more groups remain and clears the note after loading them all', async ({ page }) => {
  await mockPayablesAgeing(page, { groups: createAgeingGroups(201) });
  await openPayablesAgeing(page);
  const panel = page.getByRole('region', { name: 'Payables Ageing report' });
  await panel.getByRole('tab', { name: 'Rows' }).click();
  const groupsTable = panel.getByRole('region', { name: 'Payables Ageing groups table' });
  // AUD-67: the loaded rows are drawn 50 at a time.
  await expect(groupsTable.locator('tbody tr')).toHaveCount(50);
  await expect(panel.getByText('Age-bucket groups 1 to 50 of 200 loaded')).toBeVisible();
  await expect(panel.getByText('Total sorting applies to the 200 loaded group rows; more rows are available with More groups.')).toBeVisible();
  await panel.getByRole('button', { name: 'More groups' }).click();
  await expect(panel.getByText('Age-bucket groups 201 to 201 of 201 loaded')).toBeVisible();
  await expect(groupsTable.locator('tbody tr')).toHaveCount(1);
  await expect(panel.getByText(/Total sorting applies to the/)).toHaveCount(0);
});

test('partial publication shows a missing age basis as pending and does not invent groups for a coverage-only company', async ({ page }) => {
  await mockPayablesAgeing(page, {
    coverage: [
      coverageRow('S001', { source_rows: 3, open_rows: 2, cleared_rows: 1, eligible_rows: 2, zero_open_rows: 0 }),
      (() => {
        const pending = coverageRow('S002', {
          basis: 'DOCUMENT', currency: 'JPY', source_rows: 1, open_rows: 0, cleared_rows: 1, eligible_rows: 0, zero_open_rows: 0,
        });
        delete pending.age_basis;
        return pending;
      })(),
    ],
    groups: [groupRow('S001', 'DOCUMENT', 'EUR', '0-30', '10.25', 1)],
  });
  await openPayablesAgeing(page);
  const panel = page.getByRole('region', { name: 'Payables Ageing report' });
  await expect(panel.getByText('Data version 12')).toBeVisible();
  const coverageTable = panel.getByRole('region', { name: 'Payables Ageing coverage table' });
  await expect(coverageTable.getByRole('row', { name: coverageRowName({ company: 'S002', basis: 'DOCUMENT', currency: 'JPY', ageBasis: 'Finance basis decision pending', source: 1, open: 0, cleared: 1, eligible: 0, zero: 0 }) })).toBeVisible();
  const s002 = coverageTable.getByRole('row', { name: /S002/ });
  await expect(s002).toContainText('Finance basis decision pending');
  await expect(s002).not.toContainText('posting_date');

  await panel.getByRole('tab', { name: 'Rows' }).click();
  const groupsTable = panel.getByRole('region', { name: 'Payables Ageing groups table' });
  await expect(groupsTable.locator('tbody tr')).toHaveCount(1);
  await expect(groupsTable.getByRole('row', { name: groupRowName({ company: 'S001', basis: 'DOCUMENT', currency: 'EUR', bucket: '0-30', totalText: '10.25', display: 'EUR 10.25', lineCount: 1 }) })).toBeVisible();
  await expect(groupsTable.getByRole('row', { name: /S002/ })).toHaveCount(0);
  await expect(panel.getByText(/Empty rows do not establish a zero/i)).toHaveCount(0);
});

// Group EUR can be chosen only when the server has it, so the page asks for the EUR totals too. That read is a
// function: its companies stand in the address, not in the query.
const eurReads = (requests) => requests.map(({ path }) => path.split('/').pop()).filter((name) => name.startsWith('totalsEur('));
const entityReads = (requests) => requests.filter(({ path }) => !path.includes('/totalsEur('));

test('unpublished selection shows the 424 not-published state and no rows', async ({ page }) => {
  const mock = await mockPayablesAgeing(page, { unpublished: true });
  await openPayablesAgeing(page);
  const panel = page.getByRole('region', { name: 'Payables Ageing report' });
  await expect(panel.getByText('Not published for this selection', { exact: true })).toBeVisible();
  // AUD-72: said once, not repeated in the sentence under the heading.
  await expect(panel.getByText(/Not published for this selection/)).toHaveCount(1);
  await expect(panel.getByText(/SourceNotPublished/)).toHaveCount(0);
  // AUD-26: plain wording; no code or status on a business screen.
  await expect(panel).toContainText('Ask your dashboard administrator');
  await expect(panel).not.toContainText('HTTP 424');
  await expect(panel).not.toContainText('Not loaded yet');
  await expect(panel).not.toContainText('No published data is available');
  await expect(panel.getByText('Applied company scope: S001, S002')).toBeVisible();
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('alert')).toHaveCount(0);
  expect(entityReads(mock.requests)).toHaveLength(1);
  expect(entityReads(mock.requests)[0].path.endsWith('/Coverage')).toBe(true);
  expect(eurReads(mock.requests)).toEqual(["totalsEur(companies='S001,S002')"]);
  await panel.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByRole('button', { name: /CSV|Excel|export/i })).toHaveCount(0);
});

test('409 while loading withholds the publication and refresh recovers', async ({ page }) => {
  const mock = await mockPayablesAgeing(page, { failGroupsOnce: true });
  await openPayablesAgeing(page);
  const panel = page.getByRole('region', { name: 'Payables Ageing report' });
  const stale = panel.locator('.report-state-panel[data-state="stale"]');
  await expect(stale).toContainText('The publication version changed while this report was loading or paging. Previous values are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(stale.getByRole('button', { name: 'Refresh report' })).toBeVisible();
  const groupsReadsBefore = mock.requests.filter(({ path }) => path.endsWith('/Groups')).length;
  await stale.getByRole('button', { name: 'Refresh report' }).click();
  await expect(panel.getByText('Data version 12')).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Payables Ageing coverage table' }).getByRole('row', { name: /S001/ }).first()).toBeVisible();
  expect(mock.requests.filter(({ path }) => path.endsWith('/Groups')).length).toBeGreaterThan(groupsReadsBefore);
});

test('a copied link carries no company list and asks for a fresh scope before reading, then reads only the chosen company', async ({ page, context }) => {
  const firstMock = await mockPayablesAgeing(page);
  await openPayablesAgeing(page, ['S001']);
  const panel = page.getByRole('region', { name: 'Payables Ageing report' });
  await expect(panel.getByRole('region', { name: 'Payables Ageing coverage table' }).getByRole('row', { name: /S001/ }).first()).toBeVisible();
  await expect(panel.getByText('S002', { exact: true })).toHaveCount(0);
  expect(entityReads(firstMock.requests).every(({ query }) => query.get('companies') === 'S001')).toBe(true);
  expect(eurReads(firstMock.requests)).toEqual(["totalsEur(companies='S001')"]);
  expect(page.url()).not.toContain('companies');
  expect(page.url()).toContain('#/report/payables-ageing');

  const copied = await context.newPage();
  const copiedMock = await mockPayablesAgeing(copied);
  await copied.goto('/#/report/payables-ageing');
  await expect(copied.getByRole('heading', { level: 1, name: 'Payables Ageing' })).toBeVisible();
  await expect(copied.getByRole('button', { name: 'Choose scope', exact: true })).toBeVisible();
  expect(copiedMock.requests).toHaveLength(0);
  expect(copied.url()).not.toContain('companies');

  const copiedPanel = copied.getByRole('region', { name: 'Payables Ageing report' });
  await copied.getByRole('button', { name: 'Choose scope', exact: true }).click();
  await applyCompanies(copied, ['S002']);
  await expect(copiedPanel.getByText('Data version 12')).toBeVisible();
  await expect(copiedPanel.getByText('Applied company scope: S002')).toBeVisible();
  const copiedCoverage = copiedPanel.getByRole('region', { name: 'Payables Ageing coverage table' });
  await expect(copiedCoverage.getByRole('row', { name: /S002 DOCUMENT JPY/ })).toBeVisible();
  await expect(copiedCoverage.getByRole('row', { name: /S001/ })).toHaveCount(0);
  expect(entityReads(copiedMock.requests).length).toBeGreaterThan(0);
  expect(entityReads(copiedMock.requests).every(({ query }) => query.get('companies') === 'S002')).toBe(true);
  expect(eurReads(copiedMock.requests)).toEqual(["totalsEur(companies='S002')"]);
  expect(copied.url()).not.toContain('companies');
});

test('Payables Ageing filters run on the server, the chart drills to an age bucket and loaded-row search narrows only loaded rows', async ({ page }) => {
  await mockPayablesAgeing(page);
  await openPayablesAgeing(page);
  const panel = page.getByRole('region', { name: 'Payables Ageing report' });

  const search = panel.getByLabel('Search loaded rows');
  await search.fill('S002');
  const coverageTable = panel.getByRole('region', { name: 'Payables Ageing coverage table' });
  await expect(coverageTable.locator('tbody tr')).toHaveCount(1);
  await expect(coverageTable.getByRole('row', { name: /S002/ })).toBeVisible();
  await search.fill('no-such-row');
  await expect(panel.getByText('No loaded coverage rows match this loaded-row search.')).toBeVisible();
  // AUD-52: the date is found as the screen writes it and as it is stored.
  for (const date of ['30 Jun 2026', '2026-06-30']) {
    await search.fill(date);
    await expect(coverageTable.locator('tbody tr')).toHaveCount(3);
  }
  await search.fill('');
  await expect(coverageTable.locator('tbody tr')).toHaveCount(3);

  await panel.getByRole('group', { name: 'Basis filter' }).getByRole('button', { name: 'Document' }).click();
  const filteredCoverage = page.waitForResponse((response) => response.url().includes('/payables-ageing/Coverage?')
    && new URL(response.url()).searchParams.get('$filter') === "basis eq 'DOCUMENT'");
  const filteredGroups = page.waitForResponse((response) => response.url().includes('/payables-ageing/Groups?')
    && new URL(response.url()).searchParams.get('$filter') === "basis eq 'DOCUMENT'");
  await panel.getByRole('button', { name: 'Apply filters' }).click();
  await filteredCoverage;
  await filteredGroups;
  await expect(panel.getByText('Basis: Document')).toBeVisible();
  await expect(panel.getByRole('button', { name: '2 / 2 reporting' })).toBeVisible();

  const chartBar = panel.locator('.report-chart-bar').first();
  const bucketRequest = page.waitForResponse((response) => response.url().includes('/payables-ageing/Groups?')
    && (new URL(response.url()).searchParams.get('$filter') ?? '').includes("bucket eq '0-30'"));
  await chartBar.click();
  await bucketRequest;
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByText('Age bucket: 0-30')).toBeVisible();
  const groupsTable = panel.getByRole('region', { name: 'Payables Ageing groups table' });
  await expect(groupsTable.locator('tbody tr')).toHaveCount(1);
  await expect(groupsTable.getByRole('row', { name: groupRowName({ company: 'S001', basis: 'DOCUMENT', currency: 'EUR', bucket: '0-30', totalText: LONG_TOTAL, display: 'EUR 12,345,678,901,234,567,890.12 (exact EUR 12,345,678,901,234,567,890.123456)', lineCount: 2 }) })).toBeVisible();

  const cleared = page.waitForResponse((response) => response.url().includes('/payables-ageing/Groups?')
    && !new URL(response.url()).searchParams.get('$filter'));
  await panel.getByRole('button', { name: 'Clear', exact: true }).click();
  await cleared;
  await expect(panel.getByText('Basis: Document')).toHaveCount(0);
  await expect(panel.getByText('Age bucket: 0-30')).toHaveCount(0);
  await expect(groupsTable.locator('tbody tr')).toHaveCount(4);
});

function chartBar(panel, company, basis, currency, bucket) {
  return panel.getByRole('button', {
    name: new RegExp(`Filter rows by company ${company}, basis ${basis}, currency ${currency}, age bucket ${bucket}\\.`),
  });
}

async function waitFiltered(page, entity, filter) {
  return page.waitForResponse((response) => {
    if (!response.url().includes(`/payables-ageing/${entity}?`)) return false;
    return new URL(response.url()).searchParams.get('$filter') === filter;
  });
}

test('chart bar applies company, basis, currency and bucket so a shared bucket in another company/currency is excluded', async ({ page }) => {
  const mock = await mockPayablesAgeing(page, {
    groups: [
      groupRow('S001', 'DOCUMENT', 'EUR', '0-30', LONG_TOTAL, 2),
      groupRow('S001', 'DOCUMENT', 'EUR', '31-60', '20.00', 1),
      groupRow('S001', 'LOCAL', 'EUR', '91+', '40.00', 1),
      groupRow('S002', 'DOCUMENT', 'JPY', '0-30', '100', 1),
    ],
  });
  await openPayablesAgeing(page);
  const panel = page.getByRole('region', { name: 'Payables Ageing report' });
  await panel.getByRole('group', { name: 'Basis filter' }).getByRole('button', { name: 'Document' }).click();
  const coverageFiltered = waitFiltered(page, 'Coverage', "basis eq 'DOCUMENT'");
  const groupsFiltered = waitFiltered(page, 'Groups', "basis eq 'DOCUMENT'");
  await panel.getByRole('button', { name: 'Apply filters' }).click();
  await Promise.all([coverageFiltered, groupsFiltered]);

  // Click the first chart bar (S001 Document EUR 0-30). This is the old-code
  // regression: only the bucket was applied, so S002 Document JPY 0-30 returned too.
  await panel.locator('.report-chart-bar').first().click();
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  const groupsTable = panel.getByRole('region', { name: 'Payables Ageing groups table' });
  await expect(groupsTable.locator('tbody tr')).toHaveCount(1);
  await expect(groupsTable.getByRole('row', { name: groupRowName({ company: 'S001', basis: 'DOCUMENT', currency: 'EUR', bucket: '0-30', totalText: LONG_TOTAL, display: 'EUR 12,345,678,901,234,567,890.12 (exact EUR 12,345,678,901,234,567,890.123456)', lineCount: 2 }) })).toBeVisible();
  await expect(groupsTable.getByRole('row', { name: /S002/ })).toHaveCount(0);

  const coverageRequest = mock.requests.filter(({ path }) => path.endsWith('/Coverage')).at(-1);
  const groupsRequest = mock.requests.filter(({ path }) => path.endsWith('/Groups')).at(-1);
  expect(coverageRequest.query.get('companies')).toBe('S001,S002');
  expect(coverageRequest.query.get('$filter')).toBe("company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR'");
  expect(coverageRequest.query.get('expected_version')).toBe('12');
  expect(coverageRequest.query.get('$skip')).toBe('0');
  expect(coverageRequest.query.get('$top')).toBe('200');
  expect(groupsRequest.query.get('companies')).toBe('S001,S002');
  expect(groupsRequest.query.get('$filter')).toBe("company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR' and bucket eq '0-30'");
  expect(groupsRequest.query.get('expected_version')).toBe('12');
  expect(groupsRequest.query.get('$skip')).toBe('0');
  expect(groupsRequest.query.get('$top')).toBe('200');

  for (const chip of ['Company: S001', 'Basis: Document', 'Currency: EUR', 'Age bucket: 0-30']) {
    await expect(panel.locator('.report-frame-filter-chip').filter({ hasText: chip })).toBeVisible();
  }
  await panel.getByRole('tab', { name: 'Overview' }).click();
  const coverageTable = panel.getByRole('region', { name: 'Payables Ageing coverage table' });
  await expect(coverageTable.locator('tbody tr')).toHaveCount(1);
  await expect(coverageTable.getByRole('row', { name: /S001 DOCUMENT EUR/ })).toBeVisible();
  await expect(coverageTable.getByRole('row', { name: /S002/ })).toHaveCount(0);
  await expect(panel.getByText(/Loaded: 1 coverage rows \(Coverage has no age-bucket field; bucket applies to Groups only\) · 1 age-bucket groups/)).toBeVisible();
  await expect(panel.getByRole('button', { name: '1 / 1 reporting' })).toBeVisible();

  await panel.getByRole('button', { name: '1 / 1 reporting' }).click();
  const coverageDialog = page.getByRole('dialog', { name: 'Report coverage' });
  await expect(coverageDialog).toContainText('Applied slice: company S001 · basis Document · currency EUR; age bucket 0-30 applies to Groups only because Coverage has no age-bucket field.');
  await expect(coverageDialog).toContainText('S001');
  await coverageDialog.getByRole('button', { name: 'Close report coverage' }).click();

  await panel.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByText(/Applied export scope: company scope S001, S002; report filters: Company: S001 · Basis: Document · Currency: EUR · Age bucket: 0-30\./)).toBeVisible();
  await expect(panel.getByText('Exports are not available for Payables Ageing. This report has no export functions, so no CSV or Excel file can be produced from this screen.')).toBeVisible();
  await expect(panel.getByRole('button', { name: /CSV|Excel|export/i })).toHaveCount(0);
});

test('same bucket stays separate for same company multiple currencies, same currency multiple companies and different bases', async ({ page }) => {
  const mock = await mockPayablesAgeing(page, {
    coverage: [
      coverageRow('S001', { basis: 'DOCUMENT', currency: 'EUR' }),
      coverageRow('S001', { basis: 'DOCUMENT', currency: 'JPY' }),
      coverageRow('S002', { basis: 'DOCUMENT', currency: 'EUR' }),
      coverageRow('S001', { basis: 'LOCAL', currency: 'EUR' }),
    ],
    groups: [
      groupRow('S001', 'DOCUMENT', 'EUR', '0-30', '10.00', 1),
      groupRow('S001', 'DOCUMENT', 'JPY', '0-30', '20', 1),
      groupRow('S002', 'DOCUMENT', 'EUR', '0-30', '30.00', 1),
      groupRow('S001', 'LOCAL', 'EUR', '0-30', '40.00', 1),
    ],
  });
  await openPayablesAgeing(page);
  const panel = page.getByRole('region', { name: 'Payables Ageing report' });
  await expect(panel.locator('.report-chart-bar')).toHaveCount(4);

  const coverageFiltered = waitFiltered(page, 'Coverage', "company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR'");
  const groupsFiltered = waitFiltered(page, 'Groups', "company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR' and bucket eq '0-30'");
  await chartBar(panel, 'S001', 'Document', 'EUR', '0-30').click();
  await Promise.all([coverageFiltered, groupsFiltered]);
  const groupsTable = panel.getByRole('region', { name: 'Payables Ageing groups table' });
  await expect(groupsTable.locator('tbody tr')).toHaveCount(1);
  await expect(groupsTable.getByRole('row', { name: groupRowName({ company: 'S001', basis: 'DOCUMENT', currency: 'EUR', bucket: '0-30', totalText: '10.00', display: 'EUR 10.00', lineCount: 1 }) })).toBeVisible();
  await panel.getByRole('tab', { name: 'Overview' }).click();
  const coverageTable = panel.getByRole('region', { name: 'Payables Ageing coverage table' });
  await expect(coverageTable.locator('tbody tr')).toHaveCount(1);
  await expect(coverageTable.getByRole('row', { name: /S001 DOCUMENT EUR/ })).toBeVisible();
  for (const rejected of [/JPY/, /S002/, /LOCAL/]) {
    await expect(groupsTable.getByRole('row', { name: rejected })).toHaveCount(0);
    await expect(coverageTable.getByRole('row', { name: rejected })).toHaveCount(0);
  }
  const groupsRequest = mock.requests.filter(({ path }) => path.endsWith('/Groups')).at(-1);
  expect(groupsRequest.query.get('$filter')).toBe("company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR' and bucket eq '0-30'");

  const cleared = waitFiltered(page, 'Groups', null);
  await panel.getByRole('button', { name: 'Clear', exact: true }).click();
  await cleared;
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await expect(groupsTable.locator('tbody tr')).toHaveCount(4);
  await expect(panel.getByText('Company: S001')).toHaveCount(0);
  await expect(panel.getByText('Age bucket: 0-30')).toHaveCount(0);
});

test('negative and zero published amounts stay exact and slice the chart without browser arithmetic', async ({ page }) => {
  await mockPayablesAgeing(page, {
    groups: [
      groupRow('S001', 'DOCUMENT', 'EUR', '0-30', '-25.50', 2),
      groupRow('S001', 'DOCUMENT', 'EUR', '31-60', '0.00', 0),
      groupRow('S002', 'DOCUMENT', 'JPY', '0-30', '125', 1),
    ],
  });
  await openPayablesAgeing(page);
  const panel = page.getByRole('region', { name: 'Payables Ageing report' });
  await expect(panel.locator('.report-chart-bar')).toHaveCount(3);
  await expect(panel.getByText('EUR (25.50)', { exact: true })).toBeVisible();
  await expect(panel.getByText('EUR 0.00', { exact: true })).toBeVisible();

  const negativeGroups = waitFiltered(page, 'Groups', "company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR' and bucket eq '0-30'");
  await chartBar(panel, 'S001', 'Document', 'EUR', '0-30').click();
  await negativeGroups;
  const groupsTable = panel.getByRole('region', { name: 'Payables Ageing groups table' });
  await expect(groupsTable.locator('tbody tr')).toHaveCount(1);
  await expect(groupsTable.getByRole('row', { name: groupRowName({ company: 'S001', basis: 'DOCUMENT', currency: 'EUR', bucket: '0-30', totalText: '-25.50', display: 'EUR (25.50)', lineCount: 2 }) })).toBeVisible();

  const clearedCoverage = waitFiltered(page, 'Coverage', null);
  const clearedGroups = waitFiltered(page, 'Groups', null);
  await panel.getByRole('button', { name: 'Clear', exact: true }).click();
  await Promise.all([clearedCoverage, clearedGroups]);
  await panel.getByRole('tab', { name: 'Overview' }).click();
  await expect(panel.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  const zeroGroups = waitFiltered(page, 'Groups', "company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR' and bucket eq '31-60'");
  await chartBar(panel, 'S001', 'Document', 'EUR', '31-60').click();
  await zeroGroups;
  await expect(groupsTable.locator('tbody tr')).toHaveCount(1);
  await expect(groupsTable.getByRole('row', { name: groupRowName({ company: 'S001', basis: 'DOCUMENT', currency: 'EUR', bucket: '31-60', totalText: '0.00', display: 'EUR 0.00', lineCount: 0 }) })).toBeVisible();
  await expect(panel.getByText('No age-bucket groups were returned for the applied slice.', { exact: false })).toHaveCount(0);
  await expect(panel.getByText('Age bucket: 31-60')).toBeVisible();
});

test('a chart slice with no coverage row is shown honestly and pinned to the publication version', async ({ page }) => {
  const mock = await mockPayablesAgeing(page, {
    coverage: [coverageRow('S002', { basis: 'DOCUMENT', currency: 'JPY', source_rows: 1, open_rows: 1, cleared_rows: 0, eligible_rows: 1, zero_open_rows: 0 })],
    groups: [
      groupRow('S001', 'DOCUMENT', 'EUR', '0-30', '10.00', 1),
      groupRow('S002', 'DOCUMENT', 'JPY', '0-30', '100', 1),
    ],
  });
  await openPayablesAgeing(page);
  const panel = page.getByRole('region', { name: 'Payables Ageing report' });
  const groupsFiltered = waitFiltered(page, 'Groups', "company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR' and bucket eq '0-30'");
  const coverageFiltered = waitFiltered(page, 'Coverage', "company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR'");
  await chartBar(panel, 'S001', 'Document', 'EUR', '0-30').click();
  await Promise.all([groupsFiltered, coverageFiltered]);
  const groupsTable = panel.getByRole('region', { name: 'Payables Ageing groups table' });
  await expect(groupsTable.locator('tbody tr')).toHaveCount(1);
  await expect(groupsTable.getByRole('row', { name: groupRowName({ company: 'S001', basis: 'DOCUMENT', currency: 'EUR', bucket: '0-30', totalText: '10.00', display: 'EUR 10.00', lineCount: 1 }) })).toBeVisible();
  await panel.getByRole('tab', { name: 'Overview' }).click();
  await expect(panel.getByText('No coverage rows were returned for the applied slice. Empty rows do not establish a zero open position or a published age basis.')).toBeVisible();
  await expect(panel.getByRole('button', { name: '0 / 1 reporting' })).toBeVisible();
  await expect(panel.getByText('Data version 12', { exact: true })).toBeVisible();

  const coverageRequest = mock.requests.filter(({ path }) => path.endsWith('/Coverage')).at(-1);
  const groupsRequest = mock.requests.filter(({ path }) => path.endsWith('/Groups')).at(-1);
  expect(coverageRequest.query.get('$filter')).toBe("company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR'");
  expect(coverageRequest.query.get('expected_version')).toBe('12');
  expect(coverageRequest.query.get('$skip')).toBe('0');
  expect(groupsRequest.query.get('$filter')).toBe("company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR' and bucket eq '0-30'");
  expect(groupsRequest.query.get('expected_version')).toBe('12');
  expect(groupsRequest.query.get('$skip')).toBe('0');

  await panel.getByRole('button', { name: '0 / 1 reporting' }).click();
  const dialog = page.getByRole('dialog', { name: 'Report coverage' });
  await expect(dialog).toContainText('Applied slice: company S001 · basis Document · currency EUR; age bucket 0-30 applies to Groups only because Coverage has no age-bucket field.');
  await expect(dialog).toContainText('No coverage row returned');
  await expect(dialog).toContainText('Coverage has no age-bucket field');
  await dialog.getByRole('button', { name: 'Close report coverage' }).click();
});

test('a publication version change during a chart filter withholds rows and refresh recovers the new pinned slice', async ({ page }) => {
  const mock = await mockPayablesAgeing(page);
  await openPayablesAgeing(page);
  const panel = page.getByRole('region', { name: 'Payables Ageing report' });
  await expect(panel.getByText('Data version 12', { exact: true })).toBeVisible();
  mock.setVersion(13);

  const conflicted = waitFiltered(page, 'Coverage', "company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR'");
  await panel.locator('.report-chart-bar').first().click();
  const conflictResponse = await conflicted;
  expect(conflictResponse.status()).toBe(409);
  const conflictStale = panel.locator('.report-state-panel[data-state="stale"]');
  await expect(conflictStale).toContainText('The publication version changed while this report was loading or paging. Previous values are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Refresh report' })).toBeVisible();
  const conflictRequest = mock.requests.filter(({ path }) => path.endsWith('/Coverage')).at(-1);
  expect(conflictRequest.query.get('$filter')).toBe("company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR'");
  expect(conflictRequest.query.get('expected_version')).toBe('12');

  const refreshedCoverage = page.waitForResponse((response) => {
    if (!response.url().includes('/payables-ageing/Coverage?')) return false;
    const query = new URL(response.url()).searchParams;
    return query.get('$filter') === "company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR'"
      && query.get('expected_version') === null;
  });
  const refreshedGroups = page.waitForResponse((response) => {
    if (!response.url().includes('/payables-ageing/Groups?')) return false;
    const query = new URL(response.url()).searchParams;
    return query.get('$filter') === "company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR' and bucket eq '0-30'"
      && query.get('expected_version') === '13';
  });
  await panel.getByRole('button', { name: 'Refresh report' }).click();
  await Promise.all([refreshedCoverage, refreshedGroups]);
  await expect(panel.getByText('Data version 13', { exact: true })).toBeVisible();
  await expect(panel.getByText('Company: S001')).toBeVisible();
  await expect(panel.getByText('Age bucket: 0-30')).toBeVisible();
  const groupsTable = panel.getByRole('region', { name: 'Payables Ageing groups table' });
  await expect(groupsTable.locator('tbody tr')).toHaveCount(1);
  await expect(groupsTable.getByRole('row', { name: groupRowName({ company: 'S001', basis: 'DOCUMENT', currency: 'EUR', bucket: '0-30', totalText: LONG_TOTAL, display: 'EUR 12,345,678,901,234,567,890.12 (exact EUR 12,345,678,901,234,567,890.123456)', lineCount: 2 }) })).toBeVisible();
});

test('restricted company access keeps chart and filtered requests within the chosen scope', async ({ page }) => {
  const mock = await mockPayablesAgeing(page);
  await openPayablesAgeing(page, ['S001']);
  const panel = page.getByRole('region', { name: 'Payables Ageing report' });
  await expect(panel.locator('.report-chart-bar')).toHaveCount(3);
  await expect(panel.getByText(/S002/)).toHaveCount(0);
  await expect(panel.getByText(/JPY/)).toHaveCount(0);
  const groupsFiltered = waitFiltered(page, 'Groups', "company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR' and bucket eq '0-30'");
  await chartBar(panel, 'S001', 'Document', 'EUR', '0-30').click();
  await groupsFiltered;
  for (const { path, query } of mock.requests) {
    if (path.endsWith('/Coverage') || path.endsWith('/Groups')) expect(query.get('companies')).toBe('S001');
  }
  const groupsRequest = mock.requests.filter(({ path }) => path.endsWith('/Groups')).at(-1);
  expect(groupsRequest.query.get('companies')).toBe('S001');
  expect(groupsRequest.query.get('$filter')).toBe("company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR' and bucket eq '0-30'");
  await expect(panel.getByRole('region', { name: 'Payables Ageing groups table' }).locator('tbody tr')).toHaveCount(1);
});

test('chart slices reset paging, and removing chips or clearing all restores the wider server scope', async ({ page }) => {
  const mock = await mockPayablesAgeing(page, { groups: createAgeingGroups(201) });
  await openPayablesAgeing(page);
  const panel = page.getByRole('region', { name: 'Payables Ageing report' });
  await panel.getByRole('tab', { name: 'Rows' }).click();
  const groupsTable = panel.getByRole('region', { name: 'Payables Ageing groups table' });
  await expect(panel.getByText('Age-bucket groups 1 to 50 of 200 loaded')).toBeVisible();
  await expect(groupsTable.locator('tbody tr')).toHaveCount(50);
  const moreResponse = page.waitForResponse((response) => {
    if (!response.url().includes('/payables-ageing/Groups?')) return false;
    return new URL(response.url()).searchParams.get('$skip') === '200';
  });
  await panel.getByRole('button', { name: 'More groups' }).click();
  await moreResponse;
  // The part with the rows just loaded is the one on screen.
  await expect(panel.getByText('Age-bucket groups 201 to 201 of 201 loaded')).toBeVisible();

  await panel.getByRole('tab', { name: 'Overview' }).click();
  const groupsFiltered = waitFiltered(page, 'Groups', "company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR' and bucket eq 'B000'");
  await chartBar(panel, 'S001', 'Document', 'EUR', 'B000').click();
  await groupsFiltered;
  const filteredRequest = mock.requests.filter(({ path }) => path.endsWith('/Groups')).at(-1);
  expect(filteredRequest.query.get('$filter')).toBe("company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR' and bucket eq 'B000'");
  expect(filteredRequest.query.get('$skip')).toBe('0');
  expect(filteredRequest.query.get('$top')).toBe('200');
  await expect(groupsTable.locator('tbody tr')).toHaveCount(1);
  await expect(groupsTable.getByRole('row', { name: groupRowName({ company: 'S001', basis: 'DOCUMENT', currency: 'EUR', bucket: 'B000', totalText: '0.00', display: 'EUR 0.00', lineCount: 1 }) })).toBeVisible();

  for (const chip of ['Basis: Document', 'Currency: EUR']) {
    await expect(panel.locator('.report-frame-filter-chip').filter({ hasText: chip })).toBeVisible();
  }
  const afterBucketChip = waitFiltered(page, 'Groups', "company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR'");
  await panel.getByRole('button', { name: 'Remove Age bucket filter' }).click();
  await afterBucketChip;
  const afterBucket = mock.requests.filter(({ path }) => path.endsWith('/Groups')).at(-1);
  expect(afterBucket.query.get('$filter')).toBe("company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR'");
  await expect(panel.getByText('Age bucket: B000')).toHaveCount(0);
  await expect(groupsTable.locator('tbody tr')).toHaveCount(2);
  await expect(panel.getByText('Company: S001')).toBeVisible();

  const afterCompanyChip = waitFiltered(page, 'Groups', "basis eq 'DOCUMENT' and currency eq 'EUR'");
  await panel.getByRole('button', { name: 'Remove Company filter' }).click();
  await afterCompanyChip;
  await expect(panel.getByText('Age-bucket groups 1 to 50 of 200 loaded')).toBeVisible();
  await expect(groupsTable.locator('tbody tr')).toHaveCount(50);
  await expect(panel.getByText('Company: S001')).toHaveCount(0);

  const clearedCoverage = waitFiltered(page, 'Coverage', null);
  const clearedGroups = waitFiltered(page, 'Groups', null);
  await panel.getByRole('button', { name: 'Clear', exact: true }).click();
  await Promise.all([clearedCoverage, clearedGroups]);
  await expect(panel.getByText('Basis: Document')).toHaveCount(0);
  await expect(panel.getByText('Currency: EUR')).toHaveCount(0);
  await expect(panel.getByText('Age-bucket groups 1 to 50 of 200 loaded')).toBeVisible();
  await expect(groupsTable.locator('tbody tr')).toHaveCount(50);
  const clearedRequest = mock.requests.filter(({ path }) => path.endsWith('/Groups')).at(-1);
  expect(clearedRequest.query.get('$filter')).toBeNull();
  expect(clearedRequest.query.get('$skip')).toBe('0');
});

function createAgeingGroups(count) {
  const rows = [
    groupRow('S001', 'DOCUMENT', 'EUR', 'B000', '0.00', 1),
    groupRow('S001', 'DOCUMENT', 'EUR', 'B001', '1.00', 1),
  ];
  for (let index = 0; index < count - 2; index += 1) {
    rows.push(groupRow('S002', 'DOCUMENT', 'EUR', `J${String(index).padStart(3, '0')}`, `${index + 2}.00`, 1));
  }
  return rows;
}

test('rapidly switching chart selections keeps only the final exact slice and ignores the late response', async ({ page }) => {
  let heldStarted;
  const started = new Promise((resolve) => { heldStarted = resolve; });
  let releaseHeld;
  const heldGate = new Promise((resolve) => { releaseHeld = resolve; });
  let held = false;
  await mockPayablesAgeing(page, {
    beforeFulfill: async ({ path, query }) => {
      if (!held && path.endsWith('/Groups')
        && query.get('$filter') === "company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR' and bucket eq '0-30'") {
        held = true;
        heldStarted();
        await heldGate;
      }
    },
  });
  await openPayablesAgeing(page);
  const panel = page.getByRole('region', { name: 'Payables Ageing report' });
  const firstSlice = waitFiltered(page, 'Coverage', "company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR'");
  await chartBar(panel, 'S001', 'Document', 'EUR', '0-30').click();
  await firstSlice;
  await started;
  await panel.getByRole('tab', { name: 'Overview' }).click();
  await expect(chartBar(panel, 'S001', 'Document', 'EUR', '0-30')).toHaveAttribute('aria-pressed', 'true');
  const secondSlice = waitFiltered(page, 'Groups', "company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR' and bucket eq '31-60'");
  await chartBar(panel, 'S001', 'Document', 'EUR', '31-60').click();
  await secondSlice;
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  const groupsTable = panel.getByRole('region', { name: 'Payables Ageing groups table' });
  await expect(groupsTable.locator('tbody tr')).toHaveCount(1);
  await expect(groupsTable.getByRole('row', { name: groupRowName({ company: 'S001', basis: 'DOCUMENT', currency: 'EUR', bucket: '31-60', totalText: '20.00', display: 'EUR 20.00', lineCount: 1 }) })).toBeVisible();
  await expect(panel.getByText('Age bucket: 31-60')).toBeVisible();
  await expect(panel.getByText('Age bucket: 0-30')).toHaveCount(0);
  releaseHeld();
  await expect(groupsTable.locator('tbody tr')).toHaveCount(1);
  await expect(groupsTable.getByRole('row', { name: /S001 DOCUMENT EUR 31-60/ })).toBeVisible();
  await expect(groupsTable.getByRole('row', { name: /S001 DOCUMENT EUR 0-30/ })).toHaveCount(0);
});
