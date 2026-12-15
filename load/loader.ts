// The app loader (build plan 3.2): copies one fiscal year from the source into RAW, inside HANA, slice by slice.
//
// The source is a set of relations in the app's own HDI container, one per SAP table (`SRC_<TABLE>`; docs/loader-3-2.md).
// Each slice is one INSERT ... SELECT with a literal filter, so the filter runs in SAP and the rows never pass through
// Node. After each slice the loader counts the source with the same filter and compares. A failed slice retries once,
// a slice the agent could not hold (out of memory) is cut smaller, and any failure that remains removes the whole load.
// A `jod.raw.Loads` row is written only at the very end, so a load that did not finish can never be built or staged.
import { randomUUID } from 'node:crypto';
import cds from '@sap/cds';
import { logEvent, memoryMb, runContext } from './events.ts';
import { PLANS, rawTable, type Ctx, type Plan, type Slice } from './plan.ts';

export interface LoadOptions {
  year?: string;
  client?: string;
  /** Provenance label stored in `Loads.source` and every RAW row, e.g. `qas-extract`. Never `synthetic`. */
  source?: string;
  /** Source relation per RAW table; the default is `SRC_<TABLE>`. */
  relations?: Record<string, string>;
  /** Reads `"<schema>"."<TABLE>"` instead, for a copy in another schema (the throwaway pilot, `JOD_PILOT`). `relations` wins. */
  schema?: string;
  /** Tries per slice (a try that ran out of memory cuts the slice instead of counting). */
  attempts?: number;
  listSize?: number;
  windowDays?: number;
  /** Compare every slice with the source's own count for the same filter. On by default; a run may not switch it off. */
  countCheck?: true;
  plans?: Plan[];
  /** Called with the new load id before anything is written to RAW, so the caller can record it and clean up after a crash. */
  onStart?: (load_id: string) => Promise<void>;
  /** Checked before every slice; true stops the load (the run lost its lock to another process). */
  shouldStop?: () => boolean;
}

export interface TableResult {
  table: string; slices: number; retries: number; source_rows: number; loaded_rows: number; trimmed_rows: number; seconds: number;
  status: 'ok' | 'failed'; note: string;
}
export interface LoadResult { load_id: string; status: 'complete' | 'failed'; problem: string; tables: TableResult[] }

const RELATION = /^"?[A-Za-z_][A-Za-z0-9_$]*"?(\."?[A-Za-z_][A-Za-z0-9_$]*"?)?$/;
const memory = (error: unknown): boolean => /memory/i.test(error instanceof Error ? error.message : String(error));
const count = (rows: Record<string, unknown>[]): number => Number(Object.values(rows[0] ?? { n: 0 })[0]);

export function plainRelation(name: string): string {
  if (!RELATION.test(name)) throw new Error('Relation is not a plain name');
  return name;
}

export function relationFor(table: string, relations: Record<string, string> = {}, schema?: string): string {
  if (schema !== undefined && !/^[A-Za-z_][A-Za-z0-9_$]*$/.test(schema)) throw new Error('Source schema is not a plain name');
  const name = relations[table] ?? (schema ? `"${schema}"."${table}"` : `SRC_${table}`);
  if (!RELATION.test(name)) throw new Error(`Source relation for ${table} is not a plain name`);
  return name;
}

// The column list of a RAW table, from the model, so the source and RAW cannot drift apart unnoticed.
function columns(db: any, table: string): string[] {
  const elements = db.model.definitions[`jod.raw.${table}`]?.elements;
  if (!elements) throw new Error(`RAW has no table ${table}`);
  return Object.keys(elements).filter((name) => name !== 'load_id' && name !== 'source');
}

async function runSlice(db: any, ctx: Ctx, plan: Plan, slice: Slice, o: Required<Pick<LoadOptions, 'source'>> & LoadOptions) {
  const cols = columns(db, plan.table).join(', ');
  const raw = rawTable(plan.table);
  const from = relationFor(plan.table, o.relations, o.schema);
  return db.tx(async (tx: any) => {
    await tx.run(`INSERT INTO ${raw} (load_id, source, ${cols}) SELECT '${ctx.load_id}', '${o.source}', ${cols} FROM ${from} WHERE ${slice.where}`);
    const loaded = count(await tx.run(`SELECT COUNT(*) AS n FROM ${raw} WHERE load_id = '${ctx.load_id}' AND (${slice.where})`));
    const sourceRows = count(await tx.run(`SELECT COUNT(*) AS n FROM ${from} WHERE ${slice.where}`));
    if (sourceRows !== loaded) throw new Error(`Count differs for ${plan.table} (${slice.label}): source ${sourceRows}, loaded ${loaded}`);
    let trimmed = 0;
    if (plan.keep) {
      await tx.run(`DELETE FROM ${raw} WHERE load_id = '${ctx.load_id}' AND (${slice.where}) AND NOT (${plan.keep(ctx)})`);
      trimmed = loaded - count(await tx.run(`SELECT COUNT(*) AS n FROM ${raw} WHERE load_id = '${ctx.load_id}' AND (${slice.where})`));
    }
    return { sourceRows, trimmed };
  });
}

/** Removes every RAW row of a load that did not finish. Safe to call twice. */
export async function discardLoad(db: any, load_id: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/.test(load_id)) throw new Error('Not a load id');
  for (const name of Object.keys(db.model.definitions)) {
    if (!name.startsWith('jod.raw.') || name === 'jod.raw.Loads' || db.model.definitions[name].kind !== 'entity') continue;
    await db.run(`DELETE FROM ${name.replaceAll('.', '_')} WHERE load_id = '${load_id}'`);
  }
  await db.run(`DELETE FROM jod_raw_Loads WHERE load_id = '${load_id}'`);
}

