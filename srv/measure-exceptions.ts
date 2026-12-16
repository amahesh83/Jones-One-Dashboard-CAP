// Exceptions a measure leaves out (LIST) and the reconciliation they carry (docs/blank-source-values.md §11.1 #1,
// §12 D1/D2). A build returns these; the run threads them to the stage, which subtracts their known contributions
// from the source's control totals and persists them through the F2 writers (jod.load.RunProblems, jod.core.DataNotes).
// Nothing here invents a negative control group: when a listed row cannot be placed in the source totals the stage
// refuses with the group named, so a money mismatch is never a mystery.
import cds from '@sap/cds';
import { addDecimal, compareDecimal, parseDecimal, subtractDecimal, toFixedDecimal } from './measures/decimal.ts';
import { dataNotes, persistRunProblems, RunProblem, type ProblemRecord } from './run-problems.ts';

/** A listed row with no usable period belongs to no month: the marker period (the column holds 7 characters). */
export const UNKNOWN_PERIOD = 'UNKNOWN';
/** The marker currency for a row whose document currency is blank: never the company currency. */
export const UNVALUED_CURRENCY = 'XXX';

export type ExceptionBasis = 'DOCUMENT' | 'LOCAL' | 'UNVALUED';

/**
 * What a listed row would have added to one control set. `set` names the control set it belongs to
 * ('total', 'class', 'coverage', ...). An UNVALUED contribution is a count-only marker: both sides get it.
 */
export interface ExceptionContribution {
  set: string;
  company_code: string;
  basis: ExceptionBasis;
  /** YYYY-MM. A valued contribution needs one; a marker may be empty (period unknown). */
  period?: string;
  currency: string;
  entry_class?: string;
  lines: number;
  amount: string;
}

/** One listed source row or segment: the record for the report, and what it would have contributed. */
export interface MeasureException {
  code: string;
  record: ProblemRecord;
  contributions: ExceptionContribution[];
}

export interface ControlLike {
  company_code: string;
  period: string;
  basis: string;
  currency: string;
  lines: number;
  total: string;
  entry_class?: string;
}

/** The marker period: the known month, or the period-unknown bucket (outside every month total). */
export function markerPeriod(period?: string | null): string {
  return period && /^\d{4}-\d{2}$/.test(period) ? period : UNKNOWN_PERIOD;
}

export function contribution(fields: Omit<ExceptionContribution, 'amount' | 'lines'> & { amount?: string; lines?: number }): ExceptionContribution {
  return { lines: 1, amount: '0', ...fields };
}

const keyOf = (row: { company_code: string; period: string; basis: string; currency: string; entry_class?: string }): string =>
  [row.company_code, row.period, row.basis, row.currency, row.entry_class ?? ''].join('\0');

interface Marker { company_code: string; period: string; basis: string; currency: string; entry_class?: string; lines: number; total: string }

function markerFor(exception: MeasureException, item: ExceptionContribution): Marker {
  return {
    company_code: item.company_code, period: markerPeriod(item.period), basis: 'UNVALUED', currency: UNVALUED_CURRENCY,
    entry_class: item.entry_class, lines: item.lines, total: '0',
  };
}

/**
 * The source's control totals with every listed contribution taken out exactly. A contribution whose group is
 * absent refuses the stage with the group named (never a silent pass and never a made-up negative group).
 * Markers (UNVALUED) are not subtracted: both sides get them (see withMarkers).
 */
