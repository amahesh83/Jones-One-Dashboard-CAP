// Deterministic synthetic fixtures and OData route mocks for the V3 redesign
// acceptance specs. Every company code, name, document key and amount here is
// fabricated test data. No SAP connection, real business data or credentials.
//
// The generator keeps money as exact decimal text (BigInt at six places) and
// returns the same shapes the dashboard's existing OData services publish.
// Route mocks are installed per page; unmatched reads return 424 so a spec can
// never accidentally fall through to another dataset or write path.
import { Buffer } from 'node:buffer';
import { crc32, inflateRawSync } from 'node:zlib';
import { expect } from '@playwright/test';
import { toCsv, toXlsx } from '../srv/files.ts';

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

// Exact decimal text -> integer at `scale` places. Unsupported precision is
// rejected, never truncated: a seven-place or malformed synthetic amount is a
// fixture error rather than silently altered money.
function toScaled(text) {
  const shown = String(text);
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(shown);
  if (!match) throw new Error(`Not a plain decimal: ${shown}`);
  const fraction = match[3] ?? '';
  if (fraction.length > scale) {
    throw new Error(`Unsupported decimal precision (more than ${scale} places): ${shown}`);
  }
  const value = BigInt(`${match[2]}${fraction.padEnd(scale, '0')}`);
  return match[1] === '-' && value !== 0n ? -value : value;
}

export function addExact(left, right) {
  return toScaled(left) + toScaled(right);
}

// Integer at `scale` places -> exact text in the currency's own places. The
// value must fit those places; trailing zeros beyond the currency scale are
// harmless, any non-zero digit there is refused rather than rounded.
function fixedScaled(value, currency) {
  const places = DECIMALS[currency];
  if (places === undefined) throw new Error(`Unknown currency scale: ${currency}`);
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(scale + 1, '0');
  const whole = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(digits.length - scale);
  const kept = fraction.slice(0, places);
  const rest = fraction.slice(places);
  if (rest && /[1-9]/.test(rest)) {
    throw new Error(`Amount exceeds ${currency} precision (${places} decimal places)`);
  }
  const text = places ? `${whole}.${kept}` : whole;
  return `${negative ? '-' : ''}${text}`;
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

// ---- Invoiced export fixture: the service's own CSV/XLSX writers ------------

// Column contract of InvoicedService.Lines (srv/invoiced-service.cds @jod.export.columns).
export const INVOICED_EXPORT_COLUMNS = [
  ['company_code', 'text'], ['posting_date', 'text'], ['document_key', 'text'], ['line_key', 'text'],
  ['origin', 'text'], ['event_kind', 'text'], ['net_document', 'amount'], ['currency_document', 'text'],
  ['net_local', 'amount'], ['currency_local', 'text'], ['reversal_document', 'text'], ['reversal_line', 'text'],
];

// Builds the genuine export bytes and its workbook sheet from the fixture state.
// Amounts are encoded in their currency's own places with exact decimal
// arithmetic; scope, sort order and posting-date bounds match the service.
export function invoicedExport(state, args = {}) {
  const codes = selectedCodes(args.companies ?? 'all', state);
  const authorised = new Set(state.companies.map((company) => company.code));
  const refused = codes.some((code) => !authorised.has(code));
  const from = args.date_from ?? '';
  const to = args.date_to ?? '';
  const format = args.format ?? 'csv';
  if (format !== 'csv' && format !== 'xlsx') throw new Error(`Unsupported export format: ${format}`);
  const lines = refused ? [] : state.lines
    .filter((row) => codes.includes(row.company_code))
    .filter((row) => !from || row.posting_date >= from)
    .filter((row) => !to || row.posting_date <= to)
    .slice()
    .sort((a, b) => [a.company_code, a.posting_date, a.document_key, a.line_key].join('\u0000')
      .localeCompare([b.company_code, b.posting_date, b.document_key, b.line_key].join('\u0000')));
  const rows = lines.map((row) => ({
    company_code: row.company_code,
    posting_date: row.posting_date,
    document_key: row.document_key,
    line_key: row.line_key,
    origin: row.origin,
    event_kind: row.event_kind,
    net_document: fixedScaled(toScaled(row.net_document), row.currency_document),
    currency_document: row.currency_document,
    net_local: fixedScaled(toScaled(row.net_local), row.currency_local),
    currency_local: row.currency_local,
    reversal_document: row.reversal_document ?? '',
    reversal_line: row.reversal_line ?? '',
  }));
  const about = [
    ['product', 'Jones One Dashboard'],
    ['view', 'Invoiced rows'],
    ['definition', 'Signed, net of tax, credits and reversals netted, by posting date. No total across currencies.'],
    ['data_version', String(state.version)],
    ['companies', codes.join(' ')],
    ['companies_not_published', codes.filter((code) => state.unpublished.includes(code)).join(' ') || 'none'],
    ['posting_dates', from ? `${from} to ${to || from}` : 'all'],
    ['company_names', 'withheld'],
    ['exported_at', '2026-01-01T00:00:00.000Z'],
    ['exported_by', 'synthetic-fixture'],
    ['row_count', String(rows.length)],
    ['status', 'unaudited management information'],
  ];
  const sheet = { columns: INVOICED_EXPORT_COLUMNS, rows, about };
  return {
    refused,
    format,
    sheet,
    filename: `jod_invoiced_v${state.version}.${format}`,
    contentType: format === 'xlsx'
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'text/csv; charset=utf-8',
    bytes: format === 'xlsx' ? toXlsx(sheet) : toCsv(sheet),
  };
}

function decodeXml(text) {
  return text.replace(/&(lt|gt|quot|apos|amp|#13);/g, (_, entity) => ({
    lt: '<', gt: '>', quot: '"', apos: "'", amp: '&', '#13': '\r',
  })[entity]);
}

