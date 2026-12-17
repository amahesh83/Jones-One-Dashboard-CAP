import { addDecimal, parseDecimal, subtractDecimal, toFixedDecimal, type Decimal } from './decimal.ts';
import {
  calculateOpenCommitment, type OpenCommitmentOptions, type OpenCommitmentRow,
} from './openCommitment.ts';

export interface CommitmentAgeingSettings {
  metric_revision: string;
  bucket_upper_days: number[];
  max_lookback_days: number;
  row_cap: number;
}

export interface CommitmentAgeingOptions extends Omit<OpenCommitmentOptions, 'date_from' | 'date_to'> {
  business_date: string;
  time_zone: string;
  ageing: CommitmentAgeingSettings;
}

export interface CommitmentAgeingGroup {
  basis: 'DOCUMENT' | 'LOCAL';
  company_code: string;
  currency: string;
  category: 'PO' | 'SCHEDULING_AGREEMENT';
  bucket: string;
  open_commitment: string;
  lines: number;
}

export interface CommitmentAgeingLine {
  company_code: string;
  document_key: string;
  line_key: string;
  currency_document: string;
  currency_local: string;
  category: 'PO' | 'SCHEDULING_AGREEMENT';
  document_date: string;
  age_days: number;
  bucket: string;
  open_document: string;
  open_local: string;
}

export interface CommitmentAgeingResult {
  metric_revision: 'commitment-ageing-v1';
  business_date: string;
  time_zone: string;
  buckets: string[];
  max_lookback_days: number;
  included_lines: number;
  lines_outside_window: number;
  groups: CommitmentAgeingGroup[];
  lines: CommitmentAgeingLine[];
  lines_truncated: boolean;
}

/** One selected company's slice of the same single pass: its counts and its own capped line list. */
export interface CommitmentAgeingCompanyResult {
  company_code: string;
  business_date: string;
  time_zone: string;
  metric_revision: 'commitment-ageing-v1';
  max_lookback_days: number;
  included_lines: number;
  lines_outside_window: number;
  lines_truncated: boolean;
  lines: CommitmentAgeingLine[];
}

export interface CommitmentAgeingDetailedResult {
  full: CommitmentAgeingResult;
  companies: CommitmentAgeingCompanyResult[];
}

function fail(message: string): never {
  throw new Error(`Commitment ageing input rejected: ${message}`);
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

/** UTC midnight for a validated YYYY-MM-DD date (the ledger validation has already checked it is a real date). */
function utcMidnightMs(value: string): number {
  return Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10)));
}

function labels(bounds: number[]): string[] {
  const lows = [0, ...bounds.map((bound) => bound + 1)];
  return [...bounds.map((bound, index) => `${lows[index]}-${bound}`), `${lows.at(-1)}+`];
}

function bucketFor(age: number, settings: CommitmentAgeingSettings, names: string[]): string {
  return names[settings.bucket_upper_days.filter((bound) => bound < age).length];
}

