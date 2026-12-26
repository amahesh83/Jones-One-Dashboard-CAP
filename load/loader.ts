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
import { createHash } from 'node:crypto';
import { Fenced } from './lock.ts';
import { execSql, selectCount, selectRows, sourceColumns } from './sql.ts';
import { lit, OPTIONAL_COLUMNS, PLANNER_VERSION, PLANS, rawTable, SOURCE_TABLE, type AccountGroups, type Ctx, type Plan, type Slice } from './plan.ts';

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
  /** A canary: load only this company code (and the first month of EKBE), count and check as usual, then discard the load. It is never registered in `Loads`, so nothing can build from it. */
  canaryCompany?: string;
  /** Account groups that mark group companies: their documents get line text too. None listed adds nobody. */
  accountGroups?: AccountGroups;
  /** The cost element group set the project report groups by, set in the deployment (`jod.load.costGroups`), never in the code. The load itself does not use it. */
  costGroups?: { set?: string; subclass?: string };
  /** Called with the new load id before anything is written to RAW, so the caller can record it and clean up after a crash. */
  onStart?: (load_id: string) => Promise<void>;
  /** Checked before every slice; true stops the load (the run lost its lock to another process). */
  shouldStop?: () => boolean;
  /** Runs first inside every slice's transaction; throws Fenced when the run no longer holds the lock, so a slice of a displaced run can never commit. */
  fence?: (tx: any) => Promise<void>;
  /** Carry on this unfinished load (same year, client, source and plan, started less than 24 hours ago) instead of starting a new one: tables that finished are kept, the rest are redone. */
  resume?: string;
}

/** A cut-off load can be resumed for this long; after that the start-up cleanup removes it. */
/** What a load plan is called in LoadHeader: the planner version and the table list. A header with another signature is never resumed. */
export const planSignature = (plans: Plan[]): string =>
  createHash('sha256').update(`planner ${PLANNER_VERSION}: ${plans.map((p) => p.table).join(',')}`).digest('hex').slice(0, 16);
export const RESUME_WINDOW_MS = 24 * 3_600_000;

export interface TableResult {
  table: string; slices: number; retries: number; source_rows: number; loaded_rows: number; trimmed_rows: number; seconds: number;
  status: 'ok' | 'failed'; note: string;
}
export interface LoadResult { load_id: string; status: 'complete' | 'failed'; problem: string; tables: TableResult[]; canary?: boolean }

const RELATION = /^"?[A-Za-z_][A-Za-z0-9_$]*"?(\."?[A-Za-z_][A-Za-z0-9_$]*"?)?$/;
const memory = (error: unknown): boolean => /memory/i.test(error instanceof Error ? error.message : String(error));

export function plainRelation(name: string): string {
  if (!RELATION.test(name)) throw new Error('Relation is not a plain name');
  return name;
}

export function relationFor(table: string, relations: Record<string, string> = {}, schema?: string): string {
  if (schema !== undefined && !/^[A-Za-z_][A-Za-z0-9_$]*$/.test(schema)) throw new Error('Source schema is not a plain name');
  const sap = SOURCE_TABLE[table] ?? table;
  const name = relations[table] ?? (schema ? `"${schema}"."${sap}"` : `SRC_${sap}`);
  if (!RELATION.test(name)) throw new Error(`Source relation for ${table} is not a plain name`);
  return name;
}

// The column list of a RAW table, from the model, so the source and RAW cannot drift apart unnoticed.
function columns(db: any, table: string): string[] {
  const elements = db.model.definitions[`jod.raw.${table}`]?.elements;
  if (!elements) throw new Error(`RAW has no table ${table}`);
  return Object.keys(elements).filter((name) => name !== 'load_id' && name !== 'source');
}

// Every RAW column must exist on the source relation before any table loads, so a wrong db/raw.cds column
// fails once with every bad table and missing name before any INSERT reaches SAP.
async function missingSourceColumns(db: any, from: string, expected: string[]): Promise<string[]> {
  const found = await sourceColumns(db, from, expected);
  const have = new Set(found.map((name) => name.toLowerCase()));
  return expected.filter((name) => !have.has(name.toLowerCase()));
}

// The configured codes as SAP holds them. A wrong entry stops the load before anything is read.
function accountGroups(given: AccountGroups = {}): Required<AccountGroups> {
  const codes = (list: unknown = []): string[] => {
    if (!Array.isArray(list) || !list.every((code) => typeof code === 'string' && /^[A-Za-z0-9]{1,4}$/.test(code.trim()))) {
      throw new Error('Account groups are lists of codes of up to four letters or digits');
    }
    return [...new Set(list.map((code: string) => code.trim().toUpperCase()))];
  };
  return { supplier: codes(given.supplier), customer: codes(given.customer) };
}