function zipEntries(bytes) {
  const buffer = Buffer.from(bytes);
  const end = buffer.lastIndexOf(Buffer.from('PK\u0005\u0006', 'latin1'));
  if (end < 0) throw new Error('Not a ZIP workbook: no end-of-central-directory record');
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const files = {};
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) throw new Error('Malformed ZIP central directory');
    const method = buffer.readUInt16LE(at + 10);
    const checksum = buffer.readUInt32LE(at + 16);
    const size = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
    if (buffer.readUInt32LE(local) !== 0x04034b50) throw new Error('Malformed ZIP local header');
    const localName = buffer.readUInt16LE(local + 26);
    const localExtra = buffer.readUInt16LE(local + 28);
    const start = local + 30 + localName + localExtra;
    const packed = buffer.subarray(start, start + size);
    const raw = method === 0 ? packed : method === 8 ? inflateRawSync(packed) : null;
    if (!raw) throw new Error(`Unsupported ZIP compression method ${method}`);
    if (crc32(raw) !== checksum) throw new Error(`ZIP checksum mismatch for ${name}`);
    files[name] = raw.toString('utf8');
    at += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

function rowCells(xml) {
  return [...xml.matchAll(/<c(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/c>)/g)].map((match) => {
    const inner = match[1] ?? '';
    const value = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1]
      ?? /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/.exec(inner)?.[1];
    return value === undefined ? '' : decodeXml(value);
  });
}

