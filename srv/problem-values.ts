// Shared raw-value problem helpers (docs/blank-source-values.md §3 STOP row, §9 DQ-9/16/18/21, §10,
// §11.1 #3/#4, §11.2 F7, §12). One place that turns a bad raw SAP value into a named `RunProblem` with
// records, so every build refuses the same way instead of throwing a technical sentence with no detail.
//
// §12: STOP offender lists are capped (20 named records plus one remainder record by default); LIST and
// BUCKET records are written complete by srv/run-problems.ts and are never capped here.
//
// Every problem keeps the raw value in its record (`value`) and never in the message: `RunProblem`'s
// message is the catalogue's plain sentence, so a log line stays value-free (§10 item 5).
import cds from '@sap/cds';
import { RunProblem, type ProblemRecord } from './run-problems.ts';
import { ReferenceTableIncompleteError, currencyPlaces, sapBlank, sapDate, type TcurxPlaces } from './source-values.ts';
import { parseDecimal, type Decimal } from './measures/decimal.ts';

/**
 * Where a raw value came from, as the record columns store it (srv/run-problems.ts ProblemRecord).
 * table_name / field_name are the SAP table and field being read; company_code and the document keys
 * are optional because not every caller knows them.
 */
export interface RawContext {
  company_code?: string;
  table_name: string;
  field_name: string;
  document?: string;
  item?: string;
  currency_document?: string;
  amount_document?: string;
}

/** The context fields a record carries, in a fixed order, with undefined entries left out. */
function recordOf(ctx: RawContext, extra: Partial<ProblemRecord> = {}): ProblemRecord {
  const record: ProblemRecord = {
    company_code: ctx.company_code,
    table_name: ctx.table_name,
    field_name: ctx.field_name,
    document: ctx.document,
    item: ctx.item,
    currency_document: ctx.currency_document,
    amount_document: ctx.amount_document,
    ...extra,
  };
  for (const key of Object.keys(record) as (keyof ProblemRecord)[]) {
    if (record[key] === undefined) delete record[key];
  }
  return record;
}

/**
 * A raw amount as a Decimal, or a STOP:
 * - BLANK (`null`/`undefined`, `''`, all spaces: F1 `sapBlank`) -> `blank_amount_text` (§3 STOP row).
 *   A blank is never read as 0 (DQ-9): the row cannot be trusted or valued.
 * - MALFORMED (present but `parseDecimal` refuses it, including its 64-digit precision limit) ->
 *   `malformed_value` (DQ-16). The raw text is kept verbatim in the record's `value`, never in the
 *   message, and never in the decimal `amount_document` column.
 * - otherwise the parsed decimal.
 */
export function parseRawAmount(value: unknown, ctx: RawContext): Decimal {
  if (sapBlank(value)) {
    throw new RunProblem('blank_amount_text', [recordOf(ctx, { value: 'blank', amount_document: undefined })], 'STOP', 'build');
  }
  const text = String(value).trim();
  try {
    return parseDecimal(text);
  } catch {
    throw new RunProblem('malformed_value', [recordOf(ctx, { value: String(value), amount_document: undefined })], 'STOP', 'build');
  }
}

/**
 * Decimal places for a currency, or a STOP:
 * - a missing TCURX row when the extract is not known complete -> `reference_table_incomplete`
 *   (§11.1 #3). The record names the reference table (TCURX / CURRDEC) that must be reloaded, with the
 *   caller's company and document context and the currency in `value`.
 * - any other helper error (an invalid currency code, an unusable CURRDEC) -> `malformed_value`, with
 *   the caller's table/field and the raw currency in `value`.
 * - otherwise `currencyPlaces(...)` (a hit wins; a missing row defaults to 2 only for a valid code from
 *   a known-complete extract).
 */
export function rawCurrencyPlaces(currency: unknown, tcurx: TcurxPlaces, tcurxComplete: boolean, ctx: RawContext): number {
  try {
    return currencyPlaces(currency, tcurx, tcurxComplete);
  } catch (error) {
    const text = currency == null ? '' : String(currency);
    if (error instanceof ReferenceTableIncompleteError) {
      throw new RunProblem('reference_table_incomplete', [recordOf(ctx, {
        table_name: 'TCURX', field_name: 'CURRDEC', value: text,
      })], 'STOP', 'build');
    }
    throw new RunProblem('malformed_value', [recordOf(ctx, { value: text })], 'STOP', 'build');
  }
}

const RECORD_ORDER: (keyof ProblemRecord)[] = [
  'company_code', 'table_name', 'field_name', 'document', 'item', 'currency_document', 'value', 'count',
];

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A total order over records, so the same offenders always come out in the same order. */
function compareRecords(a: ProblemRecord, b: ProblemRecord): number {
  for (const field of RECORD_ORDER) {
    const order = compareText(field === 'count' ? String(a.count ?? 1).padStart(20, '0') : String(a[field] ?? ''),
      field === 'count' ? String(b.count ?? 1).padStart(20, '0') : String(b[field] ?? ''));
    if (order) return order;
  }
  return 0;
}

