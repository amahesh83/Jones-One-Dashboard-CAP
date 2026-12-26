// Procurement Company First acceptance: exact formatted values, shared states,
// four independent PO Overview services, ordered ageing buckets with an unknown
// bucket, Received movement/reversal labels, People privacy and document-date
// basis, keyboard, exports, direct links and 320–1440 responsiveness.
// Synthetic e2e server only; no SAP, no business data.
import { expect, test } from '@playwright/test';

function jsonRoute(route, body) {
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

function matchesCompanyFilter(row, filter) {
  const match = /company_code eq '([^']*)'/.exec(filter ?? '');
  return !match || row.company_code === match[1];
}

async function applyScope(page, { companies = ['S001'], dates = ['2026-01-01', '2026-01-31'] } = {}) {
  const trigger = page.locator('.scope-summary');
  if (await trigger.count()) {
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Report scope' });
    await expect(dialog).toBeVisible();
    if (companies.length === 0) await dialog.getByLabel('All companies I can access').check();
    else {
      for (const code of companies) await dialog.getByRole('checkbox', { name: code, exact: true }).check();
    }
    if (dates) {
      await dialog.getByLabel('Posted from').fill(dates[0]);
      await dialog.getByLabel('Posted to').fill(dates[1]);
    }
    await dialog.getByRole('button', { name: 'Show' }).click();
    await expect(dialog).toHaveCount(0);
    return;
  }
  const bar = page.getByRole('region', { name: 'Report filters' });
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  if (companies.length === 0) await dialog.getByRole('radio', { name: 'All companies' }).check();
  else {
    await dialog.getByRole('radio', { name: 'Selected companies' }).check();
    for (const code of companies) await dialog.getByRole('checkbox', { name: code }).check();
  }
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
}

async function openReport(page, hash, options) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate((target) => { globalThis.location.hash = target; }, hash);
  await applyScope(page, options);
}

async function noPageOverflow(page) {
  return page.evaluate(() => {
    const doc = globalThis.document;
    return Math.max(
      doc.documentElement.scrollWidth - doc.documentElement.clientWidth,
      doc.body.scrollWidth - doc.body.clientWidth,
    );
  });
}

