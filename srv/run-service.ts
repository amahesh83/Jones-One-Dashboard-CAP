import cds from '@sap/cds';
import { configuredControls } from '../load/controls.ts';
import { runProgress } from '../load/progress.ts';
import { executeRun, startRun, type RunConfig } from '../load/run-now.ts';
import { recordAdminChange } from './audit.ts';

// What a run loads and checks against is a deployment setting (`jod.load`), so the caller cannot widen it.
export function runConfig(): RunConfig {
  const s = (cds as any).env.jod?.load ?? {};
  return {
    load: { year: s.year ?? '2025', client: s.client ?? '300', source: s.source ?? 'qas-extract', schema: s.schema, relations: s.relations },
    controls: configuredControls(s.controls),
    measures: s.measures,
  };
}

export async function recentRuns(db: any) {
  const { SELECT } = (cds as any).ql;
  const runs: any[] = await db.run(SELECT.from('jod.load.Runs').orderBy('started_at desc').limit(20));
  const done: any[] = await db.run(SELECT.from('jod.load.RunMeasures'));
  const out: any[] = [];
  for (const { loading_id, ...run } of runs) {
    out.push({ ...run, progress: await runProgress(db, { ...run, loading_id }), measures: done.filter((m) => m.run_id === run.run_id)
      .map(({ measure, status, version, problem }) => ({ measure, status, version, problem })) });
  }
  return out;
}

export default class RunService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    (this as any).on('runs', () => recentRuns((cds as any).db));
    (this as any).on('runNow', async (req: any) => {
      const db = (cds as any).db;
      const config = { ...runConfig(), resume: req.data?.resume === true };
      const run_id = await startRun(db, req.user.id, config.load.year!);
      await recordAdminChange(db, req.user.id, `run:${run_id}`, { action: 'run-now', year: config.load.year });
      // Only after this request has committed, so the run never finishes before its own lock row exists. Not cds.spawn:
      // that wraps the whole job in ONE transaction, but a run commits slice by slice and must show its progress.
      req.on('succeeded', () => {
        setImmediate(() => {
          (cds as any).context = undefined; // leave the request's context; every statement then commits on its own
          executeRun(db, run_id, config).catch((error) => (cds as any).log('run').error('Run failed outside its own handling', error));
        });
      });
      return run_id;
    });
    return super.init();
  }
}
