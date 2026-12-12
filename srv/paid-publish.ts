import cds from '@sap/cds';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import { sameAmount, type ControlTotal } from './invoiced.ts';

export interface PaidClassControl extends ControlTotal { entry_class: string }

export function stagePaid(db: any, load_id: string, expected: ControlTotal[], expectedClasses: PaidClassControl[] = []): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  return stageMeasure(db, 'paid', load_id, expected, async () => {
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
    const wantedClasses = new Map(expectedClasses.map((item) => [classKey(item), item]));
    if (!expectedClasses.length || wantedClasses.size !== expectedClasses.length || wantedClasses.size !== classes.size ||
      [...classes].some(([key, actual]) => {
        const control = wantedClasses.get(key);
        return !control || control.lines !== actual.lines || !sameAmount(control.total, actual.total);
      })) throw new Error('Paid class count or signed amount controls differ');
    return [...totals.values()];
  });
}

export const publishPaid = (db: any, version: number): Promise<void> => publishMeasure(db, 'paid', version);
export const rollbackPaid = (db: any): Promise<number> => rollbackMeasure(db, 'paid');
