// Shared SAP source-value helpers (docs/blank-source-values.md §3 and §11.1 #3; DQ-4, DQ-7, DQ-10).
// One rule for SAP blanks, used by every build, so a blank is never copied into a per-file guess.
// Amounts are never blank-normalised here: there is deliberately no amount helper in this module.
import cds from '@sap/cds';

/**
 * Field-by-field defaults (§11.1 #3): an all-zero value is blank ONLY for named fields.
 * - Text/key fields: `PS_PSP_PNR` (the WBS key) — see `isBlankWbsKey`.
 * - DATS (date) fields: `'00000000'` — see `sapDate` (`SAP_DATS_BLANK`).
 * Every other field keeps a real `0`/`000...` as a value. The one exception kept for
 * behaviour preservation is the allocation account-key rule (`blankAccountKey`, DQ-10),
 * where the caller opts in per field.
 */
export const ALL_ZERO_BLANK_TEXT_FIELDS = ['PS_PSP_PNR'] as const;
/** SAP's blank DATS value, for DATS fields only (§11.1 #3). */
export const SAP_DATS_BLANK = '00000000';

export interface SapBlankOptions {
  /** Treat an all-zero text as blank. Only for the named fields above; never the default. */
  allZeroIsBlank?: boolean;
}

/** True for `null`/`undefined`, `''` and all-spaces. All-zero text only when the caller opts in for a named field. */
export function sapBlank(value: unknown, options: SapBlankOptions = {}): boolean {
  if (value == null) return true;
  const text = String(value).trim();
  if (text === '') return true;
  return options.allZeroIsBlank === true && /^0+$/.test(text);
}

/** The WBS key `PS_PSP_PNR` (a named all-zero field, §11.1 #3): blank or all zeros means no WBS. */
export function isBlankWbsKey(value: unknown): boolean {
  return sapBlank(value, { allZeroIsBlank: true });
}

/**
 * Allocation account keys (DQ-10): `KOSTL`, `PS_PSP_PNR` and `SAKTO` as already treated in
 * `core-allocation.ts` — blank or all zeros means "not set", anything else is the trimmed key.
 * Kept behaviour-identical in F1; the opt-in is explicit at this one named-field boundary.
 */
export function blankAccountKey(value: unknown): string {
  const text = String(value ?? '').trim();
  return sapBlank(text, { allZeroIsBlank: true }) ? '' : text;
}

/**
 * A SAP DATS date as `YYYY-MM-DD`, or `null` when blank (including `'00000000'`).
 * Throws only on a non-blank invalid date. Blank is never turned into a guessed date.
 */
export function sapDate(value: unknown): string | null {
  if (sapBlank(value)) return null;
  const text = String(value).trim();
  if (text === SAP_DATS_BLANK) return null;
  if (!/^\d{8}$/.test(text)) throw new Error(`Invalid SAP date: ${JSON.stringify(text)}`);
  const result = `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
  const parsed = new Date(`${result}T00:00:00Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== result) {
    throw new Error(`Invalid SAP date: ${JSON.stringify(text)}`);
  }
  return result;
}

/** A currency code, or `null` when blank. Throws when present but not exactly three upper-case letters. */
export function currencyCode(value: unknown): string | null {
  if (sapBlank(value)) return null;
  const text = String(value);
  if (!/^[A-Z]{3}$/.test(text)) throw new Error(`Invalid currency code: ${JSON.stringify(text)}`);
  return text;
}

/**
 * STOP for a missing TCURX row when the load's TCURX extract is not known complete (§11.1 #3).
 * The message prefix `reference table incomplete` is stable; F2 catalogues it (no code yet).
 */
export class ReferenceTableIncompleteError extends Error {
  constructor(currency?: string) {
    super(`reference table incomplete: TCURX for this load is not known complete` +
      (currency ? ` (no TCURX row for ${currency})` : ''));
    this.name = 'ReferenceTableIncompleteError';
  }
}

export type TcurxPlaces = ReadonlyMap<string, unknown> | Readonly<Record<string, unknown>>;

/**
 * Decimal places for a currency from the load's TCURX rows (raw `CURRDEC` values, checked only
 * on lookup — QAS holds junk keys such as '11'..'14' that nobody uses). A currency with no
 * TCURX row has 2 places (the SAP standard), but only when the code is valid (via
 * `currencyCode`) AND `tcurxComplete` says this load's TCURX extract is known complete;
 * otherwise a missing row stops with `ReferenceTableIncompleteError`. A row that is present
 * but unusable (not an integer 0-6) is always refused.
 */
export function currencyPlaces(currency: unknown, places: TcurxPlaces, tcurxComplete: boolean): number {
  const key = String(currency ?? '');
  const has = places instanceof Map
    ? places.has(key)
    : Object.prototype.hasOwnProperty.call(places, key);
  if (has) {
    const raw = places instanceof Map ? places.get(key) : (places as Readonly<Record<string, unknown>>)[key];
    const usable = typeof raw === 'number' || (typeof raw === 'string' && /^\d+$/.test(raw));
    const value = usable ? Number(raw) : Number.NaN;
    if (!Number.isInteger(value) || value < 0 || value > 6) {
      throw new Error(`Unsupported TCURX decimals for ${key}: currency precision is unsupported`);
    }
    return value;
  }
  if (!tcurxComplete) throw new ReferenceTableIncompleteError(key);
  if (currencyCode(currency) === null) throw new Error(`Invalid currency code: ${JSON.stringify(currency ?? null)}`);
  return 2;
}

/**
 * Whether this load's TCURX extract is known complete, from its `LoadLog` row (§11.1 #3):
 * `status = ok` and `source_rows = loaded_rows > 0`. No such row means not known complete.
 * The real loader writes the row for every finished load before its `Loads` row exists
 * (`load/loader.ts`), and the synthetic loader now writes the same row (`load/synthetic.ts`),
 * so a buildable load always has one to judge by.
 */
export async function tcurxCompleteForLoad(db: any, load_id: string): Promise<boolean> {
  const { SELECT } = (cds as any).ql;
  const [row] = await db.run(SELECT.from('jod.load.LoadLog').where({ load_id, table_name: 'TCURX' }));
  if (!row) return false;
  const sourceRows = Number(row.source_rows);
  const loadedRows = Number(row.loaded_rows);
  return row.status === 'ok' && loadedRows > 0 && sourceRows === loadedRows;
}
