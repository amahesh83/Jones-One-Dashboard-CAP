import cds from '@sap/cds';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import { stagePaidEur } from './paid-eur.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import { sameAmount, type ControlTotal } from './invoiced.ts';
import { adjustExpected, persistMeasureExceptions, withMarkers, type MeasureException } from './measure-exceptions.ts';

export interface PaidClassControl extends ControlTotal { entry_class: string }

interface PaidClassActual {
  company_code: string;
  period: string;
  basis: 'DOCUMENT' | 'LOCAL';
  currency: string;
  entry_class: string;
  lines: number;
  total: string;
}

interface ClassDiagnosticCounts {
  groups: number;
  onlySource: number;
  onlyApp: number;
  countMismatch: number;
  amountMismatch: number;
  sourceLines: number;
  appLines: number;
}

const emptyClassDiagnostic = (): ClassDiagnosticCounts => ({
  groups: 0, onlySource: 0, onlyApp: 0, countMismatch: 0, amountMismatch: 0, sourceLines: 0, appLines: 0,
});

const PAID_CLASS_LABELS = new Set(['VENDOR_PAYMENT', 'DOWN_PAYMENT', 'NON_CASH_21', 'UNCLASSIFIED']);

// A mis-mapped reference relation could put any business value in the class or basis columns:
// only the fixed Paid rule labels may reach the run log, everything else is 'OTHER'.
const diagnosticLabel = (value: unknown): string =>
  typeof value === 'string' && PAID_CLASS_LABELS.has(value) ? value : 'OTHER';
const diagnosticBasis = (value: unknown): string =>
  value === 'DOCUMENT' || value === 'LOCAL' ? value : 'OTHER';

/**
 * Why the Paid class controls differ, as counts only. It never prints an amount, company code,
 * currency, month or document key: fixed rule labels (entry class and basis) and counts are enough
 * to tell a missing class reference (source class controls 0 / onlyApp groups) from a real mismatch
 * (onlySource, onlyApp, countMismatch or amountMismatch inside shared groups).
 */
function paidClassDiagnostic(classes: Map<string, PaidClassActual>, wantedClasses: Map<string, PaidClassActual>,
  sourceClassControls: number): string {
  const all = emptyClassDiagnostic();
  const byClass = new Map<string, ClassDiagnosticCounts>();
  const keys = new Set([...wantedClasses.keys(), ...classes.keys()]);
  for (const key of keys) {
    const source = wantedClasses.get(key);
    const app = classes.get(key);
    const label = `${diagnosticLabel((source ?? app)!.entry_class)}/${diagnosticBasis((source ?? app)!.basis)}`;
    const counts = byClass.get(label) ?? emptyClassDiagnostic();
    for (const bucket of [all, counts]) {
      bucket.groups += 1;
      if (!source) bucket.onlyApp += 1;
      else if (!app) bucket.onlySource += 1;
      else {
        if (source.lines !== app.lines) bucket.countMismatch += 1;
        if (!sameAmount(source.total, app.total)) bucket.amountMismatch += 1;
      }
      bucket.sourceLines += source?.lines ?? 0;
      bucket.appLines += app?.lines ?? 0;
    }
    byClass.set(label, counts);
  }
  const text = (label: string, counts: ClassDiagnosticCounts) =>
    `${label} groups=${counts.groups} onlySource=${counts.onlySource} onlyApp=${counts.onlyApp}`
    + ` countMismatch=${counts.countMismatch} amountMismatch=${counts.amountMismatch}`
    + ` sourceLines=${counts.sourceLines} appLines=${counts.appLines}`;
  const classesText = [...byClass.entries()].sort(([left], [right]) => left.localeCompare(right))
    .map(([label, counts]) => text(label, counts));
  return [`sourceClassControls=${sourceClassControls}`, text('ALL', all), ...classesText].join('; ');
}

export interface PaidStageOptions {
  /** The run driving this job, when there is one: its LIST records go to jod.load.RunProblems. */
  run_id?: string;
  /** What the build listed and left out (srv/core-paid.ts). */
  exceptions?: MeasureException[];
}

