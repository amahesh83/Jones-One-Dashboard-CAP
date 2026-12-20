// Deterministic synthetic fixtures and OData route mocks for the V3 redesign
// acceptance specs. Every company code, name, document key and amount here is
// fabricated test data. No SAP connection, real business data or credentials.
//
// The generator keeps money as exact decimal text (BigInt at six places) and
// returns the same shapes the dashboard's existing OData services publish.
// Route mocks are installed per page; unmatched reads return 424 so a spec can
// never accidentally fall through to another dataset or write path.
import { Buffer } from 'node:buffer';
import { expect } from '@playwright/test';

export const DECIMALS = { AED: 2, BHD: 3, EUR: 2, GBP: 2, JPY: 0, JOD: 3, USD: 2 };

// Synthetic acceptance companies. IE01/EU02/EU03/EU04 are additive EUR
// publishers; AE01 is the mixed-currency AED comparator; EU04 is authorised but
// unpublished in the acceptance publication. S001/S002 mirror the repository's
// synthetic fixture currency scale (JPY 0 decimals, BHD 3 decimals).
export const ACCEPTANCE_COMPANIES = [
  { code: 'IE01', name: 'Synthetic Euro Company One', local: 'EUR' },
  { code: 'AE01', name: 'Synthetic Dirham Company One', local: 'AED' },
  { code: 'EU02', name: 'Synthetic Euro Publisher Two', local: 'EUR' },
  { code: 'EU03', name: 'Synthetic Euro Publisher Three', local: 'EUR' },
  { code: 'EU04', name: 'Synthetic Euro Publisher Four', local: 'EUR', unpublished: true },
  { code: 'S001', name: 'Synthetic Company 01', local: 'JPY' },
  { code: 'S002', name: 'Synthetic Company 02', local: 'BHD' },
];

const scale = 6;

function toScaled(text) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(text));
  if (!match) throw new Error(`Not a plain decimal: ${text}`);
  const fraction = (match[3] ?? '').slice(0, scale).padEnd(scale, '0');
  const value = BigInt(`${match[2]}${fraction}`);
  return match[1] === '-' ? -value : value;
}

export function addExact(left, right) {
  return toScaled(left) + toScaled(right);
}

function fixedScaled(value, currency) {
  const places = DECIMALS[currency] ?? 2;
  const digits = value.toString().replace('-', '').padStart(scale + 1, '0');
  const whole = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(digits.length - scale).slice(0, places);
  const sign = value < 0n ? '-' : '';
  return places ? `${sign}${whole}.${fraction}` : `${sign}${whole}`;
}

export function exactTotal(amounts, currency) {
  return fixedScaled(amounts.reduce((sum, amount) => sum + toScaled(amount), 0n), currency);
}

function invoiceLine(company_code, posting_date, document_key, line_key, origin, event_kind, net_document, currency_document, net_local, currency_local, extra = {}) {
  return {
    version: 5, company_code, posting_date, document_key, line_key, origin, event_kind,
    net_document, currency_document, net_local, currency_local,
    reversal_document: '', reversal_line: '', ...extra,
  };
}

// IE01 January = 100.00 EUR (PO) and February = 60.00 EUR (No PO). AE01
// January = 200.00 AED. EU02 = 100.00 EUR, EU03 = 200.00 EUR (both additive);
// EU04 is authorised but unpublished and has no rows.
export function acceptanceInvoiceLines() {
  return [
    invoiceLine('IE01', '2026-01-15', 'DD-IE01-2026-0001', '001', 'PO', 'INVOICE', '100.000000', 'EUR', '100.000000', 'EUR'),
    invoiceLine('IE01', '2026-02-10', 'DD-IE01-2026-0002', '001', 'NON_PO', 'INVOICE', '60.000000', 'EUR', '60.000000', 'EUR'),
    invoiceLine('AE01', '2026-01-15', 'DD-AE01-2026-0001', '001', 'NON_PO', 'INVOICE', '200.000000', 'AED', '200.000000', 'AED'),
    invoiceLine('EU02', '2026-01-15', 'DD-EU02-2026-0001', '001', 'PO', 'INVOICE', '100.000000', 'EUR', '100.000000', 'EUR'),
    invoiceLine('EU03', '2026-01-15', 'DD-EU03-2026-0001', '001', 'NON_PO', 'INVOICE', '200.000000', 'EUR', '200.000000', 'EUR'),
  ];
}

