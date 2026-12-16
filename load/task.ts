// The load as a CF task: the same code as "run now", in its own container, so a crash or an out-of-memory cannot take the web app
// down and a deploy of the web app cannot kill it half way. Started by an approved launcher, never by this app (the app holds no
// Cloud Foundry credentials):
//   cf run-task jod-srv --command "node load/task.ts --next"        claim the oldest queued request (run-now with jod.load.execution=task)
//   cf run-task jod-srv --command "node load/task.ts --run <id>"    claim that request
//   cf run-task jod-srv --command "node load/task.ts --scheduled"   start a run of its own, resuming a cut-off load (nightly)
// Exit codes: 0 published (or nothing queued), 1 failed, 2 refused (a live run holds the lock, or the request is not queued),
// 3 partial (some measures not published). A non-zero code makes the CF task FAILED, which is what an alert watches.
import { pathToFileURL } from 'node:url';
import cds from '@sap/cds';
import { expireUnclaimed, executeRun, claimRun, nextQueued, startRun, type RunConfig } from './run-now.ts';

export interface TaskResult { code: 0 | 1 | 2 | 3; message: string }

const refused = (error: unknown): boolean => (error as any)?.status === 409 || (error as any)?.code === 'RunInProgress' || (error as any)?.code === 'NotQueued';

/** Runs one task invocation against `db`. `config` is what run-now would use (the deployment's `jod.load` setting). */
export async function runTask(db: any, args: string[], config: RunConfig): Promise<TaskResult> {
  const { SELECT } = (cds as any).ql;
  const mode = args[0];
  let run_id: string | null = null;
  try {
    if (mode === '--scheduled') {
      run_id = await startRun(db, 'schedule', config.load.year ?? '2025');
      config = { ...config, resume: true };
    } else if (mode === '--run' && /^[0-9a-f-]{36}$/.test(args[1] ?? '')) {
      run_id = args[1];
      await claimRun(db, run_id);
    } else if (mode === '--next') {
      await expireUnclaimed(db);
      run_id = await nextQueued(db);
      if (!run_id) return { code: 0, message: 'Nothing queued' };
      await claimRun(db, run_id);
    } else {
      return { code: 2, message: 'Usage: load/task.ts --next | --run <run_id> | --scheduled' };
    }
  } catch (error) {
    if (refused(error)) return { code: 2, message: error instanceof Error ? error.message : String(error) };
    throw error;
  }
  // A request made with resume, rebuild or a measure list keeps that on the row until a task claims it.
  const [row] = await db.run(SELECT.from('jod.load.Runs').columns('resume', 'rebuild', 'measures').where({ run_id }));
  const asked = String(row?.measures ?? '').split(',').filter(Boolean);
  const outcome = await executeRun(db, run_id, { ...config, resume: config.resume || row?.resume === true, rebuild: row?.rebuild === true, measures: asked.length ? asked : config.measures });
  const summary = `run ${run_id} ${outcome.status}${outcome.problem ? `: ${outcome.problem}` : ''}`;
  return { code: outcome.status === 'published' ? 0 : outcome.status === 'partial' ? 3 : 1, message: summary };
}

/** The process entry: connects the app's own database with the app's own settings, runs, and exits with the result's code. */
export async function main(args: string[]): Promise<number> {
  const { runConfig } = await import('../srv/run-service.ts');
  (cds as any).model = (cds as any).compile.for.nodejs(await (cds as any).load('*'));
  const db = await (cds as any).connect.to('db');
  db.model ??= (cds as any).model;
  const { installCrashGuard } = await import('../srv/crash-guard.ts');
  installCrashGuard(db);
  try {
    const result = await runTask(db, args, runConfig());
    (cds as any).log('run').info(`Task finished: ${result.message}`, { code: result.code });
    process.stdout.write(`${result.message}\n`);
    return result.code;
  } finally {
    await db.disconnect?.();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (error) => {
    process.stderr.write(`Task crashed: ${error instanceof Error ? error.stack : String(error)}\n`);
    process.exit(1);
  });
}