// Opens an XLSX package as a workbook: verifies the OOXML parts, resolves the
// workbook relationships and reads each worksheet's rows and typed cell text.
export function readXlsxWorkbook(bytes) {
  const files = zipEntries(bytes);
  for (const part of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels']) {
    if (!files[part]) throw new Error(`Workbook is missing ${part}`);
  }
  if (!/spreadsheetml/.test(files['[Content_Types].xml'])
    || !/spreadsheetml\.sheet\.main\+xml/.test(files['[Content_Types].xml'])) {
    throw new Error('Workbook content types do not declare a spreadsheet');
  }
  const targets = {};
  for (const match of files['xl/_rels/workbook.xml.rels'].matchAll(/<Relationship\s+([^>]*?)\/>/g)) {
    const id = /Id="([^"]*)"/.exec(match[1])?.[1];
    const target = /Target="([^"]*)"/.exec(match[1])?.[1];
    if (id && target) targets[id] = target;
  }
  const sheets = [...files['xl/workbook.xml'].matchAll(/<sheet\s+([^>]*?)\/>/g)].map((match) => {
    const name = decodeXml(/name="([^"]*)"/.exec(match[1])?.[1] ?? '');
    const id = /r:id="([^"]*)"/.exec(match[1])?.[1];
    const target = targets[id];
    if (!target) throw new Error(`Workbook sheet ${name} has no worksheet relationship`);
    const part = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    const xml = files[part];
    if (!xml || !/<worksheet\b/.test(xml)) throw new Error(`Workbook part ${part} is not a worksheet`);
    const rows = [...xml.matchAll(/<row(?:\s[^>]*)?>([\s\S]*?)<\/row>/g)].map((row) => rowCells(row[1]));
    return { name, part, rows };
  });
  if (!sheets.length) throw new Error('Workbook declares no worksheets');
  return { files, sheets };
}

export function parseCallArgs(url) {
  const decoded = decodeURIComponent(url);
  const open = decoded.indexOf('(', decoded.indexOf('/odata/v4/'));
  const close = decoded.indexOf(')', open);
  const args = {};
  if (open !== -1 && close !== -1) {
    for (const match of decoded.slice(open + 1, close).matchAll(/(\w+)=('(?:[^']|'')*'|[^,]*)/g)) {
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

// invoiced/monthly (AUD-70): the same lines by calendar month of the posting date, one row per month, company,
// basis and currency. A month without lines has no row.
function invoiceMonthly(state, args) {
  const summary = invoiceSummary(state, args);
  if (summary.status !== 200) return summary;
  const rest = { ...summary.body };
  delete rest.totals;
  const codes = selectedCodes(args.companies, state).filter((code) => !state.unpublished.includes(code));
  const from = args.date_from ?? '';
  const to = args.date_to ?? '';
  const groups = new Map();
  const unknown = new Map();
  for (const row of state.lines) {
    if (!codes.includes(row.company_code)) continue;
    if ((from && row.posting_date < from) || (to && row.posting_date > to)) continue;
    const month = row.posting_date.slice(0, 7);
    for (const [basis, currency, amount] of [
      ['DOCUMENT', row.currency_document, row.net_document],
      ['LOCAL', row.currency_local, row.net_local],
    ]) {
      const key = [month, row.company_code, basis, currency].join('|');
      const where = row.origin === 'PO' || row.origin === 'NON_PO' ? groups : unknown;
      const current = where.get(key) ?? { month, company_code: row.company_code, basis, currency, amounts: [], lines: 0 };
      current.amounts.push(amount);
      current.lines += 1;
      where.set(key, current);
    }
  }
  const last = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
  const sorted = (map) => [...map.keys()].sort().map((key) => map.get(key));
  const months = sorted(groups).map(({ amounts, ...group }) => ({
    ...group,
    date_from: from > `${group.month}-01` ? from : `${group.month}-01`,
    date_to: to && to < last(group.month) ? to : last(group.month),
    total: exactTotal(amounts, group.currency),
  }));
  const notes = sorted(unknown).map(({ month, company_code, basis, currency, lines }) => (
    { month, company_code, basis, currency, lines, origin: 'UNKNOWN' }));
  return { status: 200, body: { ...rest, no_activity: [], company_dates: [], months, notes } };
}

function allocationTotals(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.company_code, row.basis, row.currency]);
    const current = groups.get(key) ?? {
      company_code: row.company_code, basis: row.basis, currency: row.currency,
      source_line_count: 0, allocated_share_count: 0, unassigned_line_count: 0,
      source_amounts: [], allocated_amounts: [],
    };
    current.source_line_count += row.source_line_count;
    current.allocated_share_count += row.allocated_share_count;
    current.unassigned_line_count += row.unassigned_line_count;
    current.source_amounts.push(row.source_total);
    current.allocated_amounts.push(row.allocated_total);
    groups.set(key, current);
  }
  return [...groups.values()]
    .sort((a, b) => JSON.stringify([a.company_code, a.basis, a.currency])
      .localeCompare(JSON.stringify([b.company_code, b.basis, b.currency])))
    .map(({ source_amounts, allocated_amounts, ...group }) => ({
      ...group,
      source_total: exactTotal(source_amounts, group.currency),
      allocated_total: exactTotal(allocated_amounts, group.currency),
    }));
}