export function adjustExpected<T extends ControlLike>(expected: T[], exceptions: MeasureException[], set: string): T[] {
  const rows = expected.map((row) => ({ ...row }));
  // The first row of a group is the one adjusted; every row stays in the result, so a repeated control is
  // still visible to the stage's own duplicate check instead of being silently collapsed here.
  const index = new Map<string, T>();
  for (const row of rows) if (!index.has(keyOf(row))) index.set(keyOf(row), row);
  const emptied = new Set<T>();
  for (const exception of exceptions) {
    for (const item of exception.contributions) {
      if (item.set !== set) continue;
      const valued = item.basis !== 'UNVALUED' && /^\d{4}-\d{2}$/.test(item.period ?? '');
      if (!valued) continue; // a marker is exchanged on both sides, not subtracted
      const key = keyOf({ ...item, period: item.period as string });
      const row = index.get(key);
      if (!row) {
        throw new Error(`Listed ${exception.code} row has no source control group: ${item.company_code} ${item.period} ${item.basis} ${item.currency}${item.entry_class ? ` ${item.entry_class}` : ''}`);
      }
      const lines = row.lines - item.lines;
      if (lines < 0) {
        throw new Error(`Listed ${exception.code} rows exceed the source control group: ${item.company_code} ${item.period} ${item.basis} ${item.currency}${item.entry_class ? ` ${item.entry_class}` : ''}`);
      }
      row.total = toFixedDecimal(subtractDecimal(parseDecimal(row.total), parseDecimal(item.amount)), 6);
      row.lines = lines;
      if (lines === 0 && compareDecimal(parseDecimal(row.total), parseDecimal('0')) === 0) emptied.add(row);
    }
  }
  return emptied.size ? rows.filter((row) => !emptied.has(row)) : rows;
}

/** The count-only markers both sides carry for unvalued rows, aggregated per group. */
export function markers(exceptions: MeasureException[], set: string): Marker[] {
  const found = new Map<string, Marker>();
  for (const exception of exceptions) {
    for (const item of exception.contributions) {
      if (item.set !== set) continue;
      if (item.basis !== 'UNVALUED' && /^\d{4}-\d{2}$/.test(item.period ?? '')) continue;
      const marker = markerFor(exception, item);
      const key = keyOf(marker);
      const current = found.get(key);
      if (current) current.lines += marker.lines;
      else found.set(key, marker);
    }
  }
  return [...found.values()];
}

/** The stage's own totals with the markers added (the other side of the exchange). */
export function withMarkers<T extends ControlLike>(actual: T[], exceptions: MeasureException[], set: string): T[] {
  const rows = actual.map((row) => ({ ...row }));
  // Markers merge into the first row of their group; every row stays, so duplicates are still the stage's to refuse.
  const index = new Map<string, T>();
  for (const row of rows) if (!index.has(keyOf(row))) index.set(keyOf(row), row);
  for (const marker of markers(exceptions, set)) {
    const found = index.get(keyOf(marker));
    if (found) {
      found.lines += marker.lines;
      found.total = toFixedDecimal(addDecimal(parseDecimal(found.total), parseDecimal(marker.total)), 6);
    } else {
      const row = { ...marker } as T;
      rows.push(row);
      index.set(keyOf(marker), row);
    }
  }
  return rows;
}

export interface ExceptionTarget {
  /** The run the records belong to; without it (a direct build in a test) only the load's DataNotes are written. */
  run_id?: string;
  load_id: string;
  measure: string;
}

/**
 * Persists the LIST records through the F2 writers: jod.load.RunProblems per code (when there is a run) and
 * jod.core.DataNotes per code (always, keyed by load). Writing the same batch again replaces it; a rebuild is a
 * new run and clears the measure's notes, so nothing is counted twice. A diagnostics failure is logged and
 * swallowed: it must never mask the measure's own result.
 */
export async function persistMeasureExceptions(db: any, target: ExceptionTarget, exceptions: MeasureException[]): Promise<void> {
  if (!exceptions.length) return;
  const { DELETE, INSERT } = (cds as any).ql;
  const byCode = new Map<string, ProblemRecord[]>();
  for (const exception of exceptions) {
    const records = byCode.get(exception.code) ?? [];
    records.push(exception.record);
    byCode.set(exception.code, records);
  }
  try {
    for (const [code, records] of byCode) {
      if (target.run_id) await persistRunProblems(db, target.run_id, target.measure, new RunProblem(code, records, 'LIST', 'build'));
      const notes = dataNotes(target.load_id, target.measure, code, 'LIST', records);
      await db.tx(async (tx: any) => {
        await tx.run(DELETE.from('jod.core.DataNotes').where({ load_id: target.load_id, measure: target.measure, reason: code }));
        if (notes.length) await tx.run(INSERT.into('jod.core.DataNotes').entries(notes));
      });
    }
  } catch (error) {
    (cds as any).log('run').warn(`Measure exceptions for ${target.measure} could not be recorded`, error);
  }
}