/**
 * A STOP offender list, capped (§12): sorted deterministically, the first `limit` records are kept by
 * name and the rest become one aggregate record whose `count` is the rows left out (so no row
 * disappears silently). A list of `limit` records or fewer comes back unchanged (sorted), with no
 * aggregate. The aggregate keeps company/table/field/currency only when every offender shares it;
 * the input is never mutated.
 */
export function stopRecords(records: readonly ProblemRecord[], limit = 20): ProblemRecord[] {
  if (!Number.isInteger(limit) || limit < 1) throw new Error(`Stop record limit must be a positive integer: ${limit}`);
  const sorted = [...records].sort(compareRecords);
  const total = sorted.reduce((sum, record) => sum + (record.count ?? 1), 0);
  if (sorted.length <= limit) return sorted;
  const named = sorted.slice(0, limit);
  const namedRows = named.reduce((sum, record) => sum + (record.count ?? 1), 0);
  const remainder = total - namedRows;
  if (remainder <= 0) return named;
  const aggregate: ProblemRecord = { count: remainder, value: `+${remainder} more` };
  for (const field of ['company_code', 'table_name', 'field_name', 'currency_document'] as const) {
    const first = sorted[0][field];
    if (first !== undefined && sorted.every((record) => record[field] === first)) aggregate[field] = first;
  }
  return [...named, aggregate];
}

/**
 * The capped STOP `RunProblem` for a code: `ctx`, when given, fills the fields a record does not carry
 * (a record's own field always wins). Records are capped by `stopRecords` (§12).
 */
export function stopped(code: string, records: readonly ProblemRecord[], ctx?: RawContext, limit = 20): RunProblem {
  const filled = ctx ? records.map((record) => recordOf(ctx, record)) : [...records];
  return new RunProblem(code, stopRecords(filled, limit), 'STOP', 'build');
}

/** Escapes one field for the pipe-separated composite value: backslash first, then the separator. */
const escapeCompositeField = (field: string): string => field.replaceAll('\\', '\\\\').replaceAll('|', '\\|');

/**
 * An F3-style composite record value: a `v1|` prefix, then each field escaped (`\` -> `\\`, `|` -> `\|`)
 * and joined by `|`, in the record's insertion order (stable: the caller's field list gives each
 * position its meaning; keys are labels and are not encoded). `null` becomes the literal `blank`
 * (a documented marker, distinct from an empty text field). The escaping makes the encoding
 * unambiguous: a value holding both `\` and `|` cannot be confused with a field boundary.
 */
export function compositeValue(fields: Record<string, string | number | null>): string {
  const values = Object.values(fields).map((field) => (field === null ? 'blank' : escapeCompositeField(String(field))));
  return ['v1', ...values].join('|');
}

/**
 * A raw date, routed by the caller: `blank` goes to the caller's LIST path (`blank_mandatory_date`,
 * period unknown), `invalid` carries the STOP `malformed_value` problem (DQ-16, raw value in the
 * record), and `ok` carries the `YYYY-MM-DD` ISO date. `'00000000'` is SAP's blank DATS value (SAP
 * DEFAULT), so it is `blank`, never an invalid date.
 */
export type DateProblem =
  | { kind: 'blank' }
  | { kind: 'invalid'; problem: RunProblem }
  | { kind: 'ok'; iso: string };

/**
 * The load's window year from its `jod.load.LoadHeader` row (§11.2 F7 orphan rule): the year the
 * load was taken for. `null` when there is no header row or its year is not four digits -- the
 * caller then cannot prove any orphan is outside the window and must STOP. The row is written by
 * the real loader and by the synthetic loader (load/synthetic.ts, default `2026`).
 */
export async function loadYearFor(db: any, load_id: string): Promise<string | null> {
  if (!db?.model?.definitions?.['jod.load.LoadHeader']) return null;
  const { SELECT } = (cds as any).ql;
  const [row] = await db.run(SELECT.from('jod.load.LoadHeader').where({ load_id }));
  const year = row?.year == null ? '' : String(row.year);
  return /^\d{4}$/.test(year) ? year : null;
}

/**
 * How a child row whose parent is not in the load is treated, by the child's own fiscal year
 * (`GJAHR`): in the load year the parent should have been loaded, so the load is broken (STOP);
 * a valid year outside the load year means the parent sits in another year's slice (LIST);
 * a blank or malformed year is itself a broken value (STOP `malformed_value`, reported by the
 * caller). With no load year to judge by, every well-formed orphan STOPs.
 */
export type OrphanClass = 'list' | 'stop' | 'malformed';

export function orphanClassByGjahr(gjahr: unknown, loadYear: string | null): OrphanClass {
  const text = gjahr == null ? '' : String(gjahr);
  if (!/^\d{4}$/.test(text)) return 'malformed';
  if (loadYear === null) return 'stop';
  return text === loadYear ? 'stop' : 'list';
}