export async function loadFromSource(db: any, options: LoadOptions = {}): Promise<LoadResult> {
  const { INSERT, UPSERT } = (cds as any).ql;
  const year = options.year ?? '2025';
  const client = options.client ?? '300';
  const source = options.source ?? 'qas-extract';
  if (!/^\d{4}$/.test(year) || !/^\d{3}$/.test(client)) throw new Error('Year is four digits and client is three');
  if (!/^[a-z][a-z0-9-]{1,19}$/.test(source) || source === 'synthetic') throw new Error('A real load needs its own source label, never synthetic');
  if (options.countCheck !== undefined && options.countCheck !== true) throw new Error('The count check cannot be switched off');
  const attempts = options.attempts ?? 2;
  const load_id = randomUUID();
  const ctx: Ctx = {
    load_id, client, year, listSize: options.listSize ?? 200, windowDays: options.windowDays ?? 7,
    read: (sql) => db.run(sql),
  };
  await options.onStart?.(load_id);
  const tables = new Map<string, TableResult & { started: Date; finished: Date }>();
  let seq = 0;
  let problem = '';
  let unexpected: unknown;
  // One log row per table, written (and updated by a table's later plans) as soon as the table is done, so a run that
  // is still going, or that was killed, shows how far it got. A failed load keeps its rows as evidence.
  const logTable = async ({ started, finished, ...t }: TableResult & { started: Date; finished: Date }) => {
    t.seconds = Math.round((finished.getTime() - started.getTime()) / 100) / 10;
    await db.run(UPSERT.into('jod.load.LoadLog').entries({
      load_id, table_name: t.table, started_at: started.toISOString(), finished_at: finished.toISOString(), seconds: t.seconds,
      slices: t.slices, retries: t.retries, source_rows: t.source_rows, loaded_rows: t.loaded_rows, trimmed_rows: t.trimmed_rows,
      status: t.status, note: t.note.slice(0, 500),
    }));
  };

  try {
    for (const plan of options.plans ?? PLANS) {
      if (problem) break;
      const t = tables.get(plan.table) ?? { table: plan.table, slices: 0, retries: 0, source_rows: 0, loaded_rows: 0, trimmed_rows: 0, seconds: 0, status: 'ok' as const, note: '', started: new Date(), finished: new Date() };
      tables.set(plan.table, t);
      try {
        const queue = [...await plan.slices(ctx)];
        for (let slice = queue.shift(); slice && !problem; slice = queue.shift()) {
          if (options.shouldStop?.()) throw new Error('Stopped: another process took over the run lock');
          for (let tries = 1; ; tries++) {
            try {
              const began = Date.now();
              runContext.set({ phase: 'loading', table: plan.table, slice: String(slice.label).slice(0, 100) });  // what a crash line will say
              const done = await runSlice(db, ctx, plan, slice, { ...options, source });
              t.slices += 1; t.source_rows += done.sourceRows; t.trimmed_rows += done.trimmed;
              const mem = memoryMb();
              // One row per finished slice, committed at once: what a killed run leaves behind, and what shows a running one's progress.
              // Best effort: a failed progress write must not fail a load that is otherwise fine.
              await db.run(INSERT.into('jod.load.LoadProgress').entries({
                load_id, seq: seq += 1, table_name: plan.table, slice_label: String(slice.label).slice(0, 100),
                loaded_rows: done.sourceRows - done.trimmed, seconds: Math.round((Date.now() - began) / 100) / 10, rss_mb: mem.rss_mb, finished_at: new Date().toISOString(),
              })).catch((e: unknown) => (cds as any).log('load').warn('Progress row not written', e));
              logEvent('run.slice', { load_id, table: plan.table, slice: String(slice.label).slice(0, 100), seq, loaded_rows: done.sourceRows - done.trimmed, seconds: Math.round((Date.now() - began) / 100) / 10, ...mem });
              break;
            } catch (error) {
              if (memory(error) && slice.split) {
                const smaller = await slice.split();
                t.note = `cut ${slice.label} into ${smaller.length}`;
                queue.unshift(...smaller);
                break;
              }
              t.retries += 1;
              if (tries >= attempts) throw error;
            }
          }
        }
      } catch (error) {
        problem = `${plan.table}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500);
        t.status = 'failed'; t.note = problem;
      }
      // The plans of one table are contiguous, so the last one to end sets the table's finish time.
      t.finished = new Date();
      t.loaded_rows = count(await db.run(`SELECT COUNT(*) AS n FROM ${rawTable(t.table)} WHERE load_id = '${load_id}'`));
      await logTable(t);
    }
  } catch (error) {
    problem ||= `Load stopped: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500);
    unexpected = error;
  }
  const results: TableResult[] = [...tables.values()].map(({ started, finished, ...t }) => ({ ...t, seconds: Math.round((finished.getTime() - started.getTime()) / 100) / 10 }));
  if (problem) {
    await discardLoad(db, load_id);
    if (unexpected) throw unexpected;
    return { load_id, status: 'failed', problem, tables: results };
  }
  await db.run(INSERT.into('jod.raw.Loads').entries({ load_id, source, client, loaded_at: new Date().toISOString() }));
  return { load_id, status: 'complete', problem: '', tables: results };
}