test('PO Overview shows four independent versions, settled n/4 beside companies covered, exact values, drill, direct link, keyboard, export and responsive layout', async ({ page }) => {
  const requests = [];
  const counts = [
    { version: 7, company_code: 'S001', date_from: '2026-01-01', date_to: '2026-03-31', po_headers: 2, po_lines: 5 },
    { version: 7, company_code: 'S002', date_from: '2026-01-01', date_to: '2026-03-31', po_headers: 0, po_lines: 0 },
  ];
  const commitment = [
    { version: 11, company_code: 'S001', category: 'PO', basis: 'DOCUMENT', currency: 'EUR', open_commitment: '9007199254740993.125000', line_count: 3 },
    { version: 11, company_code: 'S001', category: 'NB', basis: 'LOCAL', currency: 'EUR', open_commitment: '0.000000', line_count: 1 },
  ];
  const coverage = [{ version: 12, company_code: 'S001', business_date: '2026-12-10', time_zone: 'Europe/London', metric_revision: 'open-ageing-v1', max_lookback_days: 730, categories: 'PO', included_states: 'OPEN', included_lines: 124, lines_outside_window: 5, lines_truncated: false }];
  const ageGroups = [{ version: 12, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '0-30', open_commitment: '9007199254740993.125000', lines: 3 }];
  const lifecycle = [{ version: 17, company_code: 'S001', group_kind: 'PO_LINE', category: 'PO', dimension: 'DELIVERY', status: 'PARTIALLY_DELIVERED', currency: 'EUR', line_count: 2, document_net: '-12.345678901' }];
  await page.route(/\/odata\/v4\/po-counts\//, async (route) => {
    const url = new URL(route.request().url());
    requests.push({ path: decodeURIComponent(url.pathname), search: url.searchParams });
    if (url.pathname.includes('/export')) {
      return route.fulfill({ status: 200, contentType: 'text/csv', body: '\uFEFFcompany_code,po_headers\nS001,2\n' });
    }
    let rows = counts.filter((row) => matchesCompanyFilter(row, url.searchParams.get('$filter')));
    if (url.searchParams.get('companies') && url.searchParams.get('companies') !== 'all') {
      rows = rows.filter((row) => url.searchParams.get('companies').split(',').includes(row.company_code));
    }
    const body = { value: rows };
    if (url.searchParams.get('$count') === 'true') body['@odata.count'] = rows.length;
    return jsonRoute(route, body);
  });
  await page.route(/\/odata\/v4\/open-commitment\//, async (route) => {
    const url = new URL(route.request().url());
    requests.push({ path: decodeURIComponent(url.pathname), search: url.searchParams });
    if (url.pathname.includes('/export')) return route.fulfill({ status: 200, contentType: 'text/csv', body: 'synthetic' });
    const rows = commitment.filter((row) => matchesCompanyFilter(row, url.searchParams.get('$filter')));
    const body = { value: rows };
    if (url.searchParams.get('$count') === 'true') body['@odata.count'] = rows.length;
    return jsonRoute(route, body);
  });
  await page.route(/\/odata\/v4\/commitment-ageing\//, async (route) => {
    const url = new URL(route.request().url());
    requests.push({ path: decodeURIComponent(url.pathname), search: url.searchParams });
    if (url.pathname.includes('/export')) return route.fulfill({ status: 200, contentType: 'text/csv', body: 'synthetic' });
    if (url.pathname.endsWith('/Coverage')) {
      const rows = coverage.filter((row) => matchesCompanyFilter(row, url.searchParams.get('$filter')));
      return jsonRoute(route, { value: rows, '@odata.count': rows.length });
    }
    const rows = ageGroups.filter((row) => matchesCompanyFilter(row, url.searchParams.get('$filter')));
    return jsonRoute(route, { value: rows, '@odata.count': rows.length });
  });
  await page.route(/\/odata\/v4\/lifecycle\//, async (route) => {
    const url = new URL(route.request().url());
    requests.push({ path: decodeURIComponent(url.pathname), search: url.searchParams });
    if (url.pathname.includes('/export')) return route.fulfill({ status: 200, contentType: 'text/csv', body: 'synthetic' });
    const rows = lifecycle.filter((row) => matchesCompanyFilter(row, url.searchParams.get('$filter')));
    return jsonRoute(route, { value: rows, '@odata.count': rows.length });
  });

  await openReport(page, '#/report/po-overview', { dates: ['2026-01-01', '2026-03-31'] });
  const panel = page.getByRole('region', { name: 'PO Overview' });
  await expect(panel).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);

  const figure = panel.getByRole('figure', { name: 'PO Overview figure' });
  await expect(figure).toContainText('Settled services (n / 4)');
  await expect(figure.locator('.po-overview-figure-value')).toHaveText('4 / 4');
  await expect(figure.getByText(/Companies covered:/)).toContainText('1 company');
  for (const [card, version] of [['PO count coverage', 7], ['Open Commitment', 11], ['Age of open POs', 12], ['Lifecycle statuses', 17]]) {
    await expect(panel.getByRole('region', { name: card, exact: true })).toContainText(`Service version ${version}`);
  }
  const countsCard = panel.getByRole('region', { name: 'PO count coverage', exact: true });
  await expect(countsCard.getByRole('row', { name: /S001.*1 Jan 2026.*31 Mar 2026.*exact source 2.*exact source 5/ })).toBeVisible();
  await expect(panel.getByRole('figure', { name: /PO Counts company comparison/ }).getByText(/match the PO counts report/)).toBeVisible();
  await expect(panel.locator('[aria-label="PO Overview answer"]').getByText('EUR 9,007,199,254,740,993.13', { exact: true })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Open Commitment' }).getByText(/Line-level open commitment detail is not published/i)).toBeVisible();

  // Coverage dialog distinguishes settled services (n/4) from companies covered,
  // opens from the keyboard and Escape returns focus to its button.
  const coverageButton = panel.getByRole('button', { name: '4 / 4 reporting' });
  await coverageButton.focus();
  await page.keyboard.press('Enter');
  const coverageDialog = page.getByRole('dialog', { name: 'Report coverage' });
  await expect(coverageDialog).toBeVisible();
  await expect(coverageDialog).toContainText('Settled services: 4 of 4');
  await expect(coverageDialog).toContainText('Companies covered: 1 distinct company');
  await page.keyboard.press('Escape');
  await expect(coverageDialog).toHaveCount(0);
  await expect(coverageButton).toBeFocused();

  // A company bar click scopes the Rows; the direct link reproduces the slice.
  await panel.getByRole('button', { name: /S001 2 documents, Distinct eligible PO documents/ }).click();
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => decodeURIComponent(globalThis.location.hash))).toContain('company=S001');
  await page.getByRole('button', { name: 'Clear slice filter' }).click();
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toHaveCount(0);

  await page.evaluate(() => { globalThis.location.hash = '#/report/po-overview/rows?slice=company%3DS001'; });
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();
  await expect.poll(() => requests.some(({ path, search }) => path.endsWith('/Companies')
    && search.get('$filter') === "company_code eq 'S001'" && search.get('$count') === 'true')).toBe(true);

  // Export is disclosed and pinned to the card's version.
  await page.getByRole('button', { name: 'Clear slice filter' }).click();
  await page.getByRole('tab', { name: 'Exports' }).click();
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Export PO count coverage CSV', exact: true }).click();
  expect((await download).suggestedFilename()).toContain('_v7.csv');
  expect(requests.some(({ path }) => path.includes('/exportCompanies(') && path.includes('expected_version=7'))).toBe(true);

  await page.getByRole('tab', { name: 'Overview' }).click();
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => noPageOverflow(page), { message: `PO Overview overflow at ${width}px` }).toBeLessThanOrEqual(1);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  }
});