// Currency precision cases: tiny signed amounts, a reversal pair, a large exact
// amount beyond Number.MAX_SAFE_INTEGER and a true zero with no lines.
export function precisionInvoiceLines() {
  return [
    invoiceLine('S002', '2026-01-20', 'DD-PREC-0001', '001', 'PO', 'INVOICE', '0.001000', 'BHD', '0.001000', 'BHD'),
    invoiceLine('S002', '2026-01-20', 'DD-PREC-0002', '001', 'PO', 'CREDIT_MEMO', '-0.001000', 'BHD', '-0.001000', 'BHD'),
    invoiceLine('S002', '2026-01-21', 'DD-REV-0001', '001', 'PO', 'INVOICE', '250.000000', 'BHD', '250.000000', 'BHD', {
      reversal_document: 'DD-REV-0002', reversal_line: '001',
    }),
    invoiceLine('S002', '2026-01-22', 'DD-REV-0002', '001', 'PO', 'REVERSAL', '-250.000000', 'BHD', '-250.000000', 'BHD', {
      reversal_document: 'DD-REV-0001', reversal_line: '001',
    }),
    invoiceLine('S002', '2026-01-23', 'DD-BIG-0001', '001', 'PO', 'INVOICE', '9007199254740993.125000', 'BHD', '9007199254740993.125000', 'BHD'),
  ];
}

export function parseCallArgs(url) {
  const decoded = decodeURIComponent(url);
  const open = decoded.indexOf('(', decoded.indexOf('/odata/v4/'));
  const close = decoded.indexOf(')', open);
  const args = {};
  if (open !== -1 && close !== -1) {
    for (const match of decoded.slice(open + 1, close).matchAll(/(\w+)=([^,]+)/g)) {
      let value = match[2].trim();
      if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
      args[match[1]] = value;
    }
  }
  return args;
}

function parseFilter(text) {
  const predicates = [];
  for (const part of String(text ?? '').split(' and ')) {
    const match = /^(\w+) (eq|ge|le) '?([^']*)'?$/.exec(part.trim());
    if (match) predicates.push({ field: match[1], op: match[2], value: match[3] });
  }
  return predicates;
}

function matchesFilter(row, predicates) {
  return predicates.every(({ field, op, value }) => {
    const actual = String(row[field] ?? '');
    if (op === 'eq') return actual === value;
    if (op === 'ge') return actual >= value;
    return actual <= value;
  });
}