const columnCheckFailed =(bad: { table: string; missing: string[] }[]): string =>
  `Column check failed - fix db/raw.cds before loading:\n${bad
    .slice().sort((a, b) => (a.table < b.table ? -1 : a.table > b.table ? 1 : 0))
    .map(({ table, missing }) => `  ${table}: ${missing.join(', ')}`).join('\n')}`;

async function runSlice(db: any, ctx: Ctx, plan: Plan, slice: Slice, o: Required<Pick<LoadOptions, 'source'>> & LoadOptions,
  absent: string[] = []) { // optional columns the source does not have
  const all = columns(db, plan.table);
  const cols = all.join(', ');
  const values = all.map((name) => (absent.includes(name) ? 'NULL' : name)).join(', ');
  const raw = rawTable(plan.table);
  const from = relationFor(plan.table, o.relations, o.schema);
  return db.tx(async (tx: any) => {
    await o.fence?.(tx);
    await execSql(tx, `INSERT INTO ${raw} (load_id, source, ${cols}) SELECT '${ctx.load_id}', '${o.source}', ${values} FROM ${from} WHERE ${slice.where}`);
    const loaded = await selectCount(tx, `SELECT COUNT(*) AS n FROM ${raw} WHERE load_id = '${ctx.load_id}' AND (${slice.where})`);
    const sourceRows = await selectCount(tx, `SELECT COUNT(*) AS n FROM ${from} WHERE ${slice.where}`);
    if (sourceRows !== loaded) throw new Error(`Count differs for ${plan.table} (${slice.label}): source ${sourceRows}, loaded ${loaded}`);
    let trimmed = 0;
    if (plan.keep) {
      await execSql(tx, `DELETE FROM ${raw} WHERE load_id = '${ctx.load_id}' AND (${slice.where}) AND NOT (${plan.keep(ctx)})`);
      trimmed = loaded - await selectCount(tx, `SELECT COUNT(*) AS n FROM ${raw} WHERE load_id = '${ctx.load_id}' AND (${slice.where})`);
    }
    return { sourceRows, trimmed };
  });
}

/** Removes every RAW row of a load that did not finish. Safe to call twice. */
export async function discardLoad(db: any, load_id: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/.test(load_id)) throw new Error('Not a load id');
  for (const name of Object.keys(db.model.definitions)) {
    if (!name.startsWith('jod.raw.') || name === 'jod.raw.Loads' || db.model.definitions[name].kind !== 'entity') continue;
    await execSql(db, `DELETE FROM ${name.replaceAll('.', '_')} WHERE load_id = '${load_id}'`);
  }
  await execSql(db, `DELETE FROM jod_raw_Loads WHERE load_id = '${load_id}'`);
}