test('PO counts keeps distinct headers beside lines, ISO-separated vendor counts and direct slice; Committed formats signed document/local exact values, sorts from the keyboard and exports the shown version', async ({ page }) => {
  const requests = [];
  const counts = [{ version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', po_headers: 2000000, po_lines: 20000000 }];
  const vendors = [
    { version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', vendor_code: 'V100', currency: 'EUR', po_count: 4 },
    { version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', vendor_code: 'V100', currency: 'USD', po_count: 2 },
  ];
  await page.route(/\/odata\/v4\/po-counts\//, async (route) => {
    const url = new URL(route.request().url());
    requests.push({ path: decodeURIComponent(url.pathname), search: url.searchParams });
    if (url.pathname.includes('/export')) return route.fulfill({ status: 200, contentType: 'text/csv', body: 'synthetic' });
    const rows = (url.pathname.endsWith('/Vendors') ? vendors : counts)
      .filter((row) => matchesCompanyFilter(row, url.searchParams.get('$filter')));
    const body = { value: rows, '@odata.count': rows.length };
    return jsonRoute(route, body);
  });
  const lines = [
    { version: 7, company_code: 'S001', document_date: '2026-01-15', document_key: '4500000010', line_key: '00010', category: 'PO', amount_document: '-155245.800000', currency_document: 'BHD', amount_local: '-200000.120000', currency_local: 'JOD' },
    { version: 7, company_code: 'S001', document_date: '2026-01-20', document_key: '4500000011', line_key: '00020', category: 'SA', amount_document: '25.125000', currency_document: 'EUR', amount_local: '30.000000', currency_local: 'USD' },
  ];
  await page.route(/\/odata\/v4\/committed\//, async (route) => {
    const url = new URL(route.request().url());
    requests.push({ path: decodeURIComponent(url.pathname), search: url.searchParams });
    if (url.pathname.includes('/export')) return route.fulfill({ status: 200, contentType: 'text/csv', body: 'synthetic' });
    let rows = lines.filter((row) => matchesCompanyFilter(row, url.searchParams.get('$filter')));
    const range = /document_date ge (\d{4}-\d{2}-\d{2}) and document_date le (\d{4}-\d{2}-\d{2})/.exec(url.searchParams.get('$filter') ?? '');
    if (range) rows = rows.filter((row) => row.document_date >= range[1] && row.document_date <= range[2]);
    if (url.searchParams.get('$select') === 'version,company_code,currency_document,currency_local') {
      return jsonRoute(route, { value: rows.slice(0, 200) });
    }
    const body = { value: rows, '@odata.count': rows.length };
    return jsonRoute(route, body);
  });

  await openReport(page, '#/report/po-counts', { dates: ['2026-01-01', '2026-01-31'] });
  const panel = page.getByRole('region', { name: 'Purchase order counts' });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*1 Jan 2025.*31 Jan 2025.*2,000,000.*20,000,000/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*V100.*EUR.*4$/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*V100.*USD.*2$/ })).toBeVisible();
  await expect(panel.getByRole('columnheader', { name: 'PO headers' })).toBeVisible();
  await expect(panel.getByRole('columnheader', { name: 'Eligible PO lines' })).toBeVisible();
  await expect(panel.getByText(/counts once as a distinct eligible header/)).toBeVisible();
  await expect(panel.getByText(/not split into monthly counts/)).toBeVisible();

  // Direct link to the Rows slice reproduces the server filter.
  await page.evaluate(() => { globalThis.location.hash = '#/report/po-counts/rows?slice=company%3DS001'; });
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();
  await expect.poll(() => requests.some(({ path, search }) => path.endsWith('/Companies')
    && search.get('$filter') === "company_code eq 'S001'")).toBe(true);
  await page.setViewportSize({ width: 320, height: 844 });
  await expect.poll(() => noPageOverflow(page)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.evaluate(() => { globalThis.location.hash = '#/report/committed'; });
  const committed = page.getByRole('region', { name: 'Committed report' });
  await expect(committed).toBeVisible();
  await expect(committed.getByText(/PO document-date basis only/)).toBeVisible();
  await expect(committed.getByText(/no local\+document total|never added together/i).first()).toBeVisible();
  await expect(committed.getByRole('row', { name: /S001.*15 Jan 2026.*4500000010.*00010.*PO.*BHD \(155,245\.80\).*BHD.*JOD \(200,000\.12\).*JOD$/ })).toBeVisible();
  await expect(committed.getByRole('row', { name: /S001.*20 Jan 2026.*4500000011.*00020.*SA.*EUR 25\.13.*EUR.*USD 30\.00.*USD$/ })).toBeVisible();
  const rows = committed.getByRole('region', { name: 'Committed rows', exact: true });
  const dateHeader = rows.getByRole('columnheader', { name: 'PO document date' });
  await expect(dateHeader).toHaveAttribute('aria-sort', 'descending');
  const dateButton = rows.getByRole('button', { name: 'PO document date' });
  await dateButton.focus();
  const ascending = page.waitForResponse((response) => response.url().includes('/odata/v4/committed/Lines?')
    && new URL(response.url()).searchParams.get('$orderby') === 'document_date,company_code,document_key,line_key');
  await page.keyboard.press('Enter');
  await ascending;
  await expect(dateHeader).toHaveAttribute('aria-sort', 'ascending');
  await page.getByRole('tab', { name: 'Exports' }).click();
  const download = page.waitForEvent('download');
  await committed.getByRole('button', { name: 'Export CSV' }).click();
  expect((await download).suggestedFilename()).toBe('jod_committed_v7.csv');
  const exported = requests.find(({ path }) => path.includes('/exportLines('));
  expect(exported.path).toContain("companies='S001'");
  expect(exported.path).toContain("date_from='2026-01-01'");
  expect(exported.path).toContain('expected_version=7');
});

