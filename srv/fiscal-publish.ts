import cds from '@sap/cds';
import { asText } from './eur-figures.ts';
import { stageEurLines } from './eur-stage.ts';
import { checkGroups, type CheckedLine, type EurFailure } from './eur.ts';
import { RATE_TYPES, type RateType } from './group-currency.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { ControlTotal } from './invoiced.ts';
import { money } from './summary.ts';

// E3 for the stored periods: the EUR periods of each company add up to its lines, and each period and origin holds
// as many lines as it does in company currency.
async function periodFailures(db: any, load_id: string, lines: CheckedLine[]): Promise<EurFailure[]> {
  const { SELECT } = (cds as any).ql;
  const count = (column: string) => ({ func: 'sum', args: [{ ref: [column] }], as: column });
  const companies = await db.run(SELECT.from('jod.core.FiscalPeriodTotalsEur').where({ load_id })
    .columns('company_code', 'rate_type', { func: 'sum', args: [{ ref: ['amount'] }], as: 'amount', cast: money },
      count('lines_without_rate')).groupBy('company_code', 'rate_type'));
  const failed = checkGroups(lines, (line) => line.company_code, companies.map((row: any) => ({
    key: row.company_code, company_code: row.company_code, rate_type: row.rate_type as RateType,
    amount: asText(row.amount), missing: Number(row.lines_without_rate),
  })));
  const keys = ['company_code', 'fiscal_year', 'fiscal_period', 'origin'];
  const placed = async (entity: string, where: object) => new Map<string, number>((await db.run(SELECT.from(entity)
    .where({ load_id, ...where }).columns(...keys, count('lines')).groupBy(...keys)))
    .map((row: any) => [keys.map((key) => row[key]).join('\0'), Number(row.lines)]));
  const booked = await placed('jod.core.FiscalPeriodTotals', { basis: 'LOCAL' });
  for (const rate_type of RATE_TYPES) {
    const euro = await placed('jod.core.FiscalPeriodTotalsEur', { rate_type });
    const wrong = [...new Set([...booked.keys(), ...euro.keys()])].filter((key) => booked.get(key) !== euro.get(key));
    for (const company_code of new Set(wrong.map((key) => key.split('\0')[0]))) failed.push({ check: 'E3', rate_type, company_code });
  }
  return failed;
}

export const stageFiscalPeriodsEur = (db: any, version: number, load_id: string): Promise<void> =>
  stageEurLines(db, { measure: 'fiscal-periods', version, load_id, table: 'jod.core.InvoiceLines',
    local: 'net_local', document: 'net_document', gapsOf: 'invoiced', also: (lines) => periodFailures(db, load_id, lines) });

export async function stageFiscalPeriods(db: any, load_id: string, expected: ControlTotal[]): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  const staged = await stageMeasure(db, 'fiscal-periods', load_id, expected, async () => {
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
  await stageFiscalPeriodsEur(db, staged.version, load_id);
  return staged;
}

export const publishFiscalPeriods = (db: any, version: number): Promise<void> => publishMeasure(db, 'fiscal-periods', version);
export const rollbackFiscalPeriods = (db: any): Promise<number> => rollbackMeasure(db, 'fiscal-periods');