export async function loadFromSource(db: any, options: LoadOptions = {}): Promise<LoadResult> {
  const { INSERT, UPSERT, UPDATE } = (cds as any).ql;
  const year = options.year ?? '2025';
  const client = options.client ?? '300';
  const source = options.source ?? 'qas-extract';
  if (!/^\d{4}$/.test(year) || !/^\d{3}$/.test(client)) throw new Error('Year is four digits and client is three');
  if (!/^[a-z][a-z0-9-]{1,19}$/.test(source) || source === 'synthetic') throw new Error('A real load needs its own source label, never synthetic');
  if (options.countCheck !== undefined && options.countCheck !== true) throw new Error('The count check cannot be switched off');
  if (options.canaryCompany !== undefined && (!/^[A-Za-z0-9]{1,4}$/.test(options.canaryCompany) || options.resume)) throw new Error('A canary names one company code (letters and digits) and cannot resume');
  const groups = accountGroups(options.accountGroups);
  const attempts = options.attempts ?? 2;
  const plans = options.plans ?? PLANS;
  const signature = planSignature(plans);
  // A canary's header can never match a real plan, so a canary that is cut off (crash, lock lost) is never resumed and is removed at start-up.
  const header_plan = options.canaryCompany ? `canary-${signature.slice(0, 9)}` : signature;
  const lastPlan = new Map<string, number>(plans.map((p, i) => [p.table, i]));
  const finished = new Map<string, any>();   // tables a resumed load already has, from their log rows
  let seq = 0;
  let load_id: string = randomUUID();
  if (options.resume) {
    load_id = options.resume;
    seq = await prepareResume(db, load_id, { year, client, source, plan: signature }, plans, finished);
  } else {
    await db.run(INSERT.into('jod.load.LoadHeader').entries({ load_id, year, client, source, plan: header_plan, started_at: new Date().toISOString(), state: 'loading' }));
  }
  const ctx: Ctx = {
    load_id, client, year, listSize: options.listSize ?? 200, windowDays: options.windowDays ?? 7, company: options.canaryCompany,
    accountGroups: groups,
    // The planner reads columns it aliased in lower case (k0, k, g, v). HANA answers a plain SQL string with upper-case names, so
    // the keys are lower-cased here; without it every slice was keyed on the text "undefined" and loaded nothing.
    read: (sql, columns) => selectRows(db, sql, columns),
  };
  await options.onStart?.(load_id);
  const tables = new Map<string, TableResult & { started: Date; finished: Date }>();
  let problem = '';
  let fenced = false;
  let unexpected: unknown;
  // One log row per table, written (and updated by a table's later plans) as soon as the table is done, so a run that
  // is still going, or that was killed, shows how far it got. A failed load keeps its rows as evidence.
  const logTable = async ({ started, finished, ...t }: TableResult & { started: Date; finished: Date }, complete: boolean) => {
    t.seconds = Math.round((finished.getTime() - started.getTime()) / 100) / 10;
    await db.run(UPSERT.into('jod.load.LoadLog').entries({
      load_id, table_name: t.table, started_at: started.toISOString(), finished_at: finished.toISOString(), seconds: t.seconds,
      slices: t.slices, retries: t.retries, source_rows: t.source_rows, loaded_rows: t.loaded_rows, trimmed_rows: t.trimmed_rows,
      status: t.status, note: t.note.slice(0, 500), complete,
    }));
  };

  const empty = (table: string, status: 'ok' | 'failed', note: string) => ({ table, slices: 0, retries: 0, source_rows: 0,
    loaded_rows: 0, trimmed_rows: 0, seconds: 0, status, note, started: new Date(), finished: new Date() });
  // A refusal before anything is copied: it is logged under the table it is about.
  const refuse = async (table: string, why: string) => {
    problem = why;
    const t = empty(table, 'failed', why.slice(0, 500));
    tables.set(table, t);
    await logTable(t, false);
  };

  try {
    const bad: { table: string; missing: string[] }[] = [];
    const absent = new Map<string, string[]>(); // optional columns the source does not have
    for (const table of new Set(plans.map((p) => p.table))) {
      try {
        const missing = await missingSourceColumns(db, relationFor(table, options.relations, options.schema), columns(db, table));
        const required = missing.filter((name) => !OPTIONAL_COLUMNS[table]?.includes(name));
        if (required.length) bad.push({ table, missing: required });
        else if (missing.length) absent.set(table, missing);
      } catch (error) {
        const reason = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').slice(0, 500);
        bad.push({ table, missing: [reason] });
      }
    }
    // Every table is checked before the first one is copied, so a wrong name costs nothing.
    if (bad.length) await refuse(bad[0].table, columnCheckFailed(bad));
    for (const plan of plans.filter((p) => p.nonEmpty)) {
      if (problem) break;
      const from = relationFor(plan.table, options.relations, options.schema);
      let rows = 0;
      for (const slice of await plan.slices(ctx)) rows += await selectCount(db, `SELECT COUNT(*) AS n FROM ${from} WHERE ${slice.where}`);
      if (!rows) await refuse(plan.table, `${plan.table}: the source has no rows, and no report can do without this table`);
    }
    for (const [index, plan] of plans.entries()) {
      if (problem) break;
      const kept = finished.get(plan.table);
      if (kept) {
        // A table the interrupted attempt had finished: kept as it is, its log row stays.
        if (!tables.has(plan.table)) tables.set(plan.table, { table: plan.table, slices: kept.slices, retries: kept.retries, source_rows: kept.source_rows, loaded_rows: kept.loaded_rows,
          trimmed_rows: kept.trimmed_rows, seconds: Number(kept.seconds), status: 'ok', note: 'kept from the interrupted attempt', started: new Date(kept.started_at), finished: new Date(kept.finished_at) });
        continue;
      }
      const without = absent.get(plan.table) ?? [];
      const noted = without.length ? `not on the source, loaded empty: ${without.join(', ')}` : '';
      const t = tables.get(plan.table) ?? empty(plan.table, 'ok', noted);
      tables.set(plan.table, t);
      try {
        const queue = [...await plan.slices(ctx)];
        for (let slice = queue.shift(); slice && !problem; slice = queue.shift()) {
          if (options.shouldStop?.()) throw new Fenced();
          for (let tries = 1; ; tries++) {
            try {
              const began = Date.now();
              runContext.set({ phase: 'loading', table: plan.table, slice: String(slice.label).slice(0, 100) });  // what a crash line will say
              const done = await runSlice(db, ctx, plan, slice, { ...options, source }, without);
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
              if (error instanceof Fenced) throw error;
              if (memory(error) && slice.split) {
                const smaller = await slice.split();
                t.note = [noted, `cut ${slice.label} into ${smaller.length}`].filter(Boolean).join('; ');
                queue.unshift(...smaller);
                break;
              }
              t.retries += 1;
              if (tries >= attempts) throw error;
            }
          }
        }
      } catch (error) {
        fenced ||= error instanceof Fenced;
        problem = `${plan.table}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500);
        t.status = 'failed'; t.note = problem;
      }
      // The plans of one table are contiguous, so the last one to end sets the table's finish time.
      t.finished = new Date();
      t.loaded_rows = await selectCount(db, `SELECT COUNT(*) AS n FROM ${rawTable(t.table)} WHERE load_id = '${load_id}'`);
      const needs = plans.find((p) => p.table === plan.table && p.needs)?.needs;
      if (!problem && needs && lastPlan.get(plan.table) === index && t.loaded_rows === 0
        && await selectCount(db, `SELECT COUNT(*) AS n FROM ${rawTable(needs)} WHERE load_id = '${load_id}'`) > 0) {
        problem = `${plan.table}: loaded no rows although ${needs} has rows (the slices matched nothing)`;
        t.status = 'failed'; t.note = problem;
      }
      await logTable(t, !problem && lastPlan.get(plan.table) === index);
      if (!problem && options.canaryCompany && plan.table === 'T001' && lastPlan.get('T001') === index
        && await selectCount(db, `SELECT COUNT(*) AS n FROM ${rawTable('T001')} WHERE load_id = '${load_id}' AND BUKRS = ${lit(options.canaryCompany)}`) === 0) {
        problem = `Canary company ${options.canaryCompany} is not in T001 of client ${client}`;   // stops at once, before the big tables
      }
    }
  } catch (error) {
    problem ||= `Load stopped: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500);
    unexpected = error;
  }
  const results: TableResult[] = [...tables.values()].map(({ started, finished, ...t }) => ({ ...t, seconds: Math.round((finished.getTime() - started.getTime()) / 100) / 10 }));
  if (problem) {
    // A displaced run (its lock was taken over) leaves its rows: the process that took over may be resuming this very load.
    if (!fenced) {
      await discardLoad(db, load_id);
      await db.run(UPDATE('jod.load.LoadHeader').set({ state: 'discarded' }).where({ load_id }));
    }
    if (unexpected && !fenced) throw unexpected;
    return { load_id, status: 'failed', problem, tables: results };
  }
  if (options.canaryCompany) {
    // The rows go: no Loads row, so no build can use them.
    await discardLoad(db, load_id);
    await db.run(UPDATE('jod.load.LoadHeader').set({ state: 'discarded' }).where({ load_id }));
    return { load_id, status: 'complete', problem: '', tables: results, canary: true };
  }
  // The finish is ONE transaction, fenced and guarded (release gate B1). Header `complete` and the Loads row appear together or not at all,
  // so the cleanup can never see a load that is "complete" with no Loads row and take its RAW rows. Two things can still beat us to it:
  //  - the run lost its lock (fence throws Fenced): the load stays `loading` with its rows, for the process that took over;
  //  - the cleanup claimed the load first (header no longer `loading`): the claim wins, we must not turn it back into complete.
  try {
    await db.tx(async (tx: any) => {
      await options.fence?.(tx);
      const claimed = await tx.run(UPDATE('jod.load.LoadHeader').set({ state: 'complete' }).where({ load_id, state: 'loading' }));
      if (!claimed) throw new Discarded();
      await tx.run(INSERT.into('jod.raw.Loads').entries({ load_id, source, client, loaded_at: new Date().toISOString() }));
    });
  } catch (error) {
    if (error instanceof Fenced) return { load_id, status: 'failed', problem: error.message, tables: results };
    if (error instanceof Discarded) return { load_id, status: 'failed', problem: error.message, tables: results };
    throw error;
  }
  return { load_id, status: 'complete', problem: '', tables: results };
}

/** The cleanup claimed this load (header no longer `loading`) before it could be marked complete; its rows are gone or going. */
class Discarded extends Error {
  constructor() { super('Load stopped: the clean-up of unfinished loads removed it before it was marked complete'); this.name = 'Discarded'; }
}

/** The unfinished load a resume would carry on, or null: newest `loading` header of this year, client and source, inside the window, whose run is not still running. */
export async function findResumable(db: any, where: { year: string; client: string; source: string }, plans: Plan[] = PLANS, now = Date.now()): Promise<string | null> {
  const { SELECT } = (cds as any).ql;
  // Only a load made by this planner version and table list: one cut off by an older planner may hold slices that were never right.
  const headers: any[] = await db.run(SELECT.from('jod.load.LoadHeader').where({ ...where, plan: planSignature(plans), state: 'loading' }).orderBy('started_at desc'));
  for (const header of headers) {
    if (now - new Date(header.started_at).getTime() > RESUME_WINDOW_MS) continue;
    const running = await db.run(SELECT.from('jod.load.Runs').columns('run_id').where({ loading_id: header.load_id, status: 'running' }));
    const [done] = await db.run(SELECT.from('jod.raw.Loads').columns('load_id').where({ load_id: header.load_id }));
    if (!running.length && !done) return header.load_id;
  }
  return null;
}

/**
 * The newest complete load of this year, client and source made by this planner version and table list, or null. A rebuild reuses
 * it instead of reading the source again. A load from an older planner is not used: it may hold slices that were never right.
 */
export async function findCompleteLoad(db: any, where: { year: string; client: string; source: string }, plans: Plan[] = PLANS): Promise<string | null> {
  const { SELECT } = (cds as any).ql;
  const headers: any[] = await db.run(SELECT.from('jod.load.LoadHeader').where({ ...where, plan: planSignature(plans), state: 'complete' }).orderBy('started_at desc'));
  for (const header of headers) {
    const [done] = await db.run(SELECT.from('jod.raw.Loads').columns('load_id').where({ load_id: header.load_id }));
    if (done) return header.load_id;
  }
  return null;
}

// Checks that `load_id` may be resumed with these settings and gets it ready: keeps the tables whose log row says complete, removes
// everything else the attempt wrote (RAW rows, log rows, progress rows of the other tables), so a crash between a table's last commit
// and its log row can never leave rows twice. Returns the last progress sequence number.
async function prepareResume(db: any, load_id: string, now: { year: string; client: string; source: string; plan: string }, plans: Plan[], finished: Map<string, any>): Promise<number> {
  const { SELECT, DELETE } = (cds as any).ql;
  if (!/^[0-9a-f-]{36}$/.test(load_id)) throw new Error('Not a load id');
  const [header] = await db.run(SELECT.from('jod.load.LoadHeader').where({ load_id }));
  if (!header || header.state !== 'loading') throw new Error('Cannot resume: that load is not an unfinished one');
  if (header.year !== now.year || header.client !== now.client || header.source !== now.source || header.plan !== now.plan) {
    throw new Error('Cannot resume: the year, client, source or load plan differs from the interrupted attempt');
  }
  if (Date.now() - new Date(header.started_at).getTime() > RESUME_WINDOW_MS) throw new Error('Cannot resume: the interrupted attempt is older than 24 hours');
  if ((await db.run(SELECT.from('jod.raw.Loads').columns('load_id').where({ load_id }))).length) throw new Error('Cannot resume: that load already finished');
  const logged: any[] = await db.run(SELECT.from('jod.load.LoadLog').where({ load_id }));
  for (const row of logged) if (row.complete === true) finished.set(row.table_name, row);
  for (const table of new Set(plans.map((p) => p.table))) {
    if (!finished.has(table)) await execSql(db, `DELETE FROM ${rawTable(table)} WHERE load_id = '${load_id}'`);
  }
  const keep = [...finished.keys()];
  const other = (column: string) => (keep.length ? { load_id, [column]: { 'not in': keep } } : { load_id });
  await db.run(DELETE.from('jod.load.LoadLog').where(other('table_name')));
  await db.run(DELETE.from('jod.load.LoadProgress').where(other('table_name')));
  const rest: any[] = await db.run(SELECT.from('jod.load.LoadProgress').columns('seq').where({ load_id }));
  return rest.reduce((max, r) => Math.max(max, r.seq), 0);
}