function allocationScope(state, args) {
  const codes = selectedCodes(args.companies, state);
  const authorised = new Set(state.companies.map((company) => company.code));
  if (codes.some((code) => !authorised.has(code))) {
    return { status: 403, body: { error: { code: 'Forbidden', message: 'Company scope is not permitted' } } };
  }
  const published = codes.filter((code) => !state.unpublished.includes(code));
  const not_published = codes.filter((code) => state.unpublished.includes(code));
  return { status: 200, published, not_published };
}

function allocationSummary(state, args) {
  const scope = allocationScope(state, args);
  if (scope.status !== 200) return scope;
  const totals = allocationTotals(ALLOCATION_GROUPS.filter((row) => scope.published.includes(row.company_code)));
  return {
    status: 200,
    body: {
      readiness: totals.length ? 'ready' : 'no-data',
      version: ALLOCATION_VERSION,
      not_published: scope.not_published,
      totals,
    },
  };
}

function allocationFilterOptions(state, args) {
  const scope = allocationScope(state, args);
  if (scope.status !== 200) return scope;
  const rows = ALLOCATION_GROUPS.filter((row) => scope.published.includes(row.company_code));
  const distinct = (field) => [...new Set(rows.map((row) => row[field]).filter(Boolean))].sort();
  return {
    status: 200,
    body: {
      version: ALLOCATION_VERSION,
      companies: distinct('company_code'),
      bases: distinct('basis'),
      currencies: distinct('currency'),
      categories: distinct('category'),
    },
  };
}

