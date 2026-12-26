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

// ControlTotals.basis is a String(8) column (db/mart.cds) and HANA rejects a longer value. Three figure names
// already fit (BOUGHT, SOLD, PAID); the other two are 10 characters, so they are written under these stable
// short basis codes. Only the control-total basis changes: lines and the report keep the full figure names.
const BASIS_CODES: Record<string, string> = { ON_ACCOUNT: 'ON_ACCT', SPECIAL_GL: 'SPEC_GL' };
export const intercompanyBasis = (figure: string): string => BASIS_CODES[figure] ?? figure;

export function intercompanyTotals(rows: Row[]): ControlTotal[] {
  const groups = new Map<string, { company_code: string; period: string; basis: string; currency: string; lines: number; total: ReturnType<typeof parseDecimal> }>();
  for (const row of rows) {
    const basis = intercompanyBasis(row.figure);
    const key = [row.company_code, row.month, basis, row.currency].join('|');
    let group = groups.get(key);
    if (!group) {
      group = { company_code: row.company_code, period: row.month, basis, currency: row.currency, lines: 0, total: parseDecimal('0') };
      groups.set(key, group);
    }
    group.lines += 1;
    group.total = addDecimal(group.total, parseDecimal(String(row.amount)));
  }
  return [...groups.values()].map((group) => ({ ...group, total: toFixedDecimal(group.total, group.total.scale) })) as unknown as ControlTotal[];
}

export const stageIntercompanyEur = (db: any, version: number, load_id: string): Promise<void> =>
  stageEurLines(db, { measure: 'intercompany', version, load_id, table: 'jod.core.IntercompanyLines',
    local: 'local_amount', localCurrency: 'local_currency', document: 'amount', documentCurrency: 'currency_code', fromDocument: true,
    also: () => outsideEurFailures(db, load_id) });

export async function stageIntercompany(db: any, load_id: string, calculated: ControlTotal[]): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  // Expected and stored totals use the same basis codes, whichever shape the caller handed in.
  const expected = calculated.map((total) => ({ ...total, basis: intercompanyBasis(String(total.basis)) })) as unknown as ControlTotal[];
  // A load with no group company gives a report with no line, which is what it is.
  const staged = await stageMeasure(db, 'intercompany', load_id, expected,
    async () => intercompanyTotals(await db.run(SELECT.from('jod.core.IntercompanyLines')
      .columns('company_code', 'month', 'figure', { ref: ['currency_code'], as: 'currency' }, 'amount').where({ load_id }))),
    { empty_explained: calculated.length === 0 });
  await stageIntercompanyEur(db, staged.version, load_id);
  return staged;
}

export const publishIntercompany = (db: any, version: number): Promise<void> => publishMeasure(db, 'intercompany', version);
export const rollbackIntercompany = (db: any): Promise<number> => rollbackMeasure(db, 'intercompany');
