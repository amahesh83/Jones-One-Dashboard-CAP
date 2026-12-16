// The PO ledger's listed rows as reconciliation adjustments and as diagnostics (F5 rulings 4, 7 and 8).
// The pure matching lives in srv/measures/reconcile.ts; this file bridges it to the ledger's exclusions and
// to jod.load.RunProblems / jod.core.DataNotes (docs/blank-source-values.md §12).
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import type { ControlAdjustment } from './measures/reconcile.ts';
import type { Ledger, LedgerExclusion } from './po-ledger.ts';
import { dataNotes, persistRunProblems, RunProblem, type ProblemRecord } from './run-problems.ts';

/** What a ledger-based build hands to its stage step: the exclusions, their exact control adjustments, and markers. */
export interface LedgerReconciliation {
  excluded: LedgerExclusion[];
  adjustments: ControlAdjustment[];
  /** Count-only controls exchanged on both sides of the staged set (period or progress shape). */
  markers: Record<string, any>[];
}

/** The reconciliation of one ledger: exact adjustments plus the count-only markers of the staged shape. */
export function ledgerReconciliation(ledger: Ledger, shape: 'period' | 'progress' = 'period'): LedgerReconciliation {
  return { excluded: ledger.excluded, adjustments: ledgerAdjustments(ledger.excluded), markers: ledgerMarkers(ledger.excluded, shape) };
}

/**
 * The listed rows' contributions, per company, month (when known), basis and currency.
 * Only exact amounts are included: a side the ledger could not value is left out, never guessed.
 */
export function ledgerAdjustments(exclusions: LedgerExclusion[]): ControlAdjustment[] {
  const rows = new Map<string, ControlAdjustment>();
  const sum = (left: string, right: string): string => {
    const total = addDecimal(parseDecimal(left), parseDecimal(right));
    return toFixedDecimal(total, total.scale);
  };
  const add = (company: string, period: string | undefined, basis: string, currency: string, net: string,
    received?: string, invoiced?: string): void => {
    const key = [company, period ?? '', basis, currency].join('\0');
    const found = rows.get(key) ?? { company_code: company, ...(period ? { period } : {}), basis, currency, lines: 0, total: '0' };
    found.lines += 1;
    found.total = sum(found.total, net);
    if (received !== undefined && invoiced !== undefined) {
      found.received = sum(found.received ?? '0', received);
      found.invoiced = sum(found.invoiced ?? '0', invoiced);
    } else {
      found.received = undefined; found.invoiced = undefined;
    }
    rows.set(key, found);
  };
  for (const row of exclusions) {
    if (row.document) add(row.company_code, row.period, 'DOCUMENT', row.document.currency, row.document.net, row.document.received, row.document.invoiced);
    if (row.local) add(row.company_code, row.period, 'LOCAL', row.local.currency, row.local.net, row.local.received, row.local.invoiced);
  }
  return [...rows.values()].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

/**
 * Count-only marker rows for listed lines with no known currency group: they go on BOTH the expected
 * and the actual side (basis UNVALUED, currency XXX), so the control reports them without pretending
 * to value them. The period is the real PO month when known, `UNKNOWN` when the date is blank.
 */
export function ledgerMarkers(exclusions: LedgerExclusion[], shape: 'period' | 'build' | 'progress'): Record<string, any>[] {
  const rows = new Map<string, Record<string, any>>();
  for (const row of exclusions) {
    if (row.document || row.local) continue;
    const period = row.period ?? 'UNKNOWN';
    const key = [row.company_code, period].join('\0');
    const found = rows.get(key) ?? (shape === 'period'
      ? { company_code: row.company_code, period, basis: 'UNVALUED', currency: 'XXX', lines: 0, total: '0' }
      : shape === 'build'
        ? { company_code: row.company_code, basis: 'UNVALUED', currency: 'XXX', count: 0, total: '0' }
        : { company_code: row.company_code, basis: 'UNVALUED', currency: 'XXX', received: '0', invoiced: '0' });
    if (shape === 'period') found.lines += 1;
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
};
const LEDGER_TABLE: Record<string, [string, string]> = {
  'blank PO currency': ['EKKO', 'WAERS'],
  'blank mandatory date': ['EKKO', 'BEDAT'],
  'no PO rate': ['EKKO', 'WKURS'],
  'history currency': ['EKBE', 'HSWAE'],
  'unknown category': ['EKKO', 'BSTYP'],
  'negative net': ['EKPO', 'NETWR'],
};
export const ledgerProblemCode = (reason: string): string => LEDGER_CODE[reason] ?? 'unclassified_fallback';

/** One record per listed line, for the exception report (jod.load.RunProblems, §12). */
export function ledgerRecords(exclusions: LedgerExclusion[]): Array<ProblemRecord & { code: string }> {
  return exclusions.map((row) => {
    const [table_name, field_name] = LEDGER_TABLE[row.reason] ?? ['EKKO', ''];
    const amount = row.document ?? row.local;
    return {
      code: ledgerProblemCode(row.reason),
      company_code: row.company_code, table_name, field_name,
      document: row.document_key, item: row.line_key, value: row.reason,
      ...(amount ? { amount_document: amount.net, currency_document: amount.currency } : {}),
    };
  });
}

/** The listed lines as DataNotes rows (counts per company, table, field, reason; §12). Written in the build transaction. */
export function ledgerDataNotes(load_id: string, measure: string, exclusions: LedgerExclusion[]): Record<string, unknown>[] {
  const byCode = new Map<string, ProblemRecord[]>();
  for (const record of ledgerRecords(exclusions)) {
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
export async function persistLedgerProblems(db: any, run_id: string | undefined, measure: string, exclusions: LedgerExclusion[]): Promise<void> {
  if (!run_id || !exclusions.length) return;
  const byCode = new Map<string, ProblemRecord[]>();
  for (const record of ledgerRecords(exclusions)) {
    const { code, ...fields } = record;
    const found = byCode.get(code) ?? [];
    found.push(fields);
    byCode.set(code, found);
  }
  for (const [code, records] of byCode) await persistRunProblems(db, run_id, measure, new RunProblem(code, records, 'LIST', 'build'));
}