function allocationExport(args, entity, rows) {
  const format = args.format ?? 'csv';
  if (format !== 'csv' && format !== 'xlsx') throw new Error(`Unsupported export format: ${format}`);
  const columns = ALLOCATION_EXPORT_COLUMNS[entity];
  const exportedRows = rows.map((row) => Object.fromEntries(
    columns.map(([name]) => [name, row[name] ?? '']),
  ));
  const sheet = {
    columns,
    rows: exportedRows,
    about: [
      ['product', 'Jones One Dashboard'],
      ['view', `Allocation ${entity.toLowerCase()}`],
      ['data_version', String(ALLOCATION_VERSION)],
      ['exported_at', '2026-01-01T00:00:00.000Z'],
      ['exported_by', 'synthetic-fixture'],
      ['row_count', String(exportedRows.length)],
      ['status', 'unaudited management information'],
    ],
  };
  return {
    format,
    sheet,
    bytes: format === 'xlsx' ? toXlsx(sheet) : toCsv(sheet),
    contentType: format === 'xlsx'
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'text/csv; charset=utf-8',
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

// Synthetic Allocation publication: two planned PO lines for IE01 split once onto
// two account lines in each basis, plus one AE01 line. Exact decimals only.
const ALLOCATION_VERSION = 8;

const ALLOCATION_COVERAGE = [
  { version: ALLOCATION_VERSION, company_code: 'IE01', source_line_count: 2, account_row_count: 2 },
  { version: ALLOCATION_VERSION, company_code: 'AE01', source_line_count: 1, account_row_count: 1 },
];

const ALLOCATION_GROUPS = [
  {
    version: ALLOCATION_VERSION, company_code: 'IE01', basis: 'DOCUMENT', currency: 'EUR', category: 'PO',
    source_line_count: 2, allocated_share_count: 2, unassigned_line_count: 0,
    source_total: '160.000000', allocated_total: '160.000000',
  },
  {
    version: ALLOCATION_VERSION, company_code: 'IE01', basis: 'LOCAL', currency: 'EUR', category: 'PO',
    source_line_count: 2, allocated_share_count: 2, unassigned_line_count: 0,
    source_total: '160.000000', allocated_total: '160.000000',
  },
  {
    version: ALLOCATION_VERSION, company_code: 'AE01', basis: 'DOCUMENT', currency: 'AED', category: 'PO',
    source_line_count: 1, allocated_share_count: 1, unassigned_line_count: 0,
    source_total: '200.000000', allocated_total: '200.000000',
  },
  {
    version: ALLOCATION_VERSION, company_code: 'AE01', basis: 'LOCAL', currency: 'AED', category: 'PO',
    source_line_count: 1, allocated_share_count: 1, unassigned_line_count: 0,
    source_total: '200.000000', allocated_total: '200.000000',
  },
];

function allocationLine(company_code, document_key, line_key, basis, currency, amount, extra = {}) {
  return {
    version: ALLOCATION_VERSION, company_code, document_key, line_key, basis, account_line: '001',
    category: 'PO', currency, cost_center: 'CC1000', wbs_element: '', gl_account: '630000',
    anln1: '', anln2: '', aufnr: '', nplnr: '', prctr: '', kokrs: '', kblnr: '', kblpos: '',
    projn: '', kstrg: '', fipos: '', fistl: '', geber: '', grant_nbr: '', fkber: '', lstar: '',
    vbeln: '', vbelp: '', prznr: '', amount, ...extra,
  };
}

const ALLOCATION_LINES = [
  allocationLine('IE01', '4500000010', '00010', 'DOCUMENT', 'EUR', '100.000000'),
  allocationLine('IE01', '4500000011', '00020', 'DOCUMENT', 'EUR', '60.000000', { cost_center: 'CC2000' }),
  allocationLine('IE01', '4500000010', '00010', 'LOCAL', 'EUR', '100.000000'),
  allocationLine('IE01', '4500000011', '00020', 'LOCAL', 'EUR', '60.000000', { cost_center: 'CC2000' }),
  allocationLine('AE01', '4500000020', '00010', 'DOCUMENT', 'AED', '200.000000'),
  allocationLine('AE01', '4500000020', '00010', 'LOCAL', 'AED', '200.000000'),
];

const ALLOCATION_EXPORT_COLUMNS = {
  Coverage: [['company_code', 'text'], ['source_line_count', 'amount'], ['account_row_count', 'amount']],
  Groups: [['company_code', 'text'], ['basis', 'text'], ['currency', 'text'], ['category', 'text'],
    ['source_line_count', 'amount'], ['allocated_share_count', 'amount'], ['unassigned_line_count', 'amount'],
    ['source_total', 'amount'], ['allocated_total', 'amount']],
  Lines: [['company_code', 'text'], ['document_key', 'text'], ['line_key', 'text'], ['basis', 'text'],
    ['account_line', 'text'], ['category', 'text'], ['currency', 'text'], ['cost_center', 'text'],
    ['wbs_element', 'text'], ['gl_account', 'text'], ['anln1', 'text'], ['anln2', 'text'], ['aufnr', 'text'],
    ['nplnr', 'text'], ['prctr', 'text'], ['kokrs', 'text'], ['kblnr', 'text'], ['kblpos', 'text'],
    ['projn', 'text'], ['kstrg', 'text'], ['fipos', 'text'], ['fistl', 'text'], ['geber', 'text'],
    ['grant_nbr', 'text'], ['fkber', 'text'], ['lstar', 'text'], ['vbeln', 'text'], ['vbelp', 'text'],
    ['prznr', 'text'], ['amount', 'amount']],
};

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

  const paidVersion = state.version + 1;
  const committedVersion = state.version + 1;
  const RECEIVED_VERSION = 7;
  const TIMING_VERSION = 11;
  const DPC_VERSION = 11;
  const OPEN_COMMITMENT_VERSION = 8;
  const LIFECYCLE_VERSION = 8;

  const paidRows = [
    {
      version: paidVersion, company_code: 'IE01', month: '2026-01', entry_class: 'VENDOR_PAYMENT',
      basis: 'DOCUMENT', currency: 'EUR', source_year: '2026', payment_key: '1500000001',
      line_key: '001', event_key: '5100000001', amount: '110.000000',
    },
    {
      version: paidVersion, company_code: 'IE01', month: '2026-02', entry_class: 'VENDOR_PAYMENT',
      basis: 'DOCUMENT', currency: 'EUR', source_year: '2026', payment_key: '1500000002',
      line_key: '001', event_key: '5100000002', amount: '-110.000000',
    },
  ];

  const committedRows = [
    {
      version: committedVersion, company_code: 'IE01', document_key: '4500000010', line_key: '00010',
      category: 'PO', document_date: '2026-01-15', amount_document: '100.000000',
      currency_document: 'EUR', amount_local: '100.000000', currency_local: 'EUR',
    },
    {
      version: committedVersion, company_code: 'IE01', document_key: '4500000011', line_key: '00020',
      category: 'PO', document_date: '2026-02-10', amount_document: '60.000000',
      currency_document: 'EUR', amount_local: '60.000000', currency_local: 'EUR',
    },
  ];

  const receivedRows = [
    {
      version: RECEIVED_VERSION, company_code: 'IE01', document_key: '4500000001', line_key: '00010',
      year_key: '2026', receipt_key: '5100000001', receipt_line: '000001', account_assignment: '00',
      posting_date: '2026-01-15', amount_document: '125.000000', currency_document: 'EUR',
      amount_local: '125.000000', currency_local: 'EUR',
    },
  ];

  const timingCoverageRows = [
    {
      version: TIMING_VERSION, company_code: 'IE01', loaded_at: '2026-02-28T00:00:00.000Z',
      source_invoice_count: 5, pair_rows: 3, ambiguous_invoices: 2,
    },
  ];
  const timingGroupRows = [
    {
      version: TIMING_VERSION, company_code: 'IE01', metric_revision: 'invoice-timing-v1',
      definition: 'Invoice posting date minus unambiguous receipt posting date in whole calendar days.',
      status: 'available', measured: 3, unknown: 2, ambiguous_invoices: 2, median_days: '0.0',
      exception_count: 0, earliest_exception_days: null, latest_exception_days: null,
    },
  ];

  const dpcCoverageRows = [
    {
      version: DPC_VERSION, company_code: 'IE01', period_from: '2026-01-01', period_through: '2026-02-28',
      running_from: '2026-01-01', running_through: '2026-02-28', chain_rows: 4, document_rows: 7,
      segment_rows: 13,
    },
  ];
  const dpcGroupRows = [
    {
      version: DPC_VERSION, company_code: 'IE01', currency: 'EUR', certified_period: '100.000000',
      certified_running_total: '165.000000', awaiting_release: '15.250000', released: '90.000000',
      payable: '80.000000', retention_held: '10.000000', paid: '40.000000', still_to_pay: '40.000000',
      reconciliation_verdict: 'mismatch', awaiting_ledger: '15.250000', awaiting_control: null,
      awaiting_difference: null, awaiting_verdict: 'not_available', retention_ledger: '-10.000000',
      retention_control: '-9.000000', retention_difference: '-1.000000', retention_verdict: 'mismatch',
      contributing_row_keys: '["D1/1","D1/2"]',
    },
  ];
  const dpcChainRows = [
    {
      version: DPC_VERSION, company_code: 'IE01', currency: 'EUR', chain_id: 'C100',
      purchase_order: '4500001', purchase_order_item: '10', vendor_code: 'V001',
      flags: '["end-of-job"]', certified_period: '100.000000',
      certified_running_total: '165.000000', awaiting_release: '15.250000', released: '90.000000',
      payable: '80.000000', retention_held: '10.000000', paid: '40.000000',
      still_to_pay: '40.000000', contributing_row_keys: '["D1/1","D1/2"]',
    },
  ];

  const openCommitmentRows = [
    {
      version: OPEN_COMMITMENT_VERSION, company_code: 'IE01', category: 'PO', basis: 'DOCUMENT',
      currency: 'EUR', open_commitment: '30.000000', line_count: 1,
    },
    {
      version: OPEN_COMMITMENT_VERSION, company_code: 'IE01', category: 'PO', basis: 'LOCAL',
      currency: 'EUR', open_commitment: '30.000000', line_count: 1,
    },
  ];

  const lifecycleRows = [
    {
      version: LIFECYCLE_VERSION, company_code: 'IE01', group_kind: 'PO_LINE', category: 'PO',
      dimension: 'DELIVERY', status: 'OPEN', currency: 'EUR', line_count: 3, document_net: '50.000000',
    },
  ];

  const listBody = (url, rows, version = null) => {
    if (version !== null) {
      const expected = url.searchParams.get('expected_version');
      if (expected && expected !== String(version)) return null;
    }
    const codes = selectedCodes(url.searchParams.get('companies'), state);
    const predicates = parseFilter(url.searchParams.get('$filter'));
    const filtered = rows
      .filter((row) => codes.includes(row.company_code))
      .filter((row) => matchesFilter(row, predicates));
    const skip = Number(url.searchParams.get('$skip') ?? 0);
    const top = Number(url.searchParams.get('$top') ?? 200);
    return { '@odata.count': filtered.length, value: filtered.slice(skip, skip + top) };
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

    if (decoded.includes('/invoiced/monthly(')) {
      const result = invoiceMonthly(state, parseCallArgs(route.request().url()));
      return json(route, result.body, result.status);
    }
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
      const exported = invoicedExport(state, args);
      if (exported.refused) return odataError(route, 403, 'Forbidden', 'Company scope is not permitted');
      return route.fulfill({
        status: 200, contentType: exported.contentType, body: exported.bytes,
        headers: { 'content-disposition': `attachment; filename="${exported.filename}"` },
      });
    }
    if (decoded.endsWith('/paid/Lines')) {
      const body = listBody(url, paidRows, paidVersion);
      if (!body) return odataError(route, 409, 'VersionChanged', 'The published snapshot changed since this view was loaded');
      return json(route, body);
    }
    if (decoded.endsWith('/committed/Lines')) {
      const body = listBody(url, committedRows, committedVersion);
      if (!body) return odataError(route, 409, 'VersionChanged', 'The published snapshot changed since this view was loaded');
      return json(route, body);
    }
    if (decoded.endsWith('/received/Events')) {
      const body = listBody(url, receivedRows, RECEIVED_VERSION);
      if (!body) return odataError(route, 409, 'VersionChanged', 'The published snapshot changed since this view was loaded');
      if (url.searchParams.get('$select') === 'version') {
        const first = body.value[0];
        return json(route, { value: first ? [{ version: first.version }] : [] });
      }
      return json(route, body);
    }
    if (decoded.endsWith('/invoice-timing/Coverage')) {
      const body = listBody(url, timingCoverageRows, TIMING_VERSION);
      if (!body) return odataError(route, 409, 'VersionChanged', 'The published snapshot changed since this view was loaded');
      return json(route, body);
    }
    if (decoded.endsWith('/invoice-timing/Groups')) {
      const body = listBody(url, timingGroupRows, TIMING_VERSION);
      if (!body) return odataError(route, 409, 'VersionChanged', 'The published snapshot changed since this view was loaded');
      return json(route, body);
    }
    if (decoded.endsWith('/down-payment-chains/Coverage')) {
      const body = listBody(url, dpcCoverageRows, DPC_VERSION);
      if (!body) return odataError(route, 409, 'VersionChanged', 'The published snapshot changed since this view was loaded');
      return json(route, body);
    }
    if (decoded.endsWith('/down-payment-chains/Groups')) {
      const body = listBody(url, dpcGroupRows, DPC_VERSION);
      if (!body) return odataError(route, 409, 'VersionChanged', 'The published snapshot changed since this view was loaded');
      return json(route, body);
    }
    if (decoded.endsWith('/down-payment-chains/Chains')) {
      const body = listBody(url, dpcChainRows, DPC_VERSION);
      if (!body) return odataError(route, 409, 'VersionChanged', 'The published snapshot changed since this view was loaded');
      return json(route, body);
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
    if (decoded.endsWith('/open-commitment/Groups')) {
      const body = listBody(url, openCommitmentRows, OPEN_COMMITMENT_VERSION);
      if (!body) return odataError(route, 409, 'VersionChanged', 'The published snapshot changed since this view was loaded');
      return json(route, body);
    }
    if (decoded.includes('/commitment-ageing/Coverage') || decoded.includes('/commitment-ageing/Groups')) {
      const table = decoded.endsWith('/Coverage') ? [{ version: 11, company_code: 'IE01', business_date: '2026-02-28', time_zone: 'Europe/London', metric_revision: 'v1', max_lookback_days: 365, categories: 'PO', included_states: 'ACTIVE', included_lines: 2, lines_outside_window: 0, lines_truncated: 0 }] : [];
      return json(route, { value: table });
    }
    if (decoded.includes('/allocation/summary(')) {
      const result = allocationSummary(state, parseCallArgs(route.request().url()));
      return json(route, result.body, result.status);
    }
    if (decoded.includes('/allocation/filterOptions(')) {
      const result = allocationFilterOptions(state, parseCallArgs(route.request().url()));
      return json(route, result.body, result.status);
    }
    if (decoded.endsWith('/allocation/Coverage') || decoded.endsWith('/allocation/Groups') || decoded.endsWith('/allocation/Lines')) {
      const table = decoded.endsWith('/Coverage') ? ALLOCATION_COVERAGE
        : decoded.endsWith('/Groups') ? ALLOCATION_GROUPS : ALLOCATION_LINES;
      const body = listBody(url, table, ALLOCATION_VERSION);
      if (!body) return odataError(route, 409, 'VersionChanged', 'The published snapshot changed since this view was loaded');
      return json(route, body);
    }
    if (/\/allocation\/export(?:Coverage|Groups|Lines)\(/.test(decoded)) {
      const args = parseCallArgs(route.request().url());
      if (args.expected_version && args.expected_version !== String(ALLOCATION_VERSION)) {
        return odataError(route, 409, 'VersionChanged', 'The published snapshot changed since this view was loaded');
      }
      const scope = allocationScope(state, args);
      if (scope.status !== 200) return json(route, scope.body, scope.status);
      const entity = decoded.includes('exportCoverage') ? 'Coverage'
        : decoded.includes('exportGroups') ? 'Groups' : 'Lines';
      const table = entity === 'Coverage' ? ALLOCATION_COVERAGE
        : entity === 'Groups' ? ALLOCATION_GROUPS : ALLOCATION_LINES;
      const rows = table.filter((row) => scope.published.includes(row.company_code));
      const exported = allocationExport(args, entity, rows);
      return route.fulfill({
        status: 200, contentType: exported.contentType, body: exported.bytes,
        headers: { 'content-disposition': `attachment; filename="jod_allocation-${entity.toLowerCase()}_v${ALLOCATION_VERSION}.${exported.format}"` },
      });
    }
    if (decoded.endsWith('/lifecycle/Statuses')) {
      const body = listBody(url, lifecycleRows, LIFECYCLE_VERSION);
      if (!body) return odataError(route, 409, 'VersionChanged', 'The published snapshot changed since this view was loaded');
      return json(route, body);
    }
    if (decoded.includes('/invoice-timing/') || decoded.includes('/payables-ageing/') || decoded.includes('/people/') || decoded.includes('/received/')) {
      return odataError(route, 424, 'SourceNotPublished', 'This measure has not been published for the selection');
    }
    // AUD-07: a screen says Synthetic only when a publication does, so this fixture says it is.
    if (decoded.includes('/information/measures')) return json(route, { value: [{ measure: 'invoiced', source: 'synthetic' }] });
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
    page.getByRole('button', { name: /^Companies:/ }),
    page.locator('.scope-summary'),
    page.getByRole('button', { name: /company|companies|scope/i }),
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
