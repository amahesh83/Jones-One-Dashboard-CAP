// The PO ledger's listed rows as reconciliation adjustments and as diagnostics (F5 rulings 4, 7 and 8).
// The pure matching lives in srv/measures/reconcile.ts; this file bridges it to the ledger's exclusions and
// to jod.load.RunProblems / jod.core.DataNotes (docs/blank-source-values.md §12).
import { addDecimal, parseDecimal, toFixedDecimal, type Decimal } from './measures/decimal.ts';
import type { ControlAdjustment } from './measures/reconcile.ts';
import type { Ledger, LedgerExclusion } from './po-ledger.ts';
import { dataNotes, persistRunProblems, RunProblem, type ProblemRecord } from './run-problems.ts';

/**
 * What a ledger-based build hands to its stage step: the exclusions, their exact control adjustments,
 * markers, and whether the listed rows explain an empty valued ledger (every PO line of the population
 * was listed: the stage may then have no source control totals).
 */
export interface LedgerReconciliation {
  excluded: LedgerExclusion[];
  adjustments: ControlAdjustment[];
  /** Count-only controls exchanged on both sides of the staged set (period, ALL, build or progress shape). */
  markers: Record<string, any>[];
  empty_explained?: boolean;
}

/** The reconciliation of one ledger: exact adjustments plus the count-only markers of the staged shape. */
export function ledgerReconciliation(ledger: Ledger, shape: 'period' | 'progress' = 'period'): LedgerReconciliation {
  return { excluded: ledger.excluded, adjustments: ledgerAdjustments(ledger.excluded), markers: ledgerMarkers(ledger.excluded, shape),
    empty_explained: ledger.lines.length === 0 && ledger.excluded.length > 0 };
}

/**
 * The listed rows' contributions, per company, month (when known), basis and currency.
 * Every amount is summed with the measure's own signed semantics: the unsigned net (the net
 * controls), the signed Committed contribution (returns turned, deleted lines at consumed value),
 * the open amount, and the received/invoiced progress totals.
 * Only exact amounts are included: a side the ledger could not value is left out, never guessed.
 * A contribution is kept for a group only when every listed row of it has one, whatever the row
 * order (a partial sum is never claimed).
 */
