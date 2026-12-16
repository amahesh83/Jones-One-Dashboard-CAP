// Control reconciliation with listed rows (docs/blank-source-values.md §11.1 #1, §12 D2, F5 rulings 4-7).
// A listed row is real and in SAP, so a source control total may still hold it while the built rows do not.
// The rule: a group matches when it is equal as given OR equal after the listed rows of that group are taken
// out, with exact decimal arithmetic. That never invents a negative group: when the source already left
// the row out the direct match holds, and when it did not the adjusted match holds. If neither does, the
// measure's own control check fails as before, and the exception report names the listed rows.
import { compareDecimal, parseDecimal, subtractDecimal, toFixedDecimal, type Decimal } from './decimal.ts';

/** Which control fields a row set has. */
export interface ControlFields {
  counts: string[];
  amounts: string[];
  progress?: boolean;
  /**
   * Which listed-row contribution reconciles the amount named `total`: the unsigned net (default),
   * the signed Committed amount, or the open amount. A listed row without that exact contribution
   * cannot reconcile the group (the subtraction is never made with a different number).
   */
  contribution?: 'net' | 'committed' | 'open';
}

/** How a row set is grouped: by month, as one ALL group, or with no period at all. */
export type PeriodMode = 'month' | 'all' | 'none';

/** What one listed row adds to a control group. Only exact values are carried, never a guess. */
export interface ControlAdjustment {
  company_code: string;
  /** The month of the PO date; absent when the date is blank (period unknown). */
  period?: string;
  basis: string;
  currency: string;
  lines: number;
  /** The unsigned net, for a control that counts net (the build and progress controls). */
  total: string;
  /** The signed Committed amount: return items turned, deleted lines at consumed value. */
  committed?: string;
  /** The signed open amount, as the Open Commitment groups count it. */
  open?: string;
  received?: string;
  invoiced?: string;
}

// A control amount is decimal text in CORE, but a measure may already hold it as a Decimal.
const decimalText = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'coefficient' in value && 'scale' in value) {
    const decimal = value as Decimal;
    return toFixedDecimal(decimal, decimal.scale);
  }
  return String(value ?? '0');
};

const equalAmount = (left: unknown, right: unknown): boolean => {
  try { return compareDecimal(parseDecimal(decimalText(left)), parseDecimal(decimalText(right))) === 0; }
  catch { return String(left ?? '') === String(right ?? ''); }
};

const sameRow = (actual: Record<string, any>, expected: Record<string, any>, fields: ControlFields): boolean =>
  fields.counts.every((name) => Number(actual[name]) === Number(expected[name])) &&
  fields.amounts.every((name) => equalAmount(actual[name], expected[name])) &&
  (!fields.progress || (equalAmount(actual.received, expected.received) && equalAmount(actual.invoiced, expected.invoiced)));

const relevant = (adjustments: ControlAdjustment[], expected: Record<string, any>, mode: PeriodMode): ControlAdjustment[] =>
  adjustments.filter((row) => row.company_code === expected.company_code && row.basis === expected.basis &&
    row.currency === expected.currency && (mode !== 'month' || row.period === expected.period));

/**
 * Whether one control group matches: `direct` as given, `adjusted` after the listed rows of the group are
 * taken out, or `none`. A group present on one side only never matches.
 */
export function reconcileRow(actual: Record<string, any> | undefined, expected: Record<string, any> | undefined,
  adjustments: ControlAdjustment[], mode: PeriodMode, fields: ControlFields): 'direct' | 'adjusted' | 'none' {
  if (!expected) return 'none';
  if (actual && sameRow(actual, expected, fields)) return 'direct';
  const listed = relevant(adjustments, expected, mode);
  if (!listed.length) return 'none';
  const adjusted: Record<string, any> = { ...expected };
  for (const name of fields.counts) {
    adjusted[name] = Number(expected[name]) - listed.reduce((n, row) => n + row.lines, 0);
  }
  if (fields.amounts.includes('total')) {
    const contribution = fields.contribution ?? 'net';
    const values = listed.map((row) => (contribution === 'committed' ? row.committed : contribution === 'open' ? row.open : row.total));
    // A listed row whose exact contribution is unknown cannot explain the group: refuse, never subtract a different number.
    if (values.some((value) => value === undefined)) return 'none';
    let total = parseDecimal(decimalText(expected.total));
    for (const value of values) total = subtractDecimal(total, parseDecimal(value!));
    adjusted.total = toFixedDecimal(total, total.scale);
  }
  if (fields.progress) {
    if (listed.some((row) => row.received === undefined || row.invoiced === undefined)) return 'none';
    let received = parseDecimal(decimalText(expected.received));
    let invoiced = parseDecimal(decimalText(expected.invoiced));
    for (const row of listed) {
      received = subtractDecimal(received, parseDecimal(row.received!));
      invoiced = subtractDecimal(invoiced, parseDecimal(row.invoiced!));
    }
    adjusted.received = toFixedDecimal(received, received.scale);
    adjusted.invoiced = toFixedDecimal(invoiced, invoiced.scale);
  }
  // A counted group that would go negative cannot be what the source had: the source did not hold the row.
  // An amount may go negative for a signed contribution (a return item, an open credit): the exact match below still decides.
  if (fields.counts.some((name) => Number(adjusted[name]) < 0)) return 'none';
  if ((fields.contribution ?? 'net') === 'net' &&
    fields.amounts.some((name) => parseDecimal(decimalText(adjusted[name])).coefficient < 0n)) return 'none';
  if (!actual) {
    // Taking the listed rows out can empty a group: a group with every field zero is the same as no group.
    const zero = [...fields.counts, ...fields.amounts].every((name) => equalAmount(adjusted[name], 0)) &&
      (!fields.progress || (equalAmount(adjusted.received, 0) && equalAmount(adjusted.invoiced, 0)));
    return zero ? 'adjusted' : 'none';
  }
  return sameRow(actual, adjusted, fields) ? 'adjusted' : 'none';
}

/** The control set of a staged measure: company, month, basis, currency, lines and total. */
export const PERIOD_FIELDS: ControlFields = { counts: ['lines'], amounts: ['total'] };
/** The build control: company, basis, currency, count and total. */
export const BUILD_FIELDS: ControlFields = { counts: ['count'], amounts: ['total'] };
/** The net/progress control: company, basis, currency, received and invoiced. */
export const PROGRESS_FIELDS: ControlFields = { counts: [], amounts: [], progress: true };
/** The staged Committed control: its rows are signed (returns turned, deleted lines at consumed value). */
export const COMMITTED_FIELDS: ControlFields = { counts: ['lines'], amounts: ['total'], contribution: 'committed' };
/** The staged Open Commitment control: its rows are the signed open amounts. */
export const OPEN_FIELDS: ControlFields = { counts: ['lines'], amounts: ['total'], contribution: 'open' };
