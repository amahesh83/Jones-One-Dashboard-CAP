// Retention for run diagnostics (F8, docs/blank-source-values.md §12 D6): run problems and run logs
// are kept for `diagnostics.retention_days` days (default 30), then the clean-up removes them.
// A load that any jod.mart.Versions row still references is live, previous or a rollback target, so
// its run is never removed; its run problems still age out on their own created_at. Deletion is
// children-before-parent in one transaction: RunProblems, RunMeasures, Runs, then (for loads no
// remaining run points at and no version references) LoadProgress and LoadLog.
import cds from '@sap/cds';
import { settingValue } from './admin-settings.ts';

const DAY_MS = 86_400_000;

export interface RetentionResult {
  problems: number;
  run_measures: number;
  runs: number;
  load_progress: number;
  load_log: number;
  loads: string[];
}

const timeOf = (value: unknown): number => {
  const time = value instanceof Date ? value.getTime() : Date.parse(String(value ?? ''));
  return Number.isFinite(time) ? time : 0;
};

/**
 * Deletes aged diagnostics. `now` is injected so tests control the clock; `days` is the D6 setting
 * value (1 to 365, as the registry check enforces). Everything happens in one transaction.
 */
export async function cleanupDiagnostics(db: any, now: Date | string | number, days: number): Promise<RetentionResult> {
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error('Retention days must be a whole number from 1 to 365');
  const nowMs = now instanceof Date ? now.getTime() : typeof now === 'number' ? now : Date.parse(now);
  if (!Number.isFinite(nowMs)) throw new Error('Retention needs a valid clock reading');
  const cutoff = new Date(nowMs - days * DAY_MS).toISOString();
  const { SELECT, DELETE } = (cds as any).ql;
  return db.tx(async (tx: any) => {
    const referenced = new Set<string>((await tx.run(SELECT.from('jod.mart.Versions').columns('load_id')))
      .map((row: any) => row.load_id).filter(Boolean));

    // Runs finished before the cutoff, oldest evidence first: only those whose load no version holds.
    const finishedRuns: any[] = await tx.run(SELECT.from('jod.load.Runs')
      .columns('run_id', 'load_id', 'finished_at')
      .where({ finished_at: { '<': cutoff } }));
    const deletableRuns = finishedRuns
      .filter((run) => timeOf(run.finished_at) > 0 && timeOf(run.finished_at) < nowMs - days * DAY_MS)
      .filter((run) => !run.load_id || !referenced.has(run.load_id));
    const deletableIds = deletableRuns.map((run) => run.run_id);
    const candidateLoads = [...new Set<string>(deletableRuns.map((run) => run.load_id).filter(Boolean))]
      .filter((load_id) => !referenced.has(load_id));

    const oldProblems = await tx.run(SELECT.from('jod.load.RunProblems')
      .columns('run_id', 'seq').where({ created_at: { '<': cutoff } }));
    const problemKeys = new Set(oldProblems.map((p: any) => `${p.run_id}\0${p.seq}`));
    if (deletableIds.length) {
      const orphanProblems = await tx.run(SELECT.from('jod.load.RunProblems')
        .columns('run_id', 'seq').where({ run_id: { in: deletableIds } }));
      for (const p of orphanProblems) problemKeys.add(`${p.run_id}\0${p.seq}`);
    }
    const measures = deletableIds.length ? await tx.run(SELECT.from('jod.load.RunMeasures')
      .columns('run_id', 'measure').where({ run_id: { in: deletableIds } })) : [];

    await tx.run(DELETE.from('jod.load.RunProblems').where({ created_at: { '<': cutoff } }));
    if (deletableIds.length) {
      await tx.run(DELETE.from('jod.load.RunProblems').where({ run_id: { in: deletableIds } }));
      await tx.run(DELETE.from('jod.load.RunMeasures').where({ run_id: { in: deletableIds } }));
      await tx.run(DELETE.from('jod.load.Runs').where({ run_id: { in: deletableIds } }));
    }

    // A load's log rows belong to the load, not to one run: they go only when no run remains for
    // the load (a newer run of the same load keeps the whole log), no version references it
    // (excluded above), and the log itself is older than the cutoff (a load that just finished may
    // get its run next). Old orphan loads with no run at all are cleaned here too.
    const logAge = new Map<string, number>();
    const remember = (row: any) => {
      if (!row.load_id) return;
      logAge.set(row.load_id, Math.max(logAge.get(row.load_id) ?? 0, timeOf(row.finished_at)));
    };
    for (const row of await tx.run(SELECT.from('jod.load.LoadLog').columns('load_id', 'finished_at'))) remember(row);
    for (const row of await tx.run(SELECT.from('jod.load.LoadProgress').columns('load_id', 'finished_at'))) remember(row);
    const candidates = new Set<string>([
      ...candidateLoads,
      ...[...logAge].filter(([, at]) => at > 0 && at < nowMs - days * DAY_MS).map(([load_id]) => load_id),
    ]);
    const aged = [...candidates].filter((load_id) => !referenced.has(load_id));
    let loadProgressCount = 0;
    let loadLogCount = 0;
    const removedLoads: string[] = [];
    if (aged.length) {
      const remaining: any[] = await tx.run(SELECT.from('jod.load.Runs')
        .columns('load_id').where({ load_id: { in: aged } }));
      const stillUsed = new Set<string>(remaining.map((row: any) => row.load_id));
      const removable = aged.filter((load_id) => !stillUsed.has(load_id));
      if (removable.length) {
        loadProgressCount = (await tx.run(SELECT.from('jod.load.LoadProgress')
          .columns('load_id', 'seq').where({ load_id: { in: removable } }))).length;
        loadLogCount = (await tx.run(SELECT.from('jod.load.LoadLog')
          .columns('load_id', 'table_name').where({ load_id: { in: removable } }))).length;
        await tx.run(DELETE.from('jod.load.LoadProgress').where({ load_id: { in: removable } }));
        await tx.run(DELETE.from('jod.load.LoadLog').where({ load_id: { in: removable } }));
        removedLoads.push(...removable);
      }
    }

    return {
      problems: problemKeys.size,
      run_measures: measures.length,
      runs: deletableIds.length,
      load_progress: loadProgressCount,
      load_log: loadLogCount,
      loads: removedLoads,
    };
  });
}

/**
 * The hourly sweep, following the run sweeper in load/run-now.ts (`startSweeper`): a busy guard so
 * sweeps never overlap, an unref'd timer so it never holds the process open, and failures logged,
 * never fatal. The retention days are read from the setting on every sweep. Returns the stop function.
 */
export function startRetentionSweeper(db: any, intervalMs = 60 * 60_000): () => void {
  const log = (cds as any).log('diagnostics');
  let busy = false;
  const sweep = async () => {
    if (busy) return;
    busy = true;
    try {
      const days = (await settingValue(db, 'diagnostics.retention_days')) as number;
      const removed = await cleanupDiagnostics(db, new Date(), days);
      const total = removed.problems + removed.run_measures + removed.runs + removed.load_progress + removed.load_log;
      if (total) {
        log.info(`Diagnostics retention removed ${removed.problems} run problem(s), ${removed.runs} run(s) `
          + `and the load log of ${removed.loads.length} load(s) older than ${days} day(s)`);
      }
    } catch (error) {
      log.error('Diagnostics retention sweep failed', error);
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => { void sweep(); }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