export function ledgerAdjustments(exclusions: LedgerExclusion[]): ControlAdjustment[] {
  interface Sums {
    company_code: string; period?: string; basis: string; currency: string; lines: number;
    net: Decimal; committed: Decimal | null; open: Decimal | null; received: Decimal | null; invoiced: Decimal | null;
  }
  const rows = new Map<string, Sums>();
  const add = (left: Decimal, right: Decimal): Decimal => addDecimal(left, right);
  for (const row of exclusions) {
    for (const [basis, amount] of [['DOCUMENT', row.document], ['LOCAL', row.local]] as const) {
      if (!amount) continue;
      const key = [row.company_code, row.period ?? '', basis, amount.currency].join('\0');
      const found = rows.get(key) ?? { company_code: row.company_code, ...(row.period ? { period: row.period } : {}),
        basis, currency: amount.currency, lines: 0, net: parseDecimal('0'),
        committed: parseDecimal('0'), open: parseDecimal('0'), received: parseDecimal('0'), invoiced: parseDecimal('0') };
      found.lines += 1;
      found.net = add(found.net, parseDecimal(amount.net));
      if (found.committed !== null) found.committed = amount.committed === undefined ? null : add(found.committed, parseDecimal(amount.committed));
      if (found.open !== null) found.open = amount.open === undefined ? null : add(found.open, parseDecimal(amount.open));
      if (found.received !== null && found.invoiced !== null && amount.received !== undefined && amount.invoiced !== undefined) {
        found.received = add(found.received, parseDecimal(amount.received));
        found.invoiced = add(found.invoiced, parseDecimal(amount.invoiced));
      } else {
        found.received = null; found.invoiced = null;
      }
      rows.set(key, found);
    }
  }
  const text = (value: Decimal): string => toFixedDecimal(value, value.scale);
  return [...rows.values()].map((row): ControlAdjustment => ({
    company_code: row.company_code, ...(row.period ? { period: row.period } : {}), basis: row.basis, currency: row.currency,
    lines: row.lines, total: text(row.net),
    ...(row.committed !== null ? { committed: text(row.committed) } : {}),
    ...(row.open !== null ? { open: text(row.open) } : {}),
    ...(row.received !== null && row.invoiced !== null ? { received: text(row.received), invoiced: text(row.invoiced) } : {}),
  })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

/**
 * Count-only marker rows for listed lines with no known currency group: they go on BOTH the expected
 * and the actual side (basis UNVALUED, currency XXX), so the control reports them without pretending
 * to value them.
 * - `period`: the staged month shape, one row per company and PO month (`UNKNOWN` when the date is blank).
 * - `all`: the staged all-months shape, one row per company with period `ALL`.
 * - `build` / `progress`: the calculate shapes, one row per company (no period in their key, so months
 *   never produce two rows with the same key).
 */
export function ledgerMarkers(exclusions: LedgerExclusion[], shape: 'period' | 'all' | 'build' | 'progress'): Record<string, any>[] {
  const rows = new Map<string, Record<string, any>>();
  for (const row of exclusions) {
    if (row.document || row.local) continue;
    const period = row.period ?? 'UNKNOWN';
    const key = shape === 'period' ? [row.company_code, period].join('\0') : row.company_code;
    const found = rows.get(key) ?? (shape === 'period'
      ? { company_code: row.company_code, period, basis: 'UNVALUED', currency: 'XXX', lines: 0, total: '0' }
      : shape === 'all'
        ? { company_code: row.company_code, period: 'ALL', basis: 'UNVALUED', currency: 'XXX', lines: 0, total: '0' }
        : shape === 'build'
          ? { company_code: row.company_code, basis: 'UNVALUED', currency: 'XXX', count: 0, total: '0' }
          : { company_code: row.company_code, basis: 'UNVALUED', currency: 'XXX', received: '0', invoiced: '0' });
    if (shape === 'period' || shape === 'all') found.lines += 1;
    else if (shape === 'build') found.count += 1;
    rows.set(key, found);
  }
  return [...rows.values()].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

const LEDGER_CODE: Record<string, string> = {
  'blank PO currency': 'blank_po_currency',
  'blank mandatory date': 'blank_mandatory_date',
  'no PO rate': 'no_po_rate',
  'history currency': 'history_currency_mismatch',
  'unknown category': 'unknown_category',
  'negative net': 'negative_net',
  'zero_value_split': 'zero_value_split',
  'zero_share_assignment': 'zero_share_assignment',
  'unassigned_account_line': 'unassigned_account_line',
};
const LEDGER_TABLE: Record<string, [string, string]> = {
  'blank PO currency': ['EKKO', 'WAERS'],
  'blank mandatory date': ['EKKO', 'BEDAT'],
  'no PO rate': ['EKKO', 'WKURS'],
  'history currency': ['EKBE', 'HSWAE'],
  'unknown category': ['EKKO', 'BSTYP'],
  'negative net': ['EKPO', 'NETWR'],
  'zero_value_split': ['EKKN', 'MENGE'],
  'zero_share_assignment': ['EKKN', 'MENGE'],
  'unassigned_account_line': ['EKKN', 'SAKTO'],
};
export const ledgerProblemCode = (reason: string): string => LEDGER_CODE[reason] ?? 'unclassified_fallback';

/**
 * One record per listed line, for the exception report (jod.load.RunProblems, §12), plus the
 * window-orphan records the ledger found (F7: a child whose parent sits outside the load window,
 * listed as `orphan_item`; they carry no control contribution, so they never enter the
 * adjustments or markers above).
 */
export function ledgerRecords(exclusions: LedgerExclusion[], orphanRecords: ProblemRecord[] = []): Array<ProblemRecord & { code: string }> {
  const listed = exclusions.map((row) => {
    const [table_name, catalogue_field] = LEDGER_TABLE[row.reason] ?? ['EKKO', ''];
    const field_name = row.account_field ?? catalogue_field;
    const amount = row.document ?? row.local;
    return {
      code: ledgerProblemCode(row.reason),
      company_code: row.company_code, table_name, field_name,
      document: row.document_key, item: row.account_line ? `${row.line_key}-${row.account_line}` : row.line_key,
      value: row.reason,
      ...(amount ? { amount_document: amount.net, currency_document: amount.currency } : {}),
    };
  });
  return [...listed, ...orphanRecords.map((record) => ({ ...record, code: 'orphan_item' }))];
}

/** The listed lines as DataNotes rows (counts per company, table, field, reason; §12). Written in the build transaction. */
export function ledgerDataNotes(load_id: string, measure: string, exclusions: LedgerExclusion[], orphanRecords: ProblemRecord[] = []): Record<string, unknown>[] {
  const byCode = new Map<string, ProblemRecord[]>();
  for (const record of ledgerRecords(exclusions, orphanRecords)) {
    const { code, ...fields } = record;
    const found = byCode.get(code) ?? [];
    found.push({ ...fields, outcome: 'LIST' });
    byCode.set(code, found);
  }
  return [...byCode].flatMap(([code, records]) => dataNotes(load_id, measure, code, 'LIST', records));
}

/**
 * Writes the listed lines to jod.load.RunProblems, after the build transaction (its own transaction, keyed by run_id;
 * §11.1 #4, §12). One problem per catalogue code; repeating the same build in one run replaces rather than doubles.
 * Without a run id (a direct test or script call) nothing is written.
 */
export async function persistLedgerProblems(db: any, run_id: string | undefined, measure: string, exclusions: LedgerExclusion[], orphanRecords: ProblemRecord[] = []): Promise<void> {
  if (!run_id || (!exclusions.length && !orphanRecords.length)) return;
  const byCode = new Map<string, ProblemRecord[]>();
  for (const record of ledgerRecords(exclusions, orphanRecords)) {
    const { code, ...fields } = record;
    const found = byCode.get(code) ?? [];
    found.push(fields);
    byCode.set(code, found);
  }
  for (const [code, records] of byCode) await persistRunProblems(db, run_id, measure, new RunProblem(code, records, 'LIST', 'build'));
}