/** The same classification with the load year read from `LoadHeader` (see `loadYearFor`). */
export async function orphanClassForGjahr(db: any, load_id: string, gjahr: unknown): Promise<OrphanClass> {
  return orphanClassByGjahr(gjahr, await loadYearFor(db, load_id));
}

/**
 * How a child with no fiscal year of its own (EKPO item, EKKN account line, EKET schedule line)
 * whose parent is not in the load is treated, by the EKBE evidence for the same PO (`EBELN`) in
 * the load: any history row in the load year means the PO belongs to this window (STOP); only
 * other-year history means the PO sits in another year's slice (LIST); no history at all proves
 * nothing, so it STOPs.
 */
export function orphanClassByEkbe(inLoadYear: boolean, anyEkbe: boolean): 'list' | 'stop' {
  return inLoadYear || !anyEkbe ? 'stop' : 'list';
}

export interface TcurfColliding {
  FFACT: unknown;
  TFACT: unknown;
  GDATU: unknown;
}

/**
 * One offender record for an ambiguous TCURF rate (DQ-21): the currency pair and the valid date
 * both colliding rates claim, and each colliding row's FFACT/TFACT/GDATU, as a composite value.
 * Callers collect one record per affected line and throw them through `stopped` (cap 20 + total).
 */
export function ambiguousTcurfRecord(ctx: RawContext, pair: string, validDate: string, colliding: readonly TcurfColliding[]): ProblemRecord {
  const [first, second] = colliding;
  const fields: Record<string, string | number | null> = {
    pair, valid_date: validDate,
    ffact: first ? String(first.FFACT) : null, tfact: first ? String(first.TFACT) : null, gdatu: first ? String(first.GDATU) : null,
  };
  if (second) {
    fields.ffact2 = String(second.FFACT);
    fields.tfact2 = String(second.TFACT);
    fields.gdatu2 = String(second.GDATU);
  }
  return recordOf({ ...ctx, table_name: 'TCURF', field_name: 'GDATU' }, { value: compositeValue(fields) });
}

/**
 * An indicator code (LOEKZ, SHKZG) checked against its allowed set (DQ-13, DQ-16/17 in §9): a string
 * outside the set -- a blank SHKZG included -- is `unknown_code`; the blank LOEKZ is in the allowed set
 * (SAP default: active), so it passes. A value of the wrong shape (not a string at all) stays
 * `malformed_value`. The raw value is kept in the record, never in the message.
 */
export function assertIndicator(value: unknown, allowed: readonly string[], ctx: RawContext): void {
  if (typeof value === 'string' || value == null) {
    const text = value == null ? '' : value;
    if (!allowed.includes(text)) {
      throw new RunProblem('unknown_code', [recordOf(ctx, { value: text || '(blank)' })], 'STOP', 'build');
    }
    return;
  }
  throw new RunProblem('malformed_value', [recordOf(ctx, { value: String(value) })], 'STOP', 'build');
}

/**
 * A currency code, or `null` when blank (the caller decides what a blank means: a listed
 * blank document currency, or `company_currency_missing` for a company currency). A present
 * but malformed code is the named `malformed_value` STOP (DQ-16) — this wraps the bare
 * `currencyCode` helper in source-values.ts, whose throw must never escape a build directly
 * (the F7 bare-error guard rejects direct calls to it in the F7-owned files).
 */
export function rawCurrencyCode(value: unknown, ctx: RawContext): string | null {
  if (sapBlank(value)) return null;
  const text = String(value);
  if (!/^[A-Z]{3}$/.test(text)) {
    throw new RunProblem('malformed_value', [recordOf(ctx, { value: text })], 'STOP', 'build');
  }
  return text;
}

/**
 * A structural identity key (PO number, document key, fiscal year, …): a non-string, a blank
 * (SAP blank, all spaces included) or an untrimmed value is the named `malformed_value` STOP
 * (§3: a structural key is a STOP, never trimmed into shape or listed). The raw value is kept
 * verbatim in the record; a blank keeps the `(blank)` marker the other blank records use.
 */
export function requiredIdentity(value: unknown, ctx: RawContext): string {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim()) {
    throw new RunProblem('malformed_value', [recordOf(ctx, { value: sapBlank(value) ? '(blank)' : String(value) })], 'STOP', 'build');
  }
  return value;
}

/** See `DateProblem`: blank -> `{kind:'blank'}`, non-blank invalid -> `{kind:'invalid'}`, else `{kind:'ok'}`. */
export function dateProblem(value: unknown, ctx: RawContext): DateProblem {
  try {
    const iso = sapDate(value);
    return iso === null ? { kind: 'blank' } : { kind: 'ok', iso };
  } catch {
    return {
      kind: 'invalid',
      problem: new RunProblem('malformed_value', [recordOf(ctx, { value: String(value) })], 'STOP', 'build'),
    };
  }
}