function json(route, body, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

function odataError(route, status, code, message) {
  return json(route, { error: { code, message } }, status);
}

function selectedCodes(companies, state) {
  return companies === 'all' || !companies
    ? state.companies.map((company) => company.code)
    : String(companies).split(',').map((code) => code.trim()).filter(Boolean);
}

function invoiceSummary(state, args) {
  const codes = selectedCodes(args.companies, state);
  const authorised = new Set(state.companies.map((company) => company.code));
  const refused = codes.filter((code) => !authorised.has(code));
  if (refused.length) return { status: 403, body: { error: { code: 'Forbidden', message: 'Company scope is not permitted' } } };
  const from = args.date_from ?? '';
  const to = args.date_to ?? '';
  const published = codes.filter((code) => !state.unpublished.includes(code));
  const not_published = codes.filter((code) => state.unpublished.includes(code));
  const covered_from = state.coveredFrom;
  const covered_to = state.coveredTo;
  let readiness = 'ready';
  if (from && to && (to < covered_from || from > covered_to)) {
    readiness = 'wrong-period';
  } else if (from && from < covered_from || to && to > covered_to) {
    readiness = 'partial';
  }
  const rows = readiness === 'wrong-period' ? [] : state.lines.filter((row) => {
    if (!published.includes(row.company_code)) return false;
    if (from && to && !(row.posting_date >= (from < covered_from ? covered_from : from) && row.posting_date <= (to > covered_to ? covered_to : to))) return false;
    if (from && !to && row.posting_date < from) return false;
    if (to && !from && row.posting_date > to) return false;
    return true;
  });
  const groups = new Map();
  for (const row of rows) {
    for (const [basis, currency, amount] of [
      ['DOCUMENT', row.currency_document, row.net_document],
      ['LOCAL', row.currency_local, row.net_local],
    ]) {
      const key = JSON.stringify([row.company_code, basis, currency, row.origin]);
      const current = groups.get(key) ?? { company_code: row.company_code, basis, currency, origin: row.origin, currency_total: currency, amounts: [], lines: 0 };
      current.amounts.push(amount);
      current.lines += 1;
      groups.set(key, current);
    }
  }
  const totals = [...groups.values()]
    .sort((a, b) => JSON.stringify([a.company_code, a.basis, a.currency, a.origin]).localeCompare(JSON.stringify([b.company_code, b.basis, b.currency, b.origin])))
    .map(({ amounts, currency_total, ...group }) => ({ ...group, total: exactTotal(amounts, currency_total) }));
  if (!rows.length && readiness === 'ready') readiness = 'no-data';
  return {
    status: 200,
    body: { readiness, version: state.version, covered_from, covered_to, not_published, totals },
  };
}

function simpleSummary(state, args, totalsByCode) {
  const codes = selectedCodes(args.companies, state);
  const totals = [];
  for (const code of codes) {
    if (state.unpublished.includes(code)) continue;
    const entries = totalsByCode[code] ?? [];
    for (const entry of entries) totals.push({ company_code: code, ...entry });
  }
  const not_published = codes.filter((code) => state.unpublished.includes(code));
  return {
    readiness: totals.length ? 'ready' : 'no-data',
    version: state.version + 1,
    covered_from: state.coveredFrom,
    covered_to: state.coveredTo,
    not_published,
    totals,
  };
}

const FISCAL_ROWS = [
  { version: 7, company_code: 'IE01', fiscal_year: '2025', fiscal_period: 13, basis: 'DOCUMENT', currency: 'EUR', origin: 'NON_PO', total: '10.00', lines: 1 },
  { version: 7, company_code: 'IE01', fiscal_year: '2026', fiscal_period: 1, basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '100.00', lines: 1 },
  { version: 7, company_code: 'IE01', fiscal_year: '2026', fiscal_period: 2, basis: 'DOCUMENT', currency: 'EUR', origin: 'NON_PO', total: '60.00', lines: 1 },
  // March (period 3) is deliberately absent: a gap is unknown, never zero.
  { version: 7, company_code: 'AE01', fiscal_year: '2026', fiscal_period: 1, basis: 'DOCUMENT', currency: 'AED', origin: 'NON_PO', total: '200.00', lines: 1 },
  { version: 7, company_code: 'EU02', fiscal_year: '2026', fiscal_period: 1, basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '100.00', lines: 1 },
  { version: 7, company_code: 'EU03', fiscal_year: '2026', fiscal_period: 1, basis: 'DOCUMENT', currency: 'EUR', origin: 'NON_PO', total: '200.00', lines: 1 },
];

const PO_COUNT_COMPANIES = [
  { version: 8, company_code: 'IE01', date_from: '2026-01-01', date_to: '2026-02-28', po_headers: 10, po_lines: 25 },
  { version: 8, company_code: 'AE01', date_from: '2026-01-01', date_to: '2026-02-28', po_headers: 4, po_lines: 9 },
  { version: 8, company_code: 'EU02', date_from: '2026-01-01', date_to: '2026-02-28', po_headers: 6, po_lines: 14 },
];

const PO_COUNT_VENDORS = [
  { version: 8, company_code: 'IE01', date_from: '2026-01-01', date_to: '2026-02-28', vendor_code: '0000900001', vendor_name: 'Synthetic Supplier 01', currency: 'EUR', po_count: 7 },
  { version: 8, company_code: 'IE01', date_from: '2026-01-01', date_to: '2026-02-28', vendor_code: '0000900002', vendor_name: 'Synthetic Supplier 02', currency: 'EUR', po_count: 3 },
  { version: 8, company_code: 'AE01', date_from: '2026-01-01', date_to: '2026-02-28', vendor_code: '0000900003', vendor_name: 'Synthetic Supplier 03', currency: 'AED', po_count: 4 },
];

// Installs all OData route mocks on one Playwright page. Returns state and a
// request log. Options: companies, roles, lines, unpublished, version,
// coveredFrom, coveredTo, access(route, state), handle(route, state) -> bool.
export async function installAcceptanceRoutes(page, options = {}) {
  const state = {
    companies: options.companies ?? ACCEPTANCE_COMPANIES,
    roles: options.roles ?? ['DASH_Viewer'],
    lines: options.lines ?? acceptanceInvoiceLines(),
    unpublished: options.unpublished ?? ['EU04'],
    version: options.version ?? 5,
    coveredFrom: options.coveredFrom ?? '2026-01-01',
    coveredTo: options.coveredTo ?? '2026-02-28',
    requests: [],
    conversionRequests: [],
  };

  // Last registered wins in Playwright: generic data fallback first, then the
  // shell's own access/company endpoints, then optional per-test hooks.
  await page.route(/\/odata\/v4\//, async (route) => {
    const url = new URL(route.request().url());
    const decoded = decodeURIComponent(url.pathname);
    const method = route.request().method();
    state.requests.push({ url: route.request().url(), method, path: decoded });
    if (/exchange|convert|rate/i.test(decoded)) state.conversionRequests.push(route.request().url());
    if (options.handle && await options.handle(route, state)) return;

    if (decoded.includes('/invoiced/summary(')) {
      const result = invoiceSummary(state, parseCallArgs(route.request().url()));
      return json(route, result.body, result.status);
    }
    if (decoded.endsWith('/invoiced/Lines')) {
      const expected = url.searchParams.get('expected_version');
      if (expected && expected !== String(state.version)) {
        return odataError(route, 409, 'VersionChanged', 'The published snapshot changed since this view was loaded');
      }
      const codes = selectedCodes(url.searchParams.get('companies'), state);
      const predicates = parseFilter(url.searchParams.get('$filter'));
      const rows = state.lines
        .filter((row) => codes.includes(row.company_code))
        .filter((row) => matchesFilter(row, predicates))
        .map((row) => ({ ...row, version: state.version }));
      const skip = Number(url.searchParams.get('$skip') ?? 0);
      const top = Number(url.searchParams.get('$top') ?? 50);
      return json(route, { '@odata.count': rows.length, value: rows.slice(skip, skip + top) });
    }
    if (decoded.includes('/invoiced/supplierSpend(')) {
      const args = parseCallArgs(route.request().url());
      const expected = args.expected_version;
      if (expected && expected !== String(state.version)) {
        return odataError(route, 409, 'VersionChanged', 'The published snapshot changed since this view was loaded');
      }
      const summary = invoiceSummary(state, args);
      if (summary.status !== 200) return json(route, summary.body, summary.status);
      const groups = new Map();
      for (const total of summary.body.totals) {
        const key = JSON.stringify([total.basis, total.company_code, total.currency]);
        const current = groups.get(key) ?? {
          company_code: total.company_code, basis: total.basis, currency: total.currency,
          invoiced: '0', invoicedCurrency: total.currency, amounts: [],
        };
        current.amounts.push(total.total);
        groups.set(key, current);
      }
      const bucketNames = ['CREDITOR', 'SUBCONTRACTOR', 'INTERNAL_EMPLOYEE', 'INTERCOMPANY', 'PROVISIONAL_OTHER', 'UNCLASSIFIED'];
      const rows = [...groups.values()].map((group) => ({
        company_code: group.company_code, basis: group.basis, currency: group.currency,
        invoiced: exactTotal(group.amounts, group.invoicedCurrency),
        buckets: bucketNames.map((bucket) => ({
          bucket, amount: bucket === 'UNCLASSIFIED' ? exactTotal(group.amounts, group.invoicedCurrency) : exactTotal([], group.invoicedCurrency),
        })),
      }));
      return json(route, { version: state.version, not_published: summary.body.not_published, groups: rows });
    }
    if (decoded.includes('/invoiced/exportLines(')) {
      const args = parseCallArgs(route.request().url());
      const expected = args.expected_version;
      if (expected && expected !== String(state.version)) {
        return odataError(route, 409, 'VersionChanged', 'The published snapshot changed since this view was loaded');
      }
      const format = args.format ?? 'csv';
      if (format === 'xlsx') {
        return route.fulfill({
          status: 200, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          body: Buffer.from('PK\u0003\u0004 synthetic workbook placeholder'),
          headers: { 'content-disposition': `attachment; filename="jod_invoiced_v${state.version}.xlsx"` },
        });
      }
      const text = ['company_code,posting_date,document_key,line_key,origin,event_kind,net_document,currency_document,net_local,currency_local',
        ...state.lines.map((row) => [row.company_code, row.posting_date, row.document_key, row.line_key, row.origin, row.event_kind, row.net_document, row.currency_document, row.net_local, row.currency_local].join(',')),
      ].join('\n');
      return route.fulfill({
        status: 200, contentType: 'text/csv', body: text,
        headers: { 'content-disposition': `attachment; filename="jod_invoiced_v${state.version}.csv"` },
      });
    }
    if (decoded.includes('/paid/summary(')) return json(route, simpleSummary(state, parseCallArgs(route.request().url()), {}));
    if (decoded.includes('/committed/summary(')) {
      return json(route, simpleSummary(state, parseCallArgs(route.request().url()), {
        IE01: [{ basis: 'DOCUMENT', currency: 'EUR', total: '50.00', lines: 2 }, { basis: 'LOCAL', currency: 'EUR', total: '50.00', lines: 2 }],
        AE01: [{ basis: 'DOCUMENT', currency: 'AED', total: '40.00', lines: 2 }, { basis: 'LOCAL', currency: 'AED', total: '40.00', lines: 2 }],
        EU02: [{ basis: 'DOCUMENT', currency: 'EUR', total: '20.00', lines: 1 }],
        EU03: [{ basis: 'DOCUMENT', currency: 'EUR', total: '30.00', lines: 1 }],
      }));
    }
    if (decoded.includes('/open-commitment/summary(')) {
      return json(route, simpleSummary(state, parseCallArgs(route.request().url()), {
        IE01: [{ basis: 'DOCUMENT', currency: 'EUR', total: '30.00', lines: 1 }, { basis: 'LOCAL', currency: 'EUR', total: '30.00', lines: 1 }],
        AE01: [{ basis: 'DOCUMENT', currency: 'AED', total: '10.00', lines: 1 }, { basis: 'LOCAL', currency: 'AED', total: '10.00', lines: 1 }],
      }));
    }
    if (decoded.endsWith('/fiscal-periods/Periods')) {
      const filter = parseFilter(url.searchParams.get('$filter'));
      const codes = selectedCodes(url.searchParams.get('companies'), state);
      let rows = FISCAL_ROWS.filter((row) => codes.includes(row.company_code) && matchesFilter(row, filter));
      const skip = Number(url.searchParams.get('$skip') ?? 0);
      const top = Number(url.searchParams.get('$top') ?? 200);
      return json(route, { value: rows.slice(skip, skip + top) });
    }
    if (decoded.endsWith('/incomplete-origin/Coverage') || decoded.endsWith('/incomplete-origin/Groups')) {
      return json(route, { value: [] });
    }
    if (decoded.endsWith('/po-counts/Companies')) {
      const codes = selectedCodes(url.searchParams.get('companies'), state);
      return json(route, { value: PO_COUNT_COMPANIES.filter((row) => codes.includes(row.company_code)) });
    }
    if (decoded.endsWith('/po-counts/Vendors')) {
      const codes = selectedCodes(url.searchParams.get('companies'), state);
      return json(route, { value: PO_COUNT_VENDORS.filter((row) => codes.includes(row.company_code)) });
    }
    if (decoded.includes('/open-commitment/Groups')) return json(route, { value: [] });
    if (decoded.includes('/commitment-ageing/Coverage') || decoded.includes('/commitment-ageing/Groups')) {
      const table = decoded.endsWith('/Coverage') ? [{ version: 11, company_code: 'IE01', business_date: '2026-02-28', time_zone: 'Europe/London', metric_revision: 'v1', max_lookback_days: 365, categories: 'PO', included_states: 'ACTIVE', included_lines: 2, lines_outside_window: 0, lines_truncated: 0 }] : [];
      return json(route, { value: table });
    }
    if (decoded.endsWith('/lifecycle/Statuses')) return json(route, { value: [] });
    if (decoded.includes('/down-payment-chains/')) return json(route, { value: [] });
    if (decoded.includes('/invoice-timing/') || decoded.includes('/payables-ageing/') || decoded.includes('/people/') || decoded.includes('/received/')) {
      return odataError(route, 424, 'SourceNotPublished', 'This measure has not been published for the selection');
    }
    if (decoded.includes('/information/')) return json(route, { value: [] });
    if (decoded.includes('/feeds/') || decoded.includes('/run/') || decoded.includes('/snapshots/') || decoded.includes('/settings/') || decoded.includes('/access-admin/')) {
      return json(route, { value: [], '@odata.count': 0 });
    }
    if (decoded.includes('/needs') || decoded.includes('/incomplete-origin')) return json(route, { value: [] });
    return odataError(route, 424, 'SourceNotPublished', 'Mock endpoint is not published in this acceptance fixture');
  });

  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, (route) => json(route, {
    value: state.companies.map((company) => ({
      code: company.code, name: company.name, currency: company.local, local_currency: company.local,
    })),
  }));
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, async (route) => {
    if (options.access) return options.access(route, state);
    return json(route, { roles: state.roles });
  });

  return state;
}

