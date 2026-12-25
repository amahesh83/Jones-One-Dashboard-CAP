import { eurAsked } from './eur-read.ts';
import { currencyTotals } from './currency-totals.ts';
import { invoicedEurHeadline, invoicedEurMonthly, monthDays } from './invoiced-eur.ts';
import cds from '@sap/cds';
import { sapBlank, sapDate } from './source-values.ts';
import { RunProblem } from './run-problems.ts';
import { assertIndicator, rawCurrencyPlaces } from './problem-values.ts';
import { contribution, type ExceptionContribution, type MeasureException } from './measure-exceptions.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import { recordQuery } from './audit.ts';
import { chosenCompanies } from './scope.ts';
import { checkVersion, summarise } from './summary.ts';

export type Origin = 'PO' | 'NON_PO';
export type Basis = 'DOCUMENT' | 'LOCAL';
export const ORIGINS: readonly Origin[] = ['PO', 'NON_PO'];

export interface InvoiceRow {
  company_code: string;
  document_key: string;
  line_key: string;
  posting_date: string;
  origin: Origin;
  event_kind: 'INVOICE' | 'CREDIT_MEMO' | 'REVERSAL';
  net_document: string;
  currency_document: string;
  net_local: string;
  currency_local: string;
  reversal_document: string;
  reversal_line: string;
}

export interface GroupTotal {
  basis: Basis;
  company_code: string;
  currency: string;
  origin: Origin;
  total: string;
  row_keys: string[];
}

export interface Calculation {
  groups: GroupTotal[];
}

export interface InvoiceOptions {
  currency_decimals: Record<string, number>;
  /**
   * Whether the load's TCURX extract is known complete (srv/source-values.ts), threaded by the
   * DB build that read the map (srv/core-invoiced.ts). Pure/caller-supplied uses omit it, where
   * the shared helper's two-decimal default for a missing currency is preserved exactly as before.
   */
  tcurx_complete?: boolean;
  company_currencies: Record<string, string>;
  max_rows?: number;
  date_from?: string;
  date_to?: string;
  controls?: Array<[Basis, string, string, number, string]>;
}

export interface SourceRow {
  source: 'PO' | 'VENDOR' | 'GL';
  company_code: string;
  document_key: string;
  line_key: string;
  posting_date: string;
  status?: string;
  debit_credit: string;
  document_amount: string;
  currency_document: string;
  local_amount: string;
  currency_local: string;
  company_currency: string;
  reversal_document?: string;
  reversal_line?: string;
  header_company_code?: string | null;
  purchase_order?: string;
  posting_key?: string;
  accounting_type?: string;
  special_gl?: string;
  tax_document?: string;
  tax_local?: string;
  tax_code?: string;
  has_po_lines?: boolean;
}

export interface SourceResult {
  rows: InvoiceRow[];
  exclusions: Array<{ company_code: string; reason: string; count: number }>;
  diagnostics: Array<{ company_code: string; reason: string; count: number }>;
  /** Rows left out with a LIST reason (blank currency, blank mandatory date), for RunProblems/DataNotes. */
  exceptions: MeasureException[];
}

type Decimal = { coefficient: bigint; scale: number };

function fail(message: string): never {
  throw new Error(message);
}

function decimal(value: unknown): Decimal {
  if (typeof value !== 'string' || value.length > 64 || !/^[+-]?\d+(?:\.\d+)?$/.test(value)) {
    return fail('Amount must be finite plain decimal text');
  }
  const negative = value.startsWith('-');
  const unsigned = value.replace(/^[+-]/, '');
  const [whole, fraction = ''] = unsigned.split('.');
  const digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, '');
  return { coefficient: BigInt(`${negative ? '-' : ''}${digits}`), scale: fraction.length };
}

function power10(power: number): bigint {
  return 10n ** BigInt(power);
}

