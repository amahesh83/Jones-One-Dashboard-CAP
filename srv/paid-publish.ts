import cds from '@sap/cds';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { ControlTotal } from './invoiced.ts';

export function stagePaid(db: any, load_id: string, expected: ControlTotal[]): Promise<Staged> {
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
    return [...totals.values()];
  });
}

export const publishPaid = (db: any, version: number): Promise<void> => publishMeasure(db, 'paid', version);
export const rollbackPaid = (db: any): Promise<number> => rollbackMeasure(db, 'paid');
