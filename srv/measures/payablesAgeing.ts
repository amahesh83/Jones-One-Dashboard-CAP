import { addDecimal, parseDecimal, toFixedDecimal, type Decimal } from './decimal.ts';

export type InvoiceAgeBasis = 'posting_date';

export interface PayablesAgeingSettings {
  /** Finance decision 0.9 must explicitly select a date basis. There is no default. */
  age_basis?: InvoiceAgeBasis;
}

export interface PayablesAgeRow {
  company_code: string;
  document_key: string;
  line_key: string;
  /** Open/cleared classification in the position already reconstructed as of the requested date. */
  item_state: 'OPEN' | 'CLEARED';
  dates: Partial<Record<InvoiceAgeBasis, string>>;
  basis: 'DOCUMENT' | 'LOCAL';
  currency: string;
  /** Amount in the already reconstructed net open position at as_of, not a current balance. */
  open_amount: string;
  /** Taken over from the former system: its posting date is the upload, so it has no invoice age. */
  migrated?: boolean;
}

/** The group of the migration items, beside the age buckets. They are part of the payable. */
export const MIGRATED_BUCKET = 'MIGRATED';

export interface PayablesAgeGroup {
  basis: 'DOCUMENT' | 'LOCAL';
  company_code: string;
  currency: string;
  bucket: string;
  total: string;
  line_count: number;
  row_keys: string[];
}

const DATE_FIELDS: InvoiceAgeBasis[] = ['posting_date'];

function validDate(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`Payables invoice age ${label} must be YYYY-MM-DD`);
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error(`Payables invoice age ${label} is invalid`);
  }
  return value;
}

function bucketFor(days: number, ends: number[]): string {
  const start = ends.reduce((previous, end) => end < days ? end + 1 : previous, 0);
  const end = ends.find((value) => days <= value);
  return end === undefined ? `${ends.at(-1)! + 1}+` : `${start}-${end}`;
}

/**
 * Group vendor items from a position already reconstructed at the requested as-of date.
 * The caller supplies status and amount as of that date; current status is not historical
 * reconstruction. No due-date rule, clearing rule, look-back, or default basis is inferred here.
 */
export function calculatePayablesAgeing(
  rows: PayablesAgeRow[],
  options: { settings: PayablesAgeingSettings; as_of: string; currencyDecimals: Record<string, number> },
): { age_basis: InvoiceAgeBasis; as_of: string; bucket_labels: string[]; groups: PayablesAgeGroup[] } {
  const ageBasis = options.settings.age_basis;
  if (!ageBasis) throw new Error('Supplier invoice ageing is unavailable: Finance decision 0.9 must set the invoice-age basis');
  if (!DATE_FIELDS.includes(ageBasis)) throw new Error('Supplier invoice ageing has an unsupported age basis');
  const asOf = validDate(options.as_of, 'as-of date');
  const ends = [30, 60, 90];
  const labels = [...ends.map((end, index) => `${index === 0 ? 0 : ends[index - 1]! + 1}-${end}`), `${ends.at(-1)! + 1}+`];
  const seen = new Set<string>();
  const groups = new Map<string, { basis: 'DOCUMENT' | 'LOCAL'; company_code: string; currency: string; bucket: string; amount: Decimal; row_keys: string[] }>();

  for (const row of rows) {
    if (!row || !['DOCUMENT', 'LOCAL'].includes(row.basis) || !['OPEN', 'CLEARED'].includes(row.item_state) ||
      !/^[A-Za-z0-9]{1,10}$/.test(row.company_code) || !/^[A-Za-z0-9]{1,20}$/.test(row.document_key) || !/^[A-Za-z0-9]{1,5}$/.test(row.line_key) ||
      !/^[A-Z]{3}$/.test(row.currency)) throw new Error('Supplier invoice ageing row is invalid');
    const rowKey = `${row.company_code}/${row.document_key}/${row.line_key}`;
    const duplicateKey = JSON.stringify([row.company_code, row.document_key, row.line_key, row.basis]);
    if (seen.has(duplicateKey)) throw new Error('Duplicate supplier invoice ageing row key within basis');
    seen.add(duplicateKey);
    // Validate every row before filtering so malformed/unknown source data cannot become a zero.
    const date = validDate(row.dates?.[ageBasis], `${ageBasis} for ${rowKey}`);
    const precision = options.currencyDecimals[row.currency];
    if (!Number.isInteger(precision) || precision! < 0 || precision! > 6) throw new Error(`Unsupported currency precision: ${row.currency}`);
    const amount = parseDecimal(row.open_amount);
    toFixedDecimal(amount, precision!);
    const dayDiff = Math.floor((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86400000);
    if (dayDiff < 0) throw new Error(`Supplier invoice age ${ageBasis} is after the as-of date for ${rowKey}`);
    if (row.item_state !== 'OPEN' || amount.coefficient === 0n) continue;
    const bucket = row.migrated ? MIGRATED_BUCKET : bucketFor(dayDiff, ends);
    const key = [row.basis, row.company_code, row.currency, bucket].join('|');
    let group = groups.get(key);
    if (!group) {
      group = { basis: row.basis, company_code: row.company_code, currency: row.currency, bucket, amount: parseDecimal('0'), row_keys: [] };
      groups.set(key, group);
    }
    group.amount = addDecimal(group.amount, amount);
    group.row_keys.push(`${row.document_key}/${row.line_key}`);
  }

  const basisOrder = { DOCUMENT: 0, LOCAL: 1 };
  const order = [...labels, MIGRATED_BUCKET];
  return {
    age_basis: ageBasis,
    as_of: asOf,
    bucket_labels: labels,
    groups: [...groups.values()].sort((a, b) => basisOrder[a.basis] - basisOrder[b.basis] || a.company_code.localeCompare(b.company_code) || a.currency.localeCompare(b.currency) || order.indexOf(a.bucket) - order.indexOf(b.bucket))
      .map(({ amount, row_keys, ...group }) => ({ ...group, total: toFixedDecimal(amount, options.currencyDecimals[group.currency]!), line_count: row_keys.length, row_keys })),
  };
}
