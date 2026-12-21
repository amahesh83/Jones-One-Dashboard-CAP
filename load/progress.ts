// What a running run shows an admin: which phase, how far the load is, and a rough time left.
// The load is the long part (about 40 minutes on the first full run); a measure build after it is a few minutes.
import cds from '@sap/cds';
import { PLANS } from './plan.ts';

export interface Progress {
  phase: 'loading' | 'building' | 'done';
  percent: number | null;          // 0-99 while running, 100 when done; load phase only
  eta_seconds: number | null;      // rough, from the pace so far
  basis: 'previous-load' | 'tables' | null;   // what percent is measured against
  rows_loaded: number;
  tables_done: number;
  tables_total: number;
  last_table: string | null;
  last_slice: string | null;
  last_at: string | null;
}

/** No time-left figure until this many slices are done: the first ones (small tables) say nothing about the big ones. */
export const ETA_AFTER_SLICES = 5;

const TABLES_TOTAL = new Set(PLANS.map((p) => p.table)).size;

/**
 * Percent of a running load. With an earlier finished load, it is rows so far over that load's rows (the best size guess:
 * big tables count for what they are). With none, it is tables finished over tables planned, which is rough because one table
 * (the ledger lines) is most of the time. Never 100 until the run is over, and the estimate is a guess, so the screen should say "about".
 */
export async function runProgress(db: any, run: any, now = Date.now()): Promise<Progress | null> {
  const { SELECT } = (cds as any).ql;
  if (run.status !== 'running') return null;
  if (run.load_id) return { phase: 'building', percent: null, eta_seconds: null, basis: null, rows_loaded: 0, tables_done: TABLES_TOTAL, tables_total: TABLES_TOTAL, last_table: null, last_slice: null, last_at: null };
  const loading = run.loading_id;
  const slices: any[] = loading ? await db.run(SELECT.from('jod.load.LoadProgress').where({ load_id: loading }).orderBy('seq')) : [];
  const rows = slices.reduce((n, s) => n + (s.loaded_rows ?? 0), 0);
  const tablesDone = new Set<string>((await (loading ? db.run(SELECT.from('jod.load.LoadLog').columns('table_name').where({ load_id: loading })) : [])).map((r: any) => r.table_name)).size;
  const last = slices[slices.length - 1];
  const elapsed = Math.max(1, (now - new Date(run.started_at).getTime()) / 1000);
  // The newest finished load that has log rows is the size guess.
  const [prev] = await db.run(SELECT.from('jod.raw.Loads').columns('load_id').orderBy('loaded_at desc').limit(1));
  const expected = prev ? (await db.run(SELECT.from('jod.load.LoadLog').columns('loaded_rows').where({ load_id: prev.load_id }))).reduce((n: number, r: any) => n + (r.loaded_rows ?? 0), 0) : 0;
  let fraction: number; let basis: Progress['basis'];
  if (expected > 0) { fraction = rows / expected; basis = 'previous-load'; } else { fraction = tablesDone / TABLES_TOTAL; basis = 'tables'; }
  fraction = Math.min(0.99, Math.max(0, fraction));
  return {
    phase: 'loading', percent: Math.floor(fraction * 100), basis,
    eta_seconds: slices.length >= ETA_AFTER_SLICES && fraction > 0.01 ? Math.round(elapsed * (1 - fraction) / fraction) : null,
    rows_loaded: rows, tables_done: tablesDone, tables_total: TABLES_TOTAL,
    last_table: last?.table_name ?? null, last_slice: last?.slice_label ?? null, last_at: last ? new Date(last.finished_at).toISOString() : null,
  };
}
