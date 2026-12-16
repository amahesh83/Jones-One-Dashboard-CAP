import cds from '@sap/cds';
import { expectedReceivedReceipts, receivedTotals } from './core-received.ts';
import { diffReceivedReceipts, formatReceivedDiagnosis } from './received-diagnosis.ts';
import { RunProblem, persistRunProblems } from './run-problems.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { ControlTotal } from './invoiced.ts';
import type { ReceivedReceiptRow } from './received-diagnosis.ts';

/**
 * Diffs app receipts against expected receipts and records the differences for one run (control_mismatch,
 * LIST, step stage) in persistRunProblems' own transaction. Returns the record count written (0 for no diff,
 * writing nothing). Exported for tests: a duplicate-only diff cannot be seeded through RAW or CORE, whose
 * primary keys refuse a second identical receipt row, so that case reaches the engine as a control-side list.
 */
export async function recordReceivedDiagnosis(
  db: any, run_id: string,
  appRows: readonly ReceivedReceiptRow[], expectedRows: readonly ReceivedReceiptRow[],
): Promise<number> {
  const records = formatReceivedDiagnosis(diffReceivedReceipts(appRows, expectedRows));
  if (!records.length) return 0;
  await persistRunProblems(db, run_id, 'received', new RunProblem('control_mismatch', records, 'LIST', 'stage'));
  return records.length;
}

export interface StageReceivedOptions {
  /** The run this stage belongs to (threaded by load/run-now.ts). Absent: no diagnosis recording, stage unchanged. */
  run_id?: string;
  /** The PO categories buildReceived built this load with; the expected-receipt set uses the same selection. */
  categories?: string[];
  /** PO numbers per RAW block for the expected-receipt reads, as in buildReceived. */
  block?: number;
}

/**
 * Stages Received exactly as before (same totals, status and problem text), then -- diagnosis only, when a
 * run_id was threaded in -- diffs the receipt keys just totalled against the expected set derived from RAW
 * (srv/core-received.ts `expectedReceivedReceipts`) and records any key/count differences as
 * control_mismatch RunProblems (outcome LIST) in their own transaction via persistRunProblems. Recording
 * never changes the stage outcome: any failure there is logged and swallowed, and no-diff loads record
 * nothing. Without a run_id (direct service/test calls) nothing is recorded at all.
 */
export async function stageReceived(
  db: any, load_id: string, expected: ControlTotal[], options: StageReceivedOptions = {},
): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  let appRows: any[] = [];
  const staged = await stageMeasure(db, 'received', load_id, expected, async () => {
    appRows = await db.run(SELECT.from('jod.core.ReceivedEvents').where({ load_id }));
    return receivedTotals(appRows) as ControlTotal[];
  });
  if (options.run_id) {
    try {
      const expectedRows = await expectedReceivedReceipts(
        db, load_id, options.categories ?? ['F'], options.block === undefined ? {} : { block: options.block },
      );
      await recordReceivedDiagnosis(db, options.run_id, appRows, expectedRows);
    } catch (error) {
      (cds as any).log('run').warn('Received receipt key-diff diagnosis could not be recorded', error);
    }
  }
  return staged;
}

export const publishReceived = (db: any, version: number): Promise<void> => publishMeasure(db, 'received', version);
export const rollbackReceived = (db: any): Promise<number> => rollbackMeasure(db, 'received');
