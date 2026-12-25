import cds from '@sap/cds';
import { stageOpenCommitmentEur } from './open-commitment-eur.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import { OPEN_FIELDS, type ControlAdjustment } from './measures/reconcile.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { ControlTotal } from './invoiced.ts';

const grouping = (row: any) => `${row.company_code}\0${row.basis}\0${row.currency}`;

export interface OpenStageOptions {
  adjustments?: ControlAdjustment[];
  markers?: Record<string, any>[];
  /** True when every PO line of the population was listed: an empty source control set is then explained. */
  empty_explained?: boolean;
}

export async function stageOpenCommitment(db: any, load_id: string, expected: ControlTotal[], listed: OpenStageOptions = {}): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  const markers = listed.markers ?? [];
  const staged = await stageMeasure(db, 'open-commitment', load_id, [...expected, ...markers] as ControlTotal[], async () => {
    const rows = await db.run(SELECT.from('jod.core.OpenCommitmentGroups').where({ load_id }));
    const totals = new Map<string, any>();
    for (const row of rows) {
      const key = grouping(row);
      const group = totals.get(key) ?? { company_code: row.company_code, period: 'ALL', basis: row.basis,
        currency: row.currency, lines: 0, total: '0' };
      group.lines += row.line_count;
      group.total = toFixedDecimal(addDecimal(parseDecimal(group.total), parseDecimal(String(row.open_commitment))), 6);
      totals.set(key, group);
    }
    return [...totals.values(), ...markers];
  }, { adjustments: listed.adjustments, mode: 'all', fields: OPEN_FIELDS, empty_explained: listed.empty_explained });
  await stageOpenCommitmentEur(db, staged.version, load_id);
  return staged;
}

export const publishOpenCommitment = (db: any, version: number): Promise<void> =>
  publishMeasure(db, 'open-commitment', version);
export const rollbackOpenCommitment = (db: any): Promise<number> => rollbackMeasure(db, 'open-commitment');
