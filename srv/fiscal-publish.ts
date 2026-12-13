import cds from '@sap/cds';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { ControlTotal } from './invoiced.ts';

export function stageFiscalPeriods(db: any, load_id: string, expected: ControlTotal[]): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  return stageMeasure(db, 'fiscal-periods', load_id, expected, async () => {
    const rows = await db.run(SELECT.from('jod.core.FiscalPeriodTotals').where({ load_id }));
    const groups = new Map<string, ControlTotal>();
    for (const row of rows) {
      const period = `${row.fiscal_year}-${String(row.fiscal_period).padStart(2, '0')}`;
      const key = [row.company_code, period, row.basis, row.currency].join('\0');
      const total = groups.get(key) ?? { company_code: row.company_code, period, basis: row.basis, currency: row.currency, lines: 0, total: '0' };
      total.lines += Number(row.lines);
      total.total = toFixedDecimal(addDecimal(parseDecimal(total.total), parseDecimal(String(row.total))), 6);
      groups.set(key, total);
    }
    return [...groups.values()];
  });
}

export const publishFiscalPeriods = (db: any, version: number): Promise<void> => publishMeasure(db, 'fiscal-periods', version);
export const rollbackFiscalPeriods = (db: any): Promise<number> => rollbackMeasure(db, 'fiscal-periods');
