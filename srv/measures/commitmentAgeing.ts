import { addDecimal, parseDecimal, subtractDecimal, toFixedDecimal } from './decimal.ts';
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

function fail(message: string): never {
  throw new Error(`Commitment ageing input rejected: ${message}`);
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function daysBetween(from: string, to: string): number {
  return (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000;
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

export function calculateCommitmentAgeing(rows: OpenCommitmentRow[], options: CommitmentAgeingOptions): CommitmentAgeingResult {
  if ('date_from' in options || 'date_to' in options) {
    fail('date ranges are not supported; use the configured business date and look-back');
  }
  const buckets = validateAgeing(options);
  // Reuse the complete 4.4 validation and decision table before any age or scope filtering.
  calculateOpenCommitment(rows, options);
  const selected = new Set(options.companies);
  const groups = new Map<string, { basis: 'DOCUMENT' | 'LOCAL'; company_code: string; currency: string;
    category: 'PO' | 'SCHEDULING_AGREEMENT'; bucket: string; total: ReturnType<typeof parseDecimal>; lines: number }>();
  const lineRows: CommitmentAgeingLine[] = [];
  let included = 0;
  let outside = 0;
  for (const row of rows) {
    if (!selected.has(row.company_code) || !options.settings.categories.includes(row.document_category) ||
      (row.item_state !== 'DELETED' && !options.settings.included_states.includes(row.item_state))) continue;
    if (row.item_state === 'DELETED' || row.final_invoice === 'Y' || row.invoice_expected === 'N') continue;
    const age = daysBetween(row.document_date, options.business_date);
    const documentLimit = row.delivery_completed === 'Y' ? row.received_document : row.net_document;
    const localLimit = row.delivery_completed === 'Y' ? row.received_local : row.net_local;
    const open = (limit: string, invoiced: string) => {
      const difference = subtractDecimal(parseDecimal(limit), parseDecimal(invoiced));
      return difference.coefficient < 0n ? parseDecimal('0') : difference;
    };
    const document = open(documentLimit, row.invoiced_document);
    if (document.coefficient <= 0n || age < 0 || age > options.ageing.max_lookback_days) {
      if (document.coefficient > 0n && (age < 0 || age > options.ageing.max_lookback_days)) outside += 1;
      continue;
    }
    const local = open(localLimit, row.invoiced_local);
    const bucket = bucketFor(age, options.ageing, buckets);
    const category = row.document_category as 'PO' | 'SCHEDULING_AGREEMENT';
    const sign = row.return_item === 'Y' ? -1n : 1n;
    for (const [basis, currency, amount] of [
      ['DOCUMENT', row.currency_document, document], ['LOCAL', row.currency_local, local],
    ] as const) {
      const key = `${basis}\0${row.company_code}\0${currency}\0${category}\0${bucket}`;
      const group = groups.get(key) ?? { basis, company_code: row.company_code, currency, category,
        bucket, total: parseDecimal('0'), lines: 0 };
      group.total = addDecimal(group.total, { coefficient: amount.coefficient * sign, scale: amount.scale });
      group.lines += 1;
      groups.set(key, group);
    }
    included += 1;
    lineRows.push({ company_code: row.company_code, document_key: row.document_key, line_key: row.line_key,
      currency_document: row.currency_document, currency_local: row.currency_local,
      category, document_date: row.document_date, age_days: age, bucket,
      open_document: toFixedDecimal({ coefficient: document.coefficient * sign, scale: document.scale },
        options.currency_decimals[row.currency_document]),
      open_local: toFixedDecimal({ coefficient: local.coefficient * sign, scale: local.scale },
        options.currency_decimals[row.currency_local]) });
  }
  lineRows.sort((a, b) => compareText(a.company_code, b.company_code) ||
    compareText(a.document_key, b.document_key) || compareText(a.line_key, b.line_key));
  const sortedGroups = [...groups.values()].sort((a, b) => compareText(a.basis, b.basis) ||
    compareText(a.company_code, b.company_code) || compareText(a.currency, b.currency) ||
    compareText(a.category, b.category) || compareText(a.bucket, b.bucket)).map((group) => ({
      basis: group.basis, company_code: group.company_code, currency: group.currency,
      category: group.category, bucket: group.bucket,
      open_commitment: toFixedDecimal(group.total, options.currency_decimals[group.currency]), lines: group.lines,
    }));
  // Counted line totals above always include every in-window item; only this drill-through list is capped.
  return { metric_revision: 'commitment-ageing-v1', business_date: options.business_date,
    time_zone: options.time_zone, buckets, max_lookback_days: options.ageing.max_lookback_days,
    included_lines: included, lines_outside_window: outside, groups: sortedGroups,
    lines: lineRows.slice(0, options.ageing.row_cap), lines_truncated: lineRows.length > options.ageing.row_cap };
}

export { bucketFor as commitmentAgeBucket };