function validateAgeing(options: CommitmentAgeingOptions): string[] {
  const { ageing } = options;
  if (!validDate(options.business_date) || typeof options.time_zone !== 'string' || !options.time_zone) {
    fail('configured business date and time zone required');
  }
  try {
    new Intl.DateTimeFormat('en', { timeZone: options.time_zone });
  } catch {
    fail('valid configured time zone required');
  }
  if (!ageing || ageing.metric_revision !== 'commitment-ageing-v1' ||
    !Array.isArray(ageing.bucket_upper_days) || ageing.bucket_upper_days.length !== 3 ||
    ageing.bucket_upper_days.some((bound, i) => !Number.isInteger(bound) || bound < 1 ||
      (i > 0 && bound <= ageing.bucket_upper_days[i - 1])) ||
    ageing.bucket_upper_days.join(',') !== '30,60,90' ||
    !Number.isInteger(ageing.max_lookback_days) || ageing.max_lookback_days !== 730 ||
    !Number.isInteger(ageing.row_cap) || ageing.row_cap !== 5000) {
    fail('invalid configured ageing settings');
  }
  return labels(ageing.bucket_upper_days);
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const ZERO: Decimal = { coefficient: 0n, scale: 0 };

/** A line before its amounts are formatted: formatting is deferred until after the cap, so discarded lines never pay for it. */
interface AgeingLineDraft {
  company_code: string;
  document_key: string;
  line_key: string;
  currency_document: string;
  currency_local: string;
  category: 'PO' | 'SCHEDULING_AGREEMENT';
  document_date: string;
  age_days: number;
  bucket: string;
  open_document_amount: Decimal;
  open_local_amount: Decimal;
}

function formatLines(drafts: AgeingLineDraft[], options: CommitmentAgeingOptions): CommitmentAgeingLine[] {
  return drafts.map((line) => ({
    company_code: line.company_code, document_key: line.document_key, line_key: line.line_key,
    currency_document: line.currency_document, currency_local: line.currency_local,
    category: line.category, document_date: line.document_date, age_days: line.age_days, bucket: line.bucket,
    open_document: toFixedDecimal(line.open_document_amount, options.currency_decimals[line.currency_document]),
    open_local: toFixedDecimal(line.open_local_amount, options.currency_decimals[line.currency_local]),
  }));
}

function compareDraftLines(a: AgeingLineDraft, b: AgeingLineDraft): number {
  return compareText(a.company_code, b.company_code) ||
    compareText(a.document_key, b.document_key) || compareText(a.line_key, b.line_key);
}

/**
 * The one pass both entry points share. The 4.4 validation runs once over the whole ledger; the
 * ageing loop then buckets every line a single time and, alongside the full result, accumulates
 * each selected company's counts and line list. Deriving the per-company slices from this pass
 * (instead of re-running the whole calculation once per company) is the performance fix: the old
 * publication path paid the full validation-plus-bucketing cost 2 + number-of-companies times.
 */
function calculateAgeing(
  rows: OpenCommitmentRow[], options: CommitmentAgeingOptions,
): { full: CommitmentAgeingResult; byCompany: Map<string, { included: number; outside: number; lines: AgeingLineDraft[] }> } {
  if ('date_from' in options || 'date_to' in options) {
    fail('date ranges are not supported; use the configured business date and look-back');
  }
  const buckets = validateAgeing(options);
  // Reuse the complete 4.4 validation and decision table before any age or scope filtering.
  calculateOpenCommitment(rows, options);
  const selected = new Set(options.companies);
  const selectedCategories = new Set(options.settings.categories);
  const selectedStates = new Set(options.settings.included_states);
  const businessMs = utcMidnightMs(options.business_date);
  const [firstBound, secondBound, thirdBound] = options.ageing.bucket_upper_days;
  const groups = new Map<string, { basis: 'DOCUMENT' | 'LOCAL'; company_code: string; currency: string;
    category: 'PO' | 'SCHEDULING_AGREEMENT'; bucket: string; total: Decimal; lines: number }>();
  const byCompany = new Map<string, { included: number; outside: number; lines: AgeingLineDraft[] }>(
    options.companies.map((company_code) => [company_code, { included: 0, outside: 0, lines: [] }]));
  const lineRows: AgeingLineDraft[] = [];
  let included = 0;
  let outside = 0;
  for (const row of rows) {
    if (!selected.has(row.company_code) || !selectedCategories.has(row.document_category) ||
      (row.item_state !== 'DELETED' && !selectedStates.has(row.item_state))) continue;
    if (row.item_state === 'DELETED' || row.final_invoice === 'Y' || row.invoice_expected === 'N') continue;
    const age = (businessMs - utcMidnightMs(row.document_date)) / 86_400_000;
    const documentLimit = row.delivery_completed === 'Y' ? row.received_document : row.net_document;
    const localLimit = row.delivery_completed === 'Y' ? row.received_local : row.net_local;
    const open = (limit: string, invoiced: string) => {
      const difference = subtractDecimal(parseDecimal(limit), parseDecimal(invoiced));
      return difference.coefficient < 0n ? ZERO : difference;
    };
    const document = open(documentLimit, row.invoiced_document);
    const local = open(localLimit, row.invoiced_local);
    // Open commitment totals each basis independently, so a line whose document open value floors
    // to zero can still carry a positive local open value. Gating the whole line on the document
    // basis dropped those LOCAL amounts from the buckets (issue #58: BH02/LOCAL/BHD, DK01/LOCAL/...).
    const openOnEitherBasis = document.coefficient > 0n || local.coefficient > 0n;
    const company = byCompany.get(row.company_code)!;
    if (!openOnEitherBasis || age < 0 || age > options.ageing.max_lookback_days) {
      if (openOnEitherBasis && (age < 0 || age > options.ageing.max_lookback_days)) {
        outside += 1;
        company.outside += 1;
      }
      continue;
    }
    const bucket = age <= firstBound ? buckets[0] : age <= secondBound ? buckets[1] : age <= thirdBound ? buckets[2] : buckets[3];
    const category = row.document_category as 'PO' | 'SCHEDULING_AGREEMENT';
    const sign = row.return_item === 'Y' ? -1n : 1n;
    for (const [basis, currency, amount] of [
      ['DOCUMENT', row.currency_document, document], ['LOCAL', row.currency_local, local],
    ] as const) {
      const key = `${basis}\0${row.company_code}\0${currency}\0${category}\0${bucket}`;
      const group = groups.get(key) ?? { basis, company_code: row.company_code, currency, category,
        bucket, total: ZERO, lines: 0 };
      group.total = addDecimal(group.total, { coefficient: amount.coefficient * sign, scale: amount.scale });
      group.lines += 1;
      groups.set(key, group);
    }
    included += 1;
    company.included += 1;
    const draft: AgeingLineDraft = { company_code: row.company_code, document_key: row.document_key, line_key: row.line_key,
      currency_document: row.currency_document, currency_local: row.currency_local,
      category, document_date: row.document_date, age_days: age, bucket,
      open_document_amount: { coefficient: document.coefficient * sign, scale: document.scale },
      open_local_amount: { coefficient: local.coefficient * sign, scale: local.scale } };
    lineRows.push(draft);
    company.lines.push(draft);
  }
  lineRows.sort(compareDraftLines);
  const sortedGroups = [...groups.values()].sort((a, b) => compareText(a.basis, b.basis) ||
    compareText(a.company_code, b.company_code) || compareText(a.currency, b.currency) ||
    compareText(a.category, b.category) || compareText(a.bucket, b.bucket)).map((group) => ({
      basis: group.basis, company_code: group.company_code, currency: group.currency,
      category: group.category, bucket: group.bucket,
      open_commitment: toFixedDecimal(group.total, options.currency_decimals[group.currency]), lines: group.lines,
    }));
  // Counted line totals above always include every in-window item; only this drill-through list is capped.
  const full: CommitmentAgeingResult = { metric_revision: 'commitment-ageing-v1', business_date: options.business_date,
    time_zone: options.time_zone, buckets, max_lookback_days: options.ageing.max_lookback_days,
    included_lines: included, lines_outside_window: outside, groups: sortedGroups,
    lines: formatLines(lineRows.slice(0, options.ageing.row_cap), options),
    lines_truncated: lineRows.length > options.ageing.row_cap };
  return { full, byCompany };
}

export function calculateCommitmentAgeing(rows: OpenCommitmentRow[], options: CommitmentAgeingOptions): CommitmentAgeingResult {
  return calculateAgeing(rows, options).full;
}

/**
 * The full result plus, from the same pass, each selected company's counts and its own capped
 * (sorted) line list — exactly what re-running {@link calculateCommitmentAgeing} per company used
 * to produce, at one pass over the ledger instead of one per company.
 */
export function calculateCommitmentAgeingByCompany(
  rows: OpenCommitmentRow[], options: CommitmentAgeingOptions,
): CommitmentAgeingDetailedResult {
  const { full, byCompany } = calculateAgeing(rows, options);
  return {
    full,
    companies: options.companies.map((company_code) => {
      const company = byCompany.get(company_code)!;
      const sorted = [...company.lines].sort(compareDraftLines);
      return {
        company_code, business_date: full.business_date, time_zone: full.time_zone,
        metric_revision: full.metric_revision, max_lookback_days: full.max_lookback_days,
        included_lines: company.included, lines_outside_window: company.outside,
        lines_truncated: company.lines.length > options.ageing.row_cap,
        lines: formatLines(sorted.slice(0, options.ageing.row_cap), options),
      };
    }),
  };
}

export { bucketFor as commitmentAgeBucket };
