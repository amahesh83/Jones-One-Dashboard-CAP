// F4 Received exceptions (docs/blank-source-values.md §11.1 #1, §11.2 F4, §12 D1-D4): the receipts a build
// leaves out (LIST) as records, and the reconciliation of the source's pre-exclusion control totals to the
// receipts the build counted. Pure -- no database access -- so the subtraction and the marker exchange are
// tested on their own, and the same functions serve the build (DataNotes), the run (RunProblems) and the
// stage (control check).
import { parseDecimal, subtractDecimal, toFixedDecimal } from './measures/decimal.ts';
import { dataNotes, type ProblemRecord } from './run-problems.ts';

export type ReceivedExceptionCode = 'blank_po_currency' | 'no_po_rate' | 'history_currency_mismatch';

/**
 * One receipt the build left out. Every key of the receipt is kept (it is what the exception report
 * identifies the row by); `amount_document` is the document leg when the PO currency is usable, and
 * `amount_local` is the local leg only when the receipt can be valued by the same PO rate/TCURF rule
 * as a counted receipt (never fabricated; see reconcileReceived).
 */
export interface ReceivedException {
  code: ReceivedExceptionCode;
  company_code: string;
  document_key: string;
  line_key: string;
  year_key: string;
  receipt_key: string;
  receipt_line: string;
  account_assignment: string;
  /** YYYY-MM-DD, the receipt posting date; its month is the control period. */
  posting_date: string;
  /** The offending source value: '' for a blank PO currency, else EKKO-WKURS or EKBE-HSWAE. */
  field_value: string;
  /** EKKO-WAERS; absent for blank_po_currency. */
  currency_document?: string;
  /** The signed document leg; absent for blank_po_currency. */
  amount_document?: string;
  /**
   * The signed local leg when the receipt can be valued by the same PO rate/TCURF rule used for a
   * counted receipt; absent when it cannot be valued (blank_po_currency, no_po_rate), never fabricated.
   */
  amount_local?: string;
  /** The company currency (T001-WAERS) the receipt's local leg would be in. */
  currency_local: string;
}

/**
 * The marker group for a receipt that has no currency at all: count-only, currency XXX, never an amount.
 * It is exchanged on both the expected and the actual side, so the group matches and the company/month
 * stays present for the publish guard that refuses a version dropping a published group (`dropped`).
 */
export const UNVALUED_BASIS = 'UNVALUED';
export const UNVALUED_CURRENCY = 'XXX';

const SOURCE: Record<ReceivedExceptionCode, { table_name: string; field_name: string }> = {
  blank_po_currency: { table_name: 'EKKO', field_name: 'WAERS' },
  no_po_rate: { table_name: 'EKKO', field_name: 'WKURS' },
  history_currency_mismatch: { table_name: 'EKBE', field_name: 'HSWAE' },
};

// Escapes one value field for the pipe-separated record value: backslash first, then the separator.
const escapeValueField = (field: string): string => field.replaceAll('\\', '\\\\').replaceAll('|', '\\|');

/**
 * The record value: `v1|<field value>|<GJAHR>|<receipt>|<line>|<account>|<posting date>|<local currency>`.
 * A RunProblem record has only document and item columns, so the full receipt key travels here; SAP
 * fixed-width fields cannot hold `|` or `\`, the escaping is belt-and-braces.
 */
export function receivedExceptionValue(exception: ReceivedException): string {
  return ['v1', escapeValueField(exception.field_value), escapeValueField(exception.year_key),
    escapeValueField(exception.receipt_key), escapeValueField(exception.receipt_line),
    escapeValueField(exception.account_assignment), escapeValueField(exception.posting_date),
    escapeValueField(exception.currency_local)].join('|');
}

/** One RunProblem record for a listed receipt (the exception report's record-level row). */
export function receivedExceptionRecord(exception: ReceivedException): ProblemRecord {
  return {
    company_code: exception.company_code,
    table_name: SOURCE[exception.code].table_name,
    field_name: SOURCE[exception.code].field_name,
    document: exception.document_key,
    item: exception.line_key,
    value: receivedExceptionValue(exception),
    ...(exception.amount_document === undefined ? {} : { amount_document: exception.amount_document }),
    ...(exception.currency_document === undefined ? {} : { currency_document: exception.currency_document }),
    count: 1,
  };
}

export interface ReceivedExceptionBatch { code: ReceivedExceptionCode; records: ProblemRecord[] }

/** The records grouped by problem code, in first-seen order, ready for one RunProblem per code. */
export function receivedExceptionBatches(exceptions: readonly ReceivedException[]): ReceivedExceptionBatch[] {
  const batches = new Map<ReceivedExceptionCode, ProblemRecord[]>();
  for (const exception of exceptions) {
    const records = batches.get(exception.code) ?? [];
    records.push(receivedExceptionRecord(exception));
    batches.set(exception.code, records);
  }
  return [...batches].map(([code, records]) => ({ code, records }));
}

/** DataNotes rows (counts and amounts per company and reason) for a build's exceptions, written in its transaction. */
export function receivedExceptionNotes(load_id: string, exceptions: readonly ReceivedException[]): Record<string, unknown>[] {
  return receivedExceptionBatches(exceptions)
    .flatMap(({ code, records }) => dataNotes(load_id, 'received', code, 'LIST', records));
}

export interface ReceivedControlLine {
  company_code: string; period: string; basis: string; currency: string; lines: number; total: string;
}