test('Commitment Ageing keeps ordered buckets with an unknown bucket, reference date and basis, and Open Commitment states its current snapshot position and unsupported detail', async ({ page }) => {
  const requests = [];
  const coverage = [{ version: 12, company_code: 'S001', business_date: '2026-12-10', time_zone: 'Europe/London', metric_revision: 'open-ageing-v1', max_lookback_days: 730, categories: 'PO', included_states: 'OPEN', included_lines: 124, lines_outside_window: 5, lines_truncated: false }];
  // Deliberately unsorted service order: the chart must order known buckets and
  // keep the UNKNOWN bucket last without dropping it.
  const groups = [
    { version: 12, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '91+', open_commitment: '7.125000', lines: 3 },
    { version: 12, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: 'UNKNOWN', open_commitment: '2.000000', lines: 1 },
    { version: 12, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '31-60', open_commitment: '-12.340000', lines: 1 },
    { version: 12, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', bucket: '0-30', open_commitment: '90.125000', lines: 9 },
  ];
  const openGroups = [{ version: 8, company_code: 'S001', category: 'PO', basis: 'DOCUMENT', currency: 'EUR', open_commitment: '90.125000', line_count: 9 }];
  await page.route(/\/odata\/v4\/commitment-ageing\//, async (route) => {
    const url = new URL(route.request().url());
    requests.push({ path: decodeURIComponent(url.pathname), search: url.searchParams });
    if (url.pathname.includes('/export')) return route.fulfill({ status: 200, contentType: 'text/csv', body: 'synthetic' });
    const source = url.pathname.endsWith('/Coverage') ? coverage : groups;
    let rows = source.filter((row) => matchesCompanyFilter(row, url.searchParams.get('$filter')));
    const filter = url.searchParams.get('$filter') ?? '';
    const bucket = /bucket eq '([^']*)'/.exec(filter);
    if (bucket) rows = rows.filter((row) => row.bucket === bucket[1]);
    const body = { value: rows };
    if (url.searchParams.get('$count') === 'true') body['@odata.count'] = rows.length;
    return jsonRoute(route, body);
  });
  await page.route(/\/odata\/v4\/open-commitment\//, async (route) => {
    const url = new URL(route.request().url());
    requests.push({ path: decodeURIComponent(url.pathname), search: url.searchParams });
    if (url.pathname.includes('/export')) return route.fulfill({ status: 200, contentType: 'text/csv', body: 'synthetic' });
    const rows = openGroups.filter((row) => matchesCompanyFilter(row, url.searchParams.get('$filter')));
    const body = { value: rows };
    if (url.searchParams.get('$count') === 'true') body['@odata.count'] = rows.length;
    return jsonRoute(route, body);
  });

  await openReport(page, '#/report/commitment-ageing', { dates: ['2026-01-01', '2026-03-31'] });
  const panel = page.getByRole('region', { name: 'Commitment Ageing report' });
  await expect(panel).toBeVisible();
  const chart = panel.getByRole('region', { name: 'Age bucket chart preview' });
  await expect(chart).toContainText('reference date (workspace business date): 10 Dec 2026');
  await expect(chart).toContainText('current basis: All bases (DOCUMENT and LOCAL kept separate)');
  await expect(chart).toContainText('Buckets are ordered 0-30, 31-60, 61-90, 91+, UNKNOWN.');
  await expect(chart).toContainText('unknown or other bucket is shown last');
  await expect(chart).toContainText('tie to Open Commitment on the same scope');
  const series = chart.getByRole('figure', { name: 'S001 · DOCUMENT · EUR · PO' });
  await expect(series.locator('.commitment-ageing-chart-bucket')).toHaveText(['0-30', '31-60', '91+', 'UNKNOWN']);
  // Each bar also carries a hidden accessible sentence; check the caption on screen.
  await expect(series.getByText('EUR 90.13 · 9 lines', { exact: true })).toBeVisible();
  await expect(series.getByText('EUR (12.34) · 1 line', { exact: true })).toBeVisible();
  const firstBar = series.getByRole('button', { name: /Filter rows: S001, DOCUMENT basis, EUR, category PO, age bucket 0-30.*exact source 90\.125000.*9 lines/ });
  await expect(firstBar).toBeVisible();
  await firstBar.focus();
  const sliceResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/commitment-ageing/Groups?')
    && new URL(response.url()).searchParams.get('$filter')?.includes("bucket eq '0-30'"));
  await page.keyboard.press('Enter');
  await sliceResponse;
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.report-frame-slice-chip')).toContainText('0-30');
  await page.getByRole('button', { name: 'Clear slice filter' }).click();
  await page.getByRole('tab', { name: 'Exports' }).click();
  const ageingDownload = page.waitForEvent('download');
  await panel.getByRole('group', { name: 'Export Commitment Ageing groups' }).getByRole('button', { name: 'CSV' }).click();
  expect((await ageingDownload).suggestedFilename()).toBe('jod_commitment-ageing-groups_v12.csv');
  expect(requests.some(({ path }) => path.includes('/exportGroups(') && path.includes('expected_version=12'))).toBe(true);
  await page.setViewportSize({ width: 320, height: 844 });
  await expect.poll(() => noPageOverflow(page)).toBeLessThanOrEqual(1);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.evaluate(() => { globalThis.location.hash = '#/report/open-commitment'; });
  const open = page.getByRole('region', { name: 'Open Commitment report' });
  await expect(open).toBeVisible();
  await expect(open.getByText(/current published position, not a dated as-of balance/)).toBeVisible();
  await expect(open.getByText(/The global dashboard date range does not filter these groups/)).toBeVisible();
  await expect(open.getByText(/View items beside a PO group lists its order lines/).first()).toBeVisible();
  await expect(open.getByRole('row', { name: /S001.*PO.*DOCUMENT.*EUR.*exact source 90\.125000.*9$/ })).toBeVisible();
  await expect(open.getByRole('region', { name: 'Open commitment chart' }).getByText('EUR 90.13', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Exports' }).click();
  const openDownload = page.waitForEvent('download');
  await open.getByRole('button', { name: 'Export CSV' }).click();
  expect((await openDownload).suggestedFilename()).toBe('jod_open-commitment_v8.csv');
  expect(requests.some(({ path }) => path.includes('/exportGroups(') && path.includes('expected_version=8'))).toBe(true);
});

