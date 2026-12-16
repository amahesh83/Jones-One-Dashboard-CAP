import cds from '@sap/cds';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import { sameAmount, type ControlTotal } from './invoiced.ts';
import { adjustExpected, persistMeasureExceptions, withMarkers, type MeasureException } from './measure-exceptions.ts';

export interface PaidClassControl extends ControlTotal { entry_class: string }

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
  // The source's totals are taken down by exactly what the listed rows would have added; unvalued rows
  // exchange a count-only marker on both sides instead (docs/blank-source-values.md §11.1 #1, §12 D1/D2).
  const adjusted = withMarkers(adjustExpected(expected, exceptions, 'total'), exceptions, 'total');
  const adjustedClasses = withMarkers(adjustExpected(expectedClasses, exceptions, 'class'), exceptions, 'class');
  await persistMeasureExceptions(db, { run_id: options.run_id, load_id, measure: 'paid' }, exceptions);
  return stageMeasure(db, 'paid', load_id, adjusted, async () => {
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
    const classes = new Map<string, { company_code: string; period: string; basis: 'DOCUMENT' | 'LOCAL'; currency: string; lines: number; total: string }>();
    for (const row of rows) {
      const key = [row.company_code, row.month, row.basis, row.currency, row.entry_class].join('\0');
      const current = classes.get(key) ?? { company_code: row.company_code, period: row.month, basis: row.basis,
        currency: row.currency, entry_class: row.entry_class, lines: 0, total: '0' } as any;
      current.lines += 1;
      current.total = toFixedDecimal(addDecimal(parseDecimal(current.total), parseDecimal(String(row.amount))), 6);
      classes.set(key, current);
    }
    const classKey = (item: any) => [item.company_code, item.period, item.basis, item.currency, item.entry_class].join('\0');
    const wantedClasses = new Map(adjustedClasses.map((item) => [classKey(item), item]));
    // Markers on the actual side too: the same count-only groups the adjusted expectation carries.
    for (const marker of withMarkers<ControlTotal>([], exceptions, 'total')) {
      const key = [marker.company_code, marker.period, marker.basis, marker.currency].join('\0');
      const current = totals.get(key) ?? { company_code: marker.company_code, period: marker.period, basis: marker.basis as any, currency: marker.currency, lines: 0, total: '0' };
      current.lines += marker.lines;
      totals.set(key, current);
    }
    for (const marker of withMarkers<ControlTotal & { entry_class: string }>([], exceptions, 'class')) {
      const key = [marker.company_code, marker.period, marker.basis, marker.currency, marker.entry_class].join('\0');
      const current = classes.get(key) ?? { company_code: marker.company_code, period: marker.period, basis: marker.basis as any,
        currency: marker.currency, entry_class: marker.entry_class, lines: 0, total: '0' } as any;
      current.lines += marker.lines;
      classes.set(key, current);
    }
    if (!adjustedClasses.length || wantedClasses.size !== adjustedClasses.length || wantedClasses.size !== classes.size ||
      [...classes].some(([key, actual]) => {
        const control = wantedClasses.get(key);
        return !control || control.lines !== actual.lines || !sameAmount(control.total, actual.total);
      })) throw new Error('Paid class count or signed amount controls differ');
    return [...totals.values()];
  });
}

export const publishPaid = (db: any, version: number): Promise<void> => publishMeasure(db, 'paid', version);
export const rollbackPaid = (db: any): Promise<number> => rollbackMeasure(db, 'paid');