// ---- Scope helpers shared by redesign specs --------------------------------

export async function openScopePicker(page) {
  const visibleDialog = async () => {
    const dialogs = page.getByRole('dialog');
    const count = await dialogs.count();
    for (let index = 0; index < count; index += 1) {
      const dialog = dialogs.nth(index);
      if (await dialog.isVisible().catch(() => false)) return dialog;
    }
    return null;
  };
  const already = await visibleDialog();
  if (already) return already;
  const candidates = [
    page.getByRole('button', { name: /edit filters/i }),
    page.getByRole('button', { name: /choose scope/i }),
    page.getByRole('button', { name: /company|companies|scope/i }),
    page.locator('.scope-summary'),
  ];
  for (const candidate of candidates) {
    const count = await candidate.count();
    for (let index = 0; index < count; index += 1) {
      const button = candidate.nth(index);
      if (!(await button.isVisible().catch(() => false))) continue;
      await button.click();
      const dialog = await visibleDialog();
      if (dialog) return dialog;
    }
  }
  throw new Error('Company/scope picker dialog did not open');
}

export async function chooseScope(page, { companies = [], all = false, from = '', to = '', currency } = {}) {
  const dialog = await openScopePicker(page);
  const allOption = dialog.getByLabel(/All(?: I can access| companies)/i).first();
  if (await allOption.count()) {
    if (all) await allOption.check();
    else if (await allOption.isChecked().catch(() => false)) await allOption.uncheck();
  }
  if (!all) {
    const selectedMode = dialog.getByRole('radio', { name: /Selected companies/i });
    if (await selectedMode.count()) await selectedMode.check();
    const search = dialog.getByLabel(/Search companies|Find company/i).first();
    if (await search.count()) await search.fill('');
    // Make the requested set exact: clear companies that are not part of it so
    // repeated calls behave like switching scope, not adding to it.
    const boxes = dialog.getByRole('checkbox');
    const count = await boxes.count();
    for (let index = 0; index < count; index += 1) {
      const box = boxes.nth(index);
      const text = await box.evaluate((element) => `${element.getAttribute('aria-label') ?? ''} ${element.parentElement?.textContent ?? ''}`);
      if (/All(?: I can access| companies)/i.test(text)) continue;
      const wanted = companies.some((code) => text.includes(code));
      if (wanted) {
        if (!(await box.isChecked().catch(() => false))) await box.check();
      } else if (await box.isChecked().catch(() => false)) {
        await box.uncheck();
      }
    }
  }
  if (from || to) {
    const period = dialog.getByLabel(/^Period$|Reporting period/i).first();
    if (await period.count()) {
      const options = await period.locator('option').allTextContents();
      const custom = options.find((option) => /custom/i.test(option));
      if (custom) await period.selectOption({ label: custom });
    }
    if (from) await dialog.getByLabel(/Posted from|^From$/i).first().fill(from);
    if (to) await dialog.getByLabel(/Posted to|^To$/i).first().fill(to);
  }
  if (currency === 'document') {
    const document = dialog.getByRole('radio', { name: /Document currency/i });
    if (await document.count()) await document.check();
  }
  const apply = dialog.getByRole('button', { name: /^(Apply|Show)/i }).last();
  await apply.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}