test('Received labels movements and reversals, drawer Escape restores focus; People keeps PR/PO, document-date basis, privacy, formatted amounts and coverage states', async ({ page }) => {
  const events = [
    { version: 7, company_code: 'S001', posting_date: '2025-01-15', document_key: '4500000000', line_key: '00010', year_key: '2025', receipt_key: '5100000000', receipt_line: '000001', account_assignment: '00', amount_document: '125.000000', currency_document: 'EUR', amount_local: '137.500000', currency_local: 'USD' },
    { version: 7, company_code: 'S001', posting_date: '2025-01-16', document_key: '4500000001', line_key: '00010', year_key: '2025', receipt_key: '5100000001', receipt_line: '000001', account_assignment: '00', amount_document: '-10.000000', currency_document: 'EUR', amount_local: '-11.000000', currency_local: 'USD' },
  ];
  const coverage = [
    { version: 7, company_code: 'S001', date_from: '2026-01-01', date_to: '2026-01-31', state: 'available', documents: 3, unclassified_documents: 1, reason: '' },
    { version: 7, company_code: 'S002', date_from: '2026-01-01', date_to: '2026-01-31', state: 'not_available', documents: 5, unclassified_documents: null, reason: 'creator classification not available: no technical-creator list supplied' },
  ];
  const peopleGroups = [
    { version: 7, company_code: 'S001', document_kind: 'PO', classification: 'BUSINESS', currency_code: 'EUR', amount_text: '12345678901234567890.123456', documents: 1, basis: 'floor', label: '', ruleset: 'creator-classification-v1', company_name: 'Hidden Company Name', creator_name: 'Hidden Creator Name' },
    { version: 7, company_code: 'S001', document_kind: 'PR', classification: 'UNCLASSIFIED', currency_code: 'EUR', amount_text: '1E-7', documents: 1, basis: 'exact', label: '', ruleset: 'creator-classification-v1' },
  ];
  const requests = [];
  await page.route(/\/odata\/v4\/received\//, async (route) => {
    const url = new URL(route.request().url());
    requests.push({ path: decodeURIComponent(url.pathname), search: url.searchParams });
    if (url.pathname.includes('/export')) return route.fulfill({ status: 200, contentType: 'text/csv', body: 'synthetic' });
    if (url.searchParams.get('$select') === 'version') return jsonRoute(route, { value: [{ version: 7 }] });
    return jsonRoute(route, { value: events, '@odata.count': events.length });
  });
  await page.route(/\/odata\/v4\/people\//, async (route) => {
    const url = new URL(route.request().url());
    requests.push({ path: decodeURIComponent(url.pathname), search: url.searchParams });
    const selected = url.searchParams.get('companies');
    const entity = url.pathname.endsWith('/Coverage') ? coverage : peopleGroups;
    const rows = selected === 'all' || !selected ? entity : entity.filter((row) => selected.split(',').includes(row.company_code));
    return jsonRoute(route, { value: rows, '@odata.count': rows.length });
  });

  await openReport(page, '#/report/received', { companies: ['S001'], dates: ['2025-01-01', '2025-01-31'] });
  const received = page.getByRole('region', { name: 'Received report' });
  await expect(received).toBeVisible();
  await expect(received.getByText(/Posting basis: receipt events by effective posting date/)).toBeVisible();
  await expect(received.getByText(/Received is never relabelled as Paid/)).toBeVisible();
  await expect(received.getByRole('columnheader', { name: /paid/i })).toHaveCount(0);
  await expect(received.getByRole('row', { name: /S001.*15 Jan 2025.*Receipt movement.*4500000000.*00010.*2025.*5100000000.*000001.*00.*EUR 125\.00.*EUR.*USD 137\.50.*USD$/ })).toBeVisible();
  await expect(received.getByRole('row', { name: /S001.*16 Jan 2025.*Reversal \/ credit.*4500000001.*00010.*2025.*5100000001.*000001.*00.*EUR \(10\.00\).*EUR.*USD \(11\.00\).*USD$/ })).toBeVisible();
  const opener = received.getByRole('button', { name: '4500000000', exact: true });
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Received event details' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('EUR 125.00', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Receipt movement', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await page.getByRole('tab', { name: 'Exports' }).click();
  const download = page.waitForEvent('download');
  await received.getByRole('button', { name: 'Export CSV' }).click();
  expect((await download).suggestedFilename()).toBe('jod_received_v7.csv');
  expect(requests.some(({ path }) => path.includes('/exportEvents(') && path.includes('expected_version=7'))).toBe(true);

  await page.evaluate(() => { globalThis.location.hash = '#/report/people'; });
  await applyScope(page, { companies: ['S001', 'S002'], dates: null });
  const people = page.getByRole('region', { name: 'People report' });
  await expect(people).toBeVisible();
  await expect(page.locator('.report-title-definition')).toHaveText(/document-date basis \(not a creation date\)/);
  await expect(people.getByText(/PR and PO documents are counted separately/)).toBeVisible();
  await expect(people.getByText(/purchasing-group breakdown is not published/i)).toBeVisible();
  await expect(people.getByText(/no individual performance ranking/)).toBeVisible();
  const coverageTable = people.getByRole('region', { name: 'People coverage table' });
  await expect(coverageTable.getByRole('row', { name: /S002/ })).toContainText('not_available');
  await expect(coverageTable.getByRole('row', { name: /S002/ })).toContainText('No value');
  await expect(coverageTable.getByRole('row', { name: /S002/ })).toContainText('This is not zero');
  await expect(people.getByText('Hidden Creator Name')).toHaveCount(0);
  await expect(people.getByText('Hidden Company Name')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Rows' }).click();
  const groupTable = people.getByRole('region', { name: 'People groups table' });
  await expect(groupTable.getByRole('row', { name: /S001.*PO.*BUSINESS.*EUR.*12,345,678,901,234,567,890\.12.*exact source 12345678901234567890\.123456.*1$/ })).toBeVisible();
  await expect(groupTable.getByRole('row', { name: /S001.*PR.*UNCLASSIFIED.*EUR.*0\.00.*exact source 0\.0000001.*1$/ })).toBeVisible();
  await expect(groupTable.getByRole('row', { name: /S002/ })).toHaveCount(0);
  await expect(people.getByText(/creator_id/)).toHaveCount(0);
  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(people.getByText(/Exports are not available for People/)).toBeVisible();
  await expect(people.getByRole('button', { name: /export/i })).toHaveCount(0);
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => noPageOverflow(page), { message: `People overflow at ${width}px` }).toBeLessThanOrEqual(1);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  }
});