function add(left: Decimal, right: Decimal): Decimal {
  const scale = Math.max(left.scale, right.scale);
  return {
    coefficient: left.coefficient * power10(scale - left.scale) + right.coefficient * power10(scale - right.scale),
    scale,
  };
}

function negate(value: Decimal): Decimal {
  return { coefficient: -value.coefficient, scale: value.scale };
}

function subtract(left: Decimal, right: Decimal): Decimal {
  return add(left, negate(right));
}

function compare(left: Decimal, right: Decimal): number {
  const scale = Math.max(left.scale, right.scale);
  const a = left.coefficient * power10(scale - left.scale);
  const b = right.coefficient * power10(scale - right.scale);
  return a < b ? -1 : a > b ? 1 : 0;
}

function shift(value: Decimal, exponent: number): Decimal {
  if (exponent >= 0) return { coefficient: value.coefficient * power10(exponent), scale: value.scale };
  const scale = value.scale - exponent;
  return { coefficient: value.coefficient, scale };
}

function fixed(value: Decimal, places: number): string {
  const scale = Math.max(value.scale, places);
  let coefficient = value.coefficient * power10(scale - value.scale);
  const negative = coefficient < 0n;
  if (negative) coefficient = -coefficient;
  let digits = coefficient.toString().padStart(scale + 1, '0');
  if (scale > places) {
    const extra = scale - places;
    const divisor = power10(extra);
    if (coefficient % divisor !== 0n) return fail('Amount exceeds declared currency precision');
    digits = (coefficient / divisor).toString().padStart(places + 1, '0');
  }
  const formatted = places === 0 ? digits : `${digits.slice(0, -places)}.${digits.slice(-places)}`;
  return `${negative && coefficient !== 0n ? '-' : ''}${formatted}`;
}

function validKey(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value === value.trim() && /^[\x20-\x7e]+$/.test(value);
}

