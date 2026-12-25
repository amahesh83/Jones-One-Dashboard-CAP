// Publishes one load's intercompany report. Its figures are not one SAP total, so there is no source query of its own:
// the stored lines are checked against the calculated ones by company, month, figure and currency, on top of the tie
// check of the store. What was loaded is checked by the load, and Paid by its own source totals.
import cds from '@sap/cds';
import type { ControlTotal } from './invoiced.ts';
import { stageEurLines } from './eur-stage.ts';
import { outsideEurFailures } from './intercompany-outside-eur.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';

interface Row { company_code: string; month: string; figure: string; currency: string; amount: unknown }

export function intercompanyTotals(rows: Row[]): ControlTotal[] {
  const groups = new Map<string, { company_code: string; period: string; basis: string; currency: string; lines: number; total: ReturnType<typeof parseDecimal> }>();
  for (const row of rows) {
    const key = [row.company_code, row.month, row.figure, row.currency].join('|');
    let group = groups.get(key);
    if (!group) {
      group = { company_code: row.company_code, period: row.month, basis: row.figure, currency: row.currency, lines: 0, total: parseDecimal('0') };
      groups.set(key, group);
    }
    group.lines += 1;
    group.total = addDecimal(group.total, parseDecimal(String(row.amount)));
  }
  return [...groups.values()].map((group) => ({ ...group, total: toFixedDecimal(group.total, group.total.scale) })) as unknown as ControlTotal[];
}

export async function stageIntercompany(db: any, load_id: string, calculated: ControlTotal[]): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  // A load with no group company gives a report with no line, which is what it is.
  const staged = await stageMeasure(db, 'intercompany', load_id, calculated,
    async () => intercompanyTotals(await db.run(SELECT.from('jod.core.IntercompanyLines')
      .columns('company_code', 'month', 'figure', { ref: ['currency_code'], as: 'currency' }, 'amount').where({ load_id }))),
    { empty_explained: calculated.length === 0 });
  await stageEurLines(db, { measure: 'intercompany', version: staged.version, load_id, table: 'jod.core.IntercompanyLines',
    local: 'local_amount', localCurrency: 'local_currency', document: 'amount', documentCurrency: 'currency_code', fromDocument: true,
    also: () => outsideEurFailures(db, load_id) });
  return staged;
}

export const publishIntercompany = (db: any, version: number): Promise<void> => publishMeasure(db, 'intercompany', version);
export const rollbackIntercompany = (db: any): Promise<number> => rollbackMeasure(db, 'intercompany');