export interface ReceivedReconciliation { expected: ReceivedControlLine[]; actual: ReceivedControlLine[] }

const groupId = (c: ReceivedControlLine): string => [c.company_code, c.period, c.basis, c.currency].join('\0');
const groupLabel = (c: ReceivedControlLine): string => `${c.company_code} ${c.period} ${c.basis} ${c.currency}`;

const refuse = (message: string): Error => new Error(`Received exception reconciliation refused: ${message}`);

/**
 * Pre-exclusion contract (docs/blank-source-values.md §11.1 #1, §12): the source's Received control
 * relation holds EVERY in-scope receipt event, grouped by company, period, basis and currency -- including
 * the receipts the build lists. So before the check, each listed receipt is taken back out of the source
 * totals, counts and amounts separately:
 * - DOCUMENT: subtract one line and the document leg (known whenever the PO currency is).
 * - LOCAL: subtract one line, and the local leg when the receipt could be valued (carried as
 *   `amount_local`, using the same PO rate/TCURF rule as a counted receipt). A receipt that cannot be
 *   valued has no `amount_local` and stays count-only; its local leg is never fabricated from DMBTR, the
 *   company currency or a guessed rate, so a nonzero local money residual stays in the group and the
 *   version fails its check (the last-good result stays live).
 * - Blank PO currency: no currency group exists on either side, so a count-only UNVALUED/XXX marker is put
 *   on BOTH sides. It carries no amount and preserves the company/month for the publish guard.
 * A group is removed only when the subtraction of a listed receipt left it with no lines and no money: a
 * source group that arrived at zero (or was never touched) stays, so the stage's differences() reports it
 * as only in source instead of it vanishing. A repeated source or actual group is refused here, before any
 * map can collapse it, so differences()'s own duplicate guard is never bypassed by this adjustment. An absent
 * source group, or one with no line left to subtract, is refused with a message naming the group --
 * never a silently failed version. With no source totals nothing is adjusted: the stage still refuses
 * "No control totals from the source".
 */
export function reconcileReceived(
  expected: readonly ReceivedControlLine[], actual: readonly ReceivedControlLine[], exceptions: readonly ReceivedException[],
): ReceivedReconciliation {
  const copy = (rows: readonly ReceivedControlLine[]) => rows.map((row) => ({ ...row }));
  if (!expected.length) return { expected: copy(expected), actual: copy(actual) };
  const wanted = new Map<string, ReceivedControlLine>();
  for (const row of expected) {
    const key = groupId(row);
    if (wanted.has(key)) throw refuse(`the source repeats control group ${groupLabel(row)}`);
    wanted.set(key, { ...row });
  }
  // Actual repeats are refused too, never collapsed by the map below: a duplicate group on the counted
  // side must not silently disappear and make the reconciled sides look equal.
  const found = new Map<string, ReceivedControlLine>();
  for (const row of actual) {
    const key = groupId(row);
    if (found.has(key)) throw refuse(`the actual repeats control group ${groupLabel(row)}`);
    found.set(key, { ...row });
  }
  const markers = new Map<string, ReceivedControlLine>();
  // The groups a listed receipt was actually subtracted from: only these may be removed when emptied.
  const subtracted = new Set<string>();

  const take = (exception: ReceivedException, basis: string, currency: string, amount?: string): void => {
    const period = exception.posting_date.slice(0, 7);
    const group: ReceivedControlLine = { company_code: exception.company_code, period, basis, currency, lines: 0, total: '0' };
    const key = groupId(group);
    const source = wanted.get(key);
    const receipt = `${exception.code} receipt ${exception.receipt_key}/${exception.receipt_line} on PO ${exception.document_key}/${exception.line_key}`;
    if (!source) throw refuse(`${receipt} has no source group ${groupLabel(group)} to subtract from`);
    if (source.lines < 1) throw refuse(`${receipt} over-subtracts source group ${groupLabel(group)}: it holds ${source.lines} line(s)`);
    source.lines -= 1;
    if (amount !== undefined) {
      source.total = toFixedDecimal(subtractDecimal(parseDecimal(source.total), parseDecimal(amount)), 6);
    }
    subtracted.add(key);
  };

  for (const exception of exceptions) {
    if (exception.code === 'blank_po_currency') {
      const marker: ReceivedControlLine = {
        company_code: exception.company_code, period: exception.posting_date.slice(0, 7),
        basis: UNVALUED_BASIS, currency: UNVALUED_CURRENCY, lines: 0, total: '0',
      };
      const key = groupId(marker);
      const held = markers.get(key);
      if (held) held.lines += 1; else markers.set(key, { ...marker, lines: 1 });
      continue;
    }
    take(exception, 'DOCUMENT', exception.currency_document as string, exception.amount_document);
    take(exception, 'LOCAL', exception.currency_local, exception.amount_local);
  }

  for (const key of subtracted) {
    const group = wanted.get(key);
    if (group && group.lines === 0 && parseDecimal(group.total).coefficient === 0n) wanted.delete(key);
  }
  for (const [key, marker] of markers) {
    const onExpected = wanted.get(key);
    if (onExpected) onExpected.lines += marker.lines; else wanted.set(key, { ...marker });
    const onActual = found.get(key);
    if (onActual) onActual.lines += marker.lines; else found.set(key, { ...marker });
  }
  return { expected: [...wanted.values()], actual: [...found.values()] };
}