export async function stagePaid(db: any, load_id: string, expected: ControlTotal[], expectedClasses: PaidClassControl[] = [],
  options: PaidStageOptions = {}): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  const exceptions = options.exceptions ?? [];
  await persistMeasureExceptions(db, { run_id: options.run_id, load_id, measure: 'paid' }, exceptions);
  // Count-only markers alone must not make both sides look present: without the source's own independent
  // totals or class controls there is nothing to check the built rows against, so refuse.
  if (!expected.length) throw new Error('No Paid control totals from the source');
  if (!expectedClasses.length) throw new Error('No Paid class controls from the source');
  // The source's totals are taken down by exactly what the listed rows would have added; unvalued rows
  // exchange a count-only marker on both sides instead (docs/blank-source-values.md §11.1 #1, §12 D1/D2).
  const adjusted = withMarkers(adjustExpected(expected, exceptions, 'total'), exceptions, 'total');
  const adjustedClasses = withMarkers(adjustExpected(expectedClasses, exceptions, 'class'), exceptions, 'class');
  const staged = await stageMeasure(db, 'paid', load_id, adjusted, async () => {
    const rows = await db.run(SELECT.from('jod.core.PaidLines').where({ load_id }));
    const totals = new Map<string, ControlTotal>();
    for (const row of rows) {
      const key = [row.company_code, row.month, row.basis, row.currency].join('\0');
      const current = totals.get(key) ?? {
        company_code: row.company_code, period: row.month, basis: row.basis, currency: row.currency, lines: 0, total: '0',
      };
      current.lines += 1;
      if (row.entry_class === 'VENDOR_PAYMENT') {
        current.total = toFixedDecimal(addDecimal(parseDecimal(current.total), parseDecimal(String(row.amount))), 6);
      }
      totals.set(key, current);
    }
    const classes = new Map<string, PaidClassActual>();
    for (const row of rows) {
      const key = [row.company_code, row.month, row.basis, row.currency, row.entry_class].join('\0');
      const current = classes.get(key) ?? { company_code: row.company_code, period: row.month, basis: row.basis,
        currency: row.currency, entry_class: row.entry_class, lines: 0, total: '0' };
      current.lines += 1;
      current.total = toFixedDecimal(addDecimal(parseDecimal(current.total), parseDecimal(String(row.amount))), 6);
      classes.set(key, current);
    }
    const classKey = (item: any) => [item.company_code, item.period, item.basis, item.currency, item.entry_class].join('\0');
    const wantedClasses = new Map<string, PaidClassActual>(adjustedClasses.map((item) => [classKey(item), item as PaidClassActual]));
    // Markers on the actual side too: the same count-only groups the adjusted expectation carries.
    for (const marker of withMarkers<ControlTotal>([], exceptions, 'total')) {
      const key = [marker.company_code, marker.period, marker.basis, marker.currency].join('\0');
      const current = totals.get(key) ?? { company_code: marker.company_code, period: marker.period, basis: marker.basis as any, currency: marker.currency, lines: 0, total: '0' };
      current.lines += marker.lines;
      totals.set(key, current);
    }
    for (const marker of withMarkers<ControlTotal & { entry_class: string }>([], exceptions, 'class')) {
      const key = [marker.company_code, marker.period, marker.basis, marker.currency, marker.entry_class].join('\0');
      const current = classes.get(key) ?? { company_code: marker.company_code, period: marker.period, basis: marker.basis as 'DOCUMENT' | 'LOCAL',
        currency: marker.currency, entry_class: marker.entry_class, lines: 0, total: '0' };
      current.lines += marker.lines;
      classes.set(key, current);
    }
    if (!adjustedClasses.length || wantedClasses.size !== adjustedClasses.length || wantedClasses.size !== classes.size ||
      [...classes].some(([key, actual]) => {
        const control = wantedClasses.get(key);
        return !control || control.lines !== actual.lines || !sameAmount(control.total, actual.total);
      })) throw new Error(`Paid class count or signed amount controls differ (${paidClassDiagnostic(classes, wantedClasses, expectedClasses.length)})`);
    return [...totals.values()];
  });
  await stagePaidEur(db, staged.version, load_id);
  return staged;
}

export const publishPaid = (db: any, version: number): Promise<void> => publishMeasure(db, 'paid', version);
export const rollbackPaid = (db: any): Promise<number> => rollbackMeasure(db, 'paid');
