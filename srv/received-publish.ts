import cds from '@sap/cds';
import { receivedTotals } from './core-received.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { ControlTotal } from './invoiced.ts';

export function stageReceived(db: any, load_id: string, expected: ControlTotal[]): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  return stageMeasure(db, 'received', load_id, expected, async () => {
    const rows = await db.run(SELECT.from('jod.core.ReceivedEvents').where({ load_id }));
    return receivedTotals(rows) as ControlTotal[];
  });
}

export const publishReceived = (db: any, version: number): Promise<void> => publishMeasure(db, 'received', version);
export const rollbackReceived = (db: any): Promise<number> => rollbackMeasure(db, 'received');