function date(value: unknown, sap = false): string {
  if (typeof value !== 'string') return fail('Posting date required');
  const iso = sap ? (/^\d{8}$/.test(value) && value !== '00000000'
    ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}` : '') : value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || iso.startsWith('0000')) return fail('Unexpected posting date');
  const parsed = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== iso) return fail('Invalid posting date');
  return iso;
}

function currencyPlaces(currency: string, options: InvoiceOptions): number {
  // TCURX split (F7): an incomplete extract and an unusable CURRDEC are named STOPs (RunProblem),
  // never a relabelled bare sentence; the two-decimal default is kept for a caller-supplied map.
  return rawCurrencyPlaces(currency, options.currency_decimals, options.tcurx_complete ?? true,
    { table_name: 'TCURX', field_name: 'CURRDEC', currency_document: currency });
}

function external(value: string, currency: string, options: InvoiceOptions): Decimal {
  return shift(decimal(value), 2 - currencyPlaces(currency, options));
}

function canonicalAmount(value: string, currency: string, options: InvoiceOptions): Decimal {
  const places = currencyPlaces(currency, options);
  const parsed = decimal(value);
  fixed(parsed, places);
  return parsed;
}

function groupKey(basis: Basis, company: string, currency: string, origin: Origin): string {
  return JSON.stringify([basis, company, currency, origin]);
}

export function calculateInvoiced(rows: InvoiceRow[], options: InvoiceOptions): Calculation {
  const maxRows = options.max_rows ?? 100_000;
  if (!Number.isInteger(maxRows) || maxRows < 1 || rows.length > maxRows) return fail('Invoice row bound exceeded');
  if ((options.date_from === undefined) !== (options.date_to === undefined)) return fail('Both posting-date bounds are required');
  const from = options.date_from === undefined ? undefined : date(options.date_from);
  const to = options.date_to === undefined ? undefined : date(options.date_to);
  if (from && to && from > to) return fail('Posting-date bounds are reversed');
  const seen = new Set<string>();
  const normalized: Array<{ row: InvoiceRow; document: Decimal; local: Decimal; day: string }> = [];
  for (const row of rows) {
    if (!row || Object.keys(row).sort().join(',') !== [
      'company_code', 'currency_document', 'currency_local', 'document_key', 'event_kind', 'line_key',
      'net_document', 'net_local', 'origin', 'posting_date', 'reversal_document', 'reversal_line',
    ].sort().join(',')) return fail('Unexpected invoice row shape');
    if (![row.company_code, row.document_key, row.line_key, row.reversal_document, row.reversal_line].every(validKey)) {
      if (!(row.reversal_document === '' && row.reversal_line === '' &&
        [row.company_code, row.document_key, row.line_key].every(validKey))) return fail('Invoice keys must be non-empty text');
    }
    const day = date(row.posting_date);
    if (!ORIGINS.includes(row.origin) || !['INVOICE', 'CREDIT_MEMO', 'REVERSAL'].includes(row.event_kind)) {
      return fail('Unknown invoice classification');
    }
    for (const currency of [row.currency_document, row.currency_local]) {
      // Blanks are listed by the source step (normalizeSourceRows); a blank reaching here is a wiring error, not a guess.
      if (sapBlank(currency)) return fail('Blank invoice currency was not listed by the source step');
      if (!/^[A-Z]{3}$/.test(currency)) return fail(`Invalid invoice currency: ${String(currency)}`);
      currencyPlaces(currency, options);
    }
    if (options.company_currencies[row.company_code] !== row.currency_local) return fail('Local currency differs from company currency');
    const identity = JSON.stringify([row.company_code, row.document_key, row.line_key]);
    if (seen.has(identity)) return fail('Duplicate invoice posting line');
    seen.add(identity);
    const document = canonicalAmount(row.net_document, row.currency_document, options);
    const local = canonicalAmount(row.net_local, row.currency_local, options);
    if (row.event_kind === 'INVOICE' && (document.coefficient < 0n || local.coefficient < 0n)) return fail('Invoice sign rejected');
    if (row.event_kind === 'CREDIT_MEMO' && (document.coefficient > 0n || local.coefficient > 0n)) return fail('Credit memo sign rejected');
    if ((document.coefficient < 0n) !== (local.coefficient < 0n) && document.coefficient !== 0n && local.coefficient !== 0n) {
      return fail('Document and local signs disagree');
    }
    const hasDocRef = row.reversal_document !== '';
    const hasLineRef = row.reversal_line !== '';
    if (hasDocRef !== hasLineRef || (row.event_kind === 'REVERSAL') !== hasDocRef) return fail('Exact reversal reference required');
    normalized.push({ row, document, local, day });
  }

  const byKey = new Map(normalized.map((item) => [`${item.row.company_code}\0${item.row.document_key}\0${item.row.line_key}`, item]));
  const reversed = new Set<string>();
  for (const item of normalized) {
    if (item.row.event_kind !== 'REVERSAL') continue;
    const targetKey = `${item.row.company_code}\0${item.row.reversal_document}\0${item.row.reversal_line}`;
    const original = byKey.get(targetKey);
    const originalKey = targetKey;
    if (!original || original.row.event_kind === 'REVERSAL' || reversed.has(originalKey)) return fail('Missing, chained, or duplicate reversal source');
    if (item.row.origin !== original.row.origin || item.row.currency_document !== original.row.currency_document ||
      item.row.currency_local !== original.row.currency_local || compare(item.document, negate(original.document)) !== 0 ||
      compare(item.local, negate(original.local)) !== 0 || item.day < original.day) return fail('Reversal does not exactly negate its source');
    reversed.add(originalKey);
  }

  if (options.controls) {
    if (!options.controls.length) return fail('Invoice controls required');
    const actual = new Map<string, { count: number; amount: Decimal }>();
    for (const item of normalized) {
      for (const [basis, currency, amount] of [
        ['DOCUMENT', item.row.currency_document, item.document],
        ['LOCAL', item.row.currency_local, item.local],
      ] as const) {
        const key = groupKey(basis, item.row.company_code, currency, 'PO');
        const current = actual.get(key) ?? { count: 0, amount: { coefficient: 0n, scale: 0 } };
        current.count += 1;
        current.amount = add(current.amount, amount);
        actual.set(key, current);
      }
    }
    const expected = new Map<string, { count: number; amount: Decimal }>();
    for (const [basis, company, currency, count, total] of options.controls) {
      if (!['DOCUMENT', 'LOCAL'].includes(basis) || !validKey(company) || !/^[A-Z]{3}$/.test(currency) ||
        !Number.isInteger(count) || count < 1) return fail('Invalid invoice control');
      const key = groupKey(basis, company, currency, 'PO');
      if (expected.has(key)) return fail('Duplicate invoice control');
      expected.set(key, { count, amount: canonicalAmount(total, currency, options) });
    }
    if (actual.size !== expected.size || [...actual].some(([key, value]) => {
      const control = expected.get(key);
      return !control || value.count !== control.count || compare(value.amount, control.amount) !== 0;
    })) return fail('Invoice count or signed amount controls differ');
  }

  const groups = new Map<string, { basis: Basis; company_code: string; currency: string; origin: Origin; amount: Decimal; keys: string[] }>();
  for (const item of normalized) {
    if ((from && item.day < from) || (to && item.day > to)) continue;
    for (const [basis, currency, amount] of [
      ['DOCUMENT', item.row.currency_document, item.document],
      ['LOCAL', item.row.currency_local, item.local],
    ] as const) {
      const key = groupKey(basis, item.row.company_code, currency, item.row.origin);
      const current = groups.get(key) ?? { basis, company_code: item.row.company_code, currency, origin: item.row.origin, amount: { coefficient: 0n, scale: 0 }, keys: [] };
      current.amount = add(current.amount, amount);
      current.keys.push(`${item.row.document_key}/${item.row.line_key}`);
      groups.set(key, current);
    }
  }
  return {
    groups: [...groups.values()].map((group) => ({
      basis: group.basis,
      company_code: group.company_code,
      currency: group.currency,
      origin: group.origin,
      total: fixed(group.amount, currencyPlaces(group.currency, options)),
      row_keys: group.keys.sort(),
    })).sort((a, b) => groupKey(a.basis, a.company_code, a.currency, a.origin).localeCompare(groupKey(b.basis, b.company_code, b.currency, b.origin))),
  };
}

export interface ControlTotal {
  company_code: string;
  period: string; // YYYY-MM of the posting date
  basis: Basis;
  currency: string;
  lines: number;
  total: string;
}

// Totals by company, posting month and currency: what a load is checked against before it goes live.
export function controlTotals(rows: InvoiceRow[], options: InvoiceOptions): ControlTotal[] {
  const found = new Map<string, Omit<ControlTotal, 'total'> & { amount: Decimal }>();
  for (const row of rows) {
    const period = date(row.posting_date).slice(0, 7);
    for (const [basis, currency, value] of [
      ['DOCUMENT', row.currency_document, row.net_document],
      ['LOCAL', row.currency_local, row.net_local],
    ] as const) {
      const key = [row.company_code, period, basis, currency].join(' ');
      const group = found.get(key)
        ?? { company_code: row.company_code, period, basis, currency, lines: 0, amount: { coefficient: 0n, scale: 0 } };
      group.lines += 1;
      group.amount = add(group.amount, canonicalAmount(value, currency, options));
      found.set(key, group);
    }
  }
  return [...found].sort(([a], [b]) => a.localeCompare(b)).map(([, { amount, ...group }]) =>
    ({ ...group, total: fixed(amount, currencyPlaces(group.currency, options)) }));
}

// Exact text in the currency's own places; refuses an amount with more.
export function formatAmount(value: string, currency: string, currency_decimals: Record<string, number>): string {
  return fixed(decimal(value), currencyPlaces(currency, { currency_decimals, company_currencies: {} }));
}

export function sameAmount(left: string, right: string): boolean {
  return compare(decimal(left), decimal(right)) === 0;
}

export interface HeadlineSourceTotal {
  company_code: string;
  basis: string;
  currency: string;
  origin: string;
  total: string;
  lines: number;
}

export interface HeadlineTotal {
  company_code: string;
  basis: Basis;
  currency: string;
  total: string;
  lines: number;
}

// An origin outside the entity's PO/NON_PO allow-list is not summed and not given an invented
// bucket: its lines are counted here so the caller can surface what was left out.
export interface HeadlineNote {
  company_code: string;
  basis: Basis;
  currency: string;
  origin: string;
  lines: number;
}

export interface HeadlineResult {
  totals: HeadlineTotal[];
  notes: HeadlineNote[];
}

// The company-currency headline: one row per company, basis and currency. PO and NON_PO rows in
// the same group are summed on the server in exact decimal arithmetic; currencies and bases are
// never combined, and the sign of credits and reversals is kept.
export function headlineTotals(totals: HeadlineSourceTotal[]): HeadlineResult {
  if (!Array.isArray(totals)) return fail('Headline totals must be an array');
  const groups = new Map<string, {
    basis: Basis; company_code: string; currency: string; amount: Decimal; scale: number; lines: number;
  }>();
  const notes: HeadlineNote[] = [];
  for (const row of totals) {
    if (!row || !['DOCUMENT', 'LOCAL'].includes(row.basis) ||
      typeof row.company_code !== 'string' || !row.company_code.trim() ||
      typeof row.currency !== 'string' || !/^[A-Z]{3}$/.test(row.currency) ||
      !Number.isInteger(row.lines) || row.lines < 0) return fail('Invalid headline total row');
    const basis = row.basis as Basis;
    if (typeof row.origin !== 'string' || !ORIGINS.includes(row.origin as Origin)) {
      if (row.lines > 0) {
        notes.push({
          company_code: row.company_code, basis, currency: row.currency,
          origin: typeof row.origin === 'string' ? row.origin : '', lines: row.lines,
        });
      }
      continue;
    }
    const amount = parseDecimal(row.total);
    const key = JSON.stringify([basis, row.company_code, row.currency]);
    const current = groups.get(key);
    if (current) {
      current.amount = addDecimal(current.amount, amount);
      current.scale = Math.max(current.scale, amount.scale);
      current.lines += row.lines;
    } else {
      groups.set(key, {
        basis, company_code: row.company_code, currency: row.currency,
        amount, scale: amount.scale, lines: row.lines,
      });
    }
  }
  const result = [...groups.values()]
    .sort((a, b) => JSON.stringify([a.basis, a.company_code, a.currency])
      .localeCompare(JSON.stringify([b.basis, b.company_code, b.currency])))
    .map((group) => ({
      company_code: group.company_code,
      basis: group.basis,
      currency: group.currency,
      total: toFixedDecimal(group.amount, group.scale),
      lines: group.lines,
    }));
  return { totals: result, notes };
}

// The headline keeps the summary readiness, version, coverage and not_published rules unchanged;
// only the per-origin totals are collapsed to one row per company, basis and currency.
export async function summariseHeadline(db: any, companies: string[], date_from?: string, date_to?: string) {
  const summary = await summarise(db, companies, date_from, date_to);
  const { totals, notes } = headlineTotals(summary.totals);
  return { ...summary, totals, notes, currency_totals: currencyTotals(totals) };
}

// The headline's totals again, one set per calendar month of the posting date, summed from the published rows. Each
// row says the dates of its Invoiced rows: the month, cut to the dates asked for. Opening them takes the row's company,
// those dates and its currency (a company can invoice in several document currencies in a month).
export async function summariseMonthly(db: any, companies: string[], date_from?: string, date_to?: string) {
  const { totals, ...summary } = await summarise(db, companies, date_from, date_to, true);
  const byMonth = new Map<string, HeadlineSourceTotal[]>();
  for (const row of totals as (HeadlineSourceTotal & { month: string })[]) {
    const same = byMonth.get(row.month);
    if (same) same.push(row);
    else byMonth.set(row.month, [row]);
  }
  const months = [];
  const notes = [];
  for (const month of [...byMonth.keys()].sort()) {
    const dates = monthDays(month, date_from, date_to);
    const collapsed = headlineTotals(byMonth.get(month)!);
    months.push(...collapsed.totals.map((total) => ({ month, ...dates, ...total })));
    notes.push(...collapsed.notes.map((note) => ({ month, ...note })));
  }
  return { ...summary, months, month_totals: currencyTotals(months), notes };
}

// The Invoiced service implementation lives in srv/invoiced-service.ts; register the headline
// read on it when CAP builds the service, so the existing summary and its handlers stay untouched.
(cds as any).on('serving:InvoicedService', (service: any) => {
  service.on('headline', async (req: any) => {
    const db = (cds as any).db;
    const companies = await chosenCompanies(db, req.user.id, req.data.companies);
    const answer = eurAsked(req.data.currency_view) ? await invoicedEurHeadline(db, companies, req.data)
      : await summariseHeadline(db, companies, req.data.date_from, req.data.date_to);
    await recordQuery(db, req.user.id, 'InvoicedService.headline', JSON.stringify(req.data));
    return answer;
  });
  service.on('monthly', async (req: any) => {
    const db = (cds as any).db;
    const companies = await chosenCompanies(db, req.user.id, req.data.companies);
    const answer = eurAsked(req.data.currency_view) ? await invoicedEurMonthly(db, companies, req.data)
      : await summariseMonthly(db, companies, req.data.date_from, req.data.date_to);
    checkVersion(answer as any, req.data.expected_version);
    await recordQuery(db, req.user.id, 'InvoicedService.monthly', JSON.stringify(req.data));
    return answer;
  });
});

export function normalizeSourceRows(sourceRows: SourceRow[], options: InvoiceOptions): SourceResult {
  const rows: InvoiceRow[] = [];
  const excluded = new Map<string, { company_code: string; reason: string; count: number }>();
  const diagnosed = new Map<string, { company_code: string; reason: string; count: number }>();
  const exceptions: MeasureException[] = [];
  const skip = (company: string, reason: string) => {
    const key = `${company}\0${reason}`;
    const item = excluded.get(key) ?? { company_code: company, reason, count: 0 };
    item.count += 1;
    excluded.set(key, item);
  };
  const diagnose = (company: string, reason: string) => {
    const key = `${company}\0${reason}`;
    const item = diagnosed.get(key) ?? { company_code: company, reason, count: 0 };
    item.count += 1;
    diagnosed.set(key, item);
  };
  const tableOf = (source: SourceRow) => source.source === 'PO' ? 'EKBE' : source.source === 'VENDOR' ? 'BSIK/BSAK' : 'RBCO/RBKP';
  const directionOf = (source: SourceRow): number => {
    // An indicator outside S/H (a blank included) is `unknown_code`; a malformed shape `malformed_value`.
    assertIndicator(source.debit_credit, ['S', 'H'], { company_code: source.company_code, table_name: tableOf(source),
      field_name: 'SHKZG', document: source.document_key, item: source.line_key });
    return source.source === 'VENDOR' ? (source.debit_credit === 'H' ? 1 : -1) : (source.debit_credit === 'S' ? 1 : -1);
  };
  // The same valuation the counted path uses, for one basis: tax netted for vendor lines, then the source sign.
  const value = (source: SourceRow, currency: string, raw: string, tax: string | undefined): Decimal => {
    let amount = external(raw, currency, options);
    if (source.source === 'VENDOR') amount = subtract(amount, external(tax ?? '0', currency, options));
    const direction = directionOf(source);
    return direction < 0 ? negate(amount) : amount;
  };
  // A row left out with a reason: its record, and what each basis would have added (a count-only marker
  // when the currency or the period is unknown; the other basis is still valued when it can be).
  const list = (code: string, source: SourceRow, field: string, raw: unknown, day: string | null,
    documentCurrency: string | null, localCurrency: string | null, companyCurrency: string | undefined) => {
    const contributions: ExceptionContribution[] = [];
    let amount: string | undefined;
    let amountCurrency: string | undefined;
    for (const basis of ['DOCUMENT', 'LOCAL'] as const) {
      const currency = basis === 'DOCUMENT' ? documentCurrency : localCurrency ?? companyCurrency;
      const period = day?.slice(0, 7);
      if (!period || !currency) {
        contributions.push(contribution({ set: 'total', company_code: source.company_code, basis: 'UNVALUED', period, currency: 'XXX' }));
        continue;
      }
      const places = currencyPlaces(currency, options);
      const signed = fixed(value(source, currency, basis === 'DOCUMENT' ? source.document_amount : source.local_amount,
        basis === 'DOCUMENT' ? source.tax_document : source.tax_local), places);
      if (amount === undefined) { amount = signed; amountCurrency = currency; }
      contributions.push(contribution({ set: 'total', company_code: source.company_code, basis, period, currency, amount: signed }));
    }
    exceptions.push({
      code,
      record: { company_code: source.company_code, table_name: tableOf(source), field_name: field,
        document: source.document_key, item: source.line_key, value: raw == null ? '' : String(raw),
        amount_document: amount, currency_document: amountCurrency, count: 1 },
      contributions,
    });
  };
  const malformed = (source: SourceRow, field: string, raw: unknown): never => {
    throw new RunProblem('malformed_value', [{ company_code: source.company_code, table_name: tableOf(source), field_name: field,
      document: source.document_key, item: source.line_key, value: raw == null ? '(blank)' : String(raw) }]);
  };
  // The posting day when it is a real date, else null. A currency listing happens before the date rule, so it
  // values the period only when the date is known: a malformed or blank date never invents a month.
  const knownDay = (value: unknown): string | null => {
    try {
      return sapDate(value);
    } catch {
      return null;
    }
  };

  for (const source of sourceRows) {
    const company = source.company_code;
    // Exclusion filters first: a row that is not Invoiced for its own reason is not checked for a date it never needs.
    if (source.source === 'PO') {
      if (!source.purchase_order?.trim()) {
        skip(company, 'Invoice documents: line without a PO');
        continue;
      }
      if (source.header_company_code !== company) {
        skip(company, source.header_company_code ? 'Invoice receipt links to a foreign-company header' : 'Invoice receipt has no matching header');
        continue;
      }
    }
    if (source.source !== 'VENDOR' && source.status?.trim() !== '5') {
      skip(company, `Invoice documents: status ${source.status?.trim() || '(blank)'} is not posted`);
      continue;
    }
    if (source.source === 'VENDOR') {
      if (source.special_gl?.trim()) {
        skip(company, `Vendor lines: special G/L indicator ${source.special_gl.trim()} is not Invoiced`);
        continue;
      }
      if (source.accounting_type?.trim() === 'RMRP') {
        skip(company, 'Vendor lines posted by invoice verification are represented by PO or type B');
        continue;
      }
      if (!['21', '22', '31', '32'].includes(source.posting_key?.trim() ?? '')) {
        skip(company, 'Vendor line posting key is not an invoice or credit memo');
        continue;
      }
    }
    if (source.source === 'GL' && source.has_po_lines) {
      skip(company, 'G/L lines on PO invoices are not non-PO');
      continue;
    }
    if (source.source === 'GL' && typeof source.has_po_lines !== 'boolean') return fail('PO-document membership required for G/L lines');

    // Currencies: one reason per row, document currency before local currency before date.
    const documentCurrency = sapBlank(source.currency_document) ? null : String(source.currency_document).trim();
    if (documentCurrency && !/^[A-Z]{3}$/.test(documentCurrency)) malformed(source, 'WAERS', source.currency_document);
    const localCurrency = sapBlank(source.currency_local) ? null : String(source.currency_local).trim();
    if (localCurrency && !/^[A-Z]{3}$/.test(localCurrency)) malformed(source, 'HSWAE', source.currency_local);
    // T001 is configuration: a blank (SAP blank includes all spaces, §3) is missing, and every company is named;
    // a present but unusable code is malformed, never reported as missing.
    const declaredCurrency = options.company_currencies[company];
    const companyCurrency = sapBlank(declaredCurrency) ? '' : String(declaredCurrency).trim();
    if (!companyCurrency) {
      throw new RunProblem('company_currency_missing', [{ company_code: company, table_name: 'T001', field_name: 'WAERS' }]);
    }
    if (!/^[A-Z]{3}$/.test(companyCurrency)) {
      throw new RunProblem('malformed_value', [{ company_code: company, table_name: 'T001', field_name: 'WAERS', value: companyCurrency }]);
    }
    if (!documentCurrency) {
      list('blank_document_currency', source, 'WAERS', source.currency_document, knownDay(source.posting_date), null, localCurrency, companyCurrency);
      continue;
    }
    if (!localCurrency) {
      list('blank_local_currency', source, 'HSWAE', source.currency_local, knownDay(source.posting_date), documentCurrency, null, companyCurrency);
      continue;
    }
    if (localCurrency !== companyCurrency) {
      skip(company, 'Invoice line in another company\'s local currency');
      continue;
    }

    // Dates after the filters and currencies: blank is period unknown (listed), a present invalid date stops.
    const postingDate: string | null = (() => {
      try {
        return sapDate(source.posting_date);
      } catch {
        return malformed(source, 'BUDAT', source.posting_date);
      }
    })();
    if (postingDate && postingDate.startsWith('0000')) malformed(source, 'BUDAT', source.posting_date);
    if (!postingDate) {
      list('blank_mandatory_date', source, 'BUDAT', source.posting_date, null, documentCurrency, localCurrency, companyCurrency);
      continue;
    }

    const documentPlaces = currencyPlaces(documentCurrency, options);
    const localPlaces = currencyPlaces(localCurrency, options);
    let document = external(source.document_amount, documentCurrency, options);
    let local = external(source.local_amount, localCurrency, options);
    if (source.source === 'VENDOR') {
      const taxDocument = external(source.tax_document ?? '0', documentCurrency, options);
      const taxLocal = external(source.tax_local ?? '0', localCurrency, options);
      document = subtract(document, taxDocument);
      local = subtract(local, taxLocal);
      if (source.tax_code?.trim() && taxDocument.coefficient === 0n) {
        diagnose(company, 'Type A lines with a tax code but no tax amount; value may be gross');
      }
    }
    const direction = directionOf(source);
    if (direction < 0) {
      document = negate(document);
      local = negate(local);
    }
    const reversalDocument = source.reversal_document ?? '';
    const reversalLine = source.reversal_line ?? '';
    const event_kind = reversalDocument ? 'REVERSAL' : (document.coefficient < 0n || local.coefficient < 0n ? 'CREDIT_MEMO' : 'INVOICE');
    rows.push({
      company_code: company,
      document_key: source.document_key,
      line_key: source.line_key,
      posting_date: date(postingDate),
      origin: source.source === 'PO' ? 'PO' : 'NON_PO',
      event_kind,
      net_document: fixed(document, documentPlaces),
      currency_document: documentCurrency,
      net_local: fixed(local, localPlaces),
      currency_local: localCurrency,
      reversal_document: reversalDocument,
      reversal_line: reversalLine,
    });
  }
  return {
    rows,
    exclusions: [...excluded.values()].sort((a, b) => `${a.company_code}/${a.reason}`.localeCompare(`${b.company_code}/${b.reason}`)),
    diagnostics: [...diagnosed.values()].sort((a, b) => `${a.company_code}/${a.reason}`.localeCompare(`${b.company_code}/${b.reason}`)),
    exceptions,
  };
}
