import cds from '@sap/cds';
import { configuredControls } from '../load/controls.ts';
import { runProgress } from '../load/progress.ts';
import { executeRun, JOBS, startRun, type RunConfig } from '../load/run-now.ts';
import { recordAdminChange } from './audit.ts';
import { measureNotes } from './measure-notes.ts';

const JOB_ORDER = JOBS.map((job) => job.measure);

// A comma-separated measure list, in JOBS order where possible (unknown names keep their place after).
function parseMeasures(value: unknown): string[] {
  const listed = String(value ?? '').split(',').map((m) => m.trim()).filter(Boolean);
  const wanted = new Set(listed);
  const ordered = JOB_ORDER.filter((m) => wanted.has(m));
  const extra = [...new Set(listed)].filter((m) => !JOB_ORDER.includes(m));
  return [...ordered, ...extra];
}

// The run's effective plan: recorded on the Runs row when the run is created (and updated when a
// rebuild plan or a canary makes the actual plan known). An old row without it falls back to the
// requested subset or every wired measure, as before.
function plannedMeasures(stored: unknown, requested: unknown): string[] {
  if (stored !== null && stored !== undefined) return parseMeasures(stored);
  const asked = parseMeasures(requested);
  return asked.length ? asked : [...JOB_ORDER];
}

// What a run loads and checks against is a deployment setting (`jod.load`), so the caller cannot widen it.
/** `inline`: the run goes on in this web process (default). `task`: the request is only queued; a task started by an approved launcher claims it (load/task.ts). */
export function executionMode(): 'inline' | 'task' {
  const mode = (cds as any).env.jod?.load?.execution ?? 'inline';
  if (mode !== 'inline' && mode !== 'task') throw new Error(`jod.load.execution must be inline or task, not ${JSON.stringify(mode)}`);
  return mode;
}

export function runConfig(): RunConfig {
  const s = (cds as any).env.jod?.load ?? {};
  const payables = (cds as any).env.jod?.payables;
  return {
    load: { year: s.year ?? '2025', client: s.client ?? '300', source: s.source ?? 'qas-extract', schema: s.schema, relations: s.relations, accountGroups: s.accountGroups, costGroups: s.costGroups },
    controls: configuredControls(s.controls),
    measures: s.measures,
    payables: payables ? { age_basis: payables.age_basis, as_of: payables.as_of } : undefined,
  };
}

export async function recentRuns(db: any) {
  const { SELECT } = (cds as any).ql;
  const runs: any[] = await db.run(SELECT.from('jod.load.Runs').orderBy('started_at desc').limit(20));
  const done: any[] = await db.run(SELECT.from('jod.load.RunMeasures'));
  const out: any[] = [];
  for (const { loading_id, ...run } of runs) {
    // Read the stored plan and requested subset before `measures` below becomes the reported results.
    const planned_measures = plannedMeasures(run.planned_measures, run.measures);
    out.push({
      ...run,
      progress: await runProgress(db, { ...run, loading_id }),
      planned_measures,
      measure_notes: measureNotes(),
      measures: done.filter((m) => m.run_id === run.run_id)
        .map(({ measure, status, version, problem }) => ({ measure, status, version, problem })),
    });
  }
  return out;
}

export default class RunService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    (this as any).on('runs', () => recentRuns((cds as any).db));
    (this as any).on('runNow', async (req: any) => {
      const db = (cds as any).db;
      const base = runConfig();
      // A canary only narrows a run (one company, first month of EKBE, nothing built or kept), so any admin may ask for it.
      const canary = req.data?.canary ? String(req.data.canary).toUpperCase() : undefined;
      if (canary && !/^[A-Z0-9]{1,4}$/.test(canary)) return req.reject(400, 'canary is one company code');
      const rebuild = req.data?.rebuild === true;
      if (rebuild && (canary || req.data?.resume === true)) return req.reject(400, 'A rebuild reads nothing from the source, so it cannot be a canary or a resume');
      const asked = String(req.data?.measures ?? '').split(',').map((m) => m.trim()).filter(Boolean);
      const known = JOBS.map((j) => j.measure);
      const unknown = asked.filter((m) => !known.includes(m));
      if (unknown.length) return req.reject(400, `Unknown measure: ${unknown.join(', ').slice(0, 80)}`);
      // The deployment's measure list is the limit: a caller can narrow it, never widen it.
      if (base.measures?.length && asked.some((m) => !base.measures!.includes(m))) return req.reject(400, 'That measure is not enabled for runs in this deployment');
      const measures = asked.length ? asked : base.measures;
      const config = { ...base, measures, load: { ...base.load, canaryCompany: canary }, resume: req.data?.resume === true && !canary && !rebuild, rebuild };
      const queue = executionMode() === 'task';
      if (canary && queue) return req.reject(400, 'A canary run needs inline execution');
      const run_id = await startRun(db, req.user.id, config.load.year!, {
        queue, resume: config.resume, rebuild, measures: asked,
        // The effective plan is recorded on the row; a canary builds nothing.
        planned_measures: canary ? [] : (measures?.length ? measures : undefined),
      });
      await recordAdminChange(db, req.user.id, `run:${run_id}`, { action: 'run-now', year: config.load.year, canary: canary ?? null, rebuild, measures: asked.join(',') || null, execution: queue ? 'task' : 'inline' });
      if (queue) return run_id; // a task claims it; nothing runs in this process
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
