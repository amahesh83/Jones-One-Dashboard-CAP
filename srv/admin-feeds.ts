// What the load tables hold (plan step 7.9, server part). Only counts and times are read; the raw rows stay where
// they are. A table is "loaded" when the newest load that has rows of it is a real one, and "synthetic only" when
// that load is synthetic. Nothing is said about a table being allowed, verified or planned: those are decisions, not facts here.
import cds from '@sap/cds';
import { refuse } from './scope.ts';

export interface Feed {
  table: string; sap_name: string; status: 'loaded' | 'synthetic only' | 'not loaded'; loads: number;
  last_load_id: string | null; last_source: string | null; last_loaded_at: string | null;
  rows_in_last_load: number | null; last_good_at: string | null;
}

// The RAW tables that hold SAP rows by load: every `jod.raw` entity with a load id and a source, except Loads itself.
export function rawTables(): string[] {
  const defs = (cds as any).model.definitions;
  return Object.keys(defs)
    .filter((name) => name.startsWith('jod.raw.') && name !== 'jod.raw.Loads' && defs[name].kind === 'entity' && defs[name].elements?.load_id && defs[name].elements?.source)
    .map((name) => name.slice('jod.raw.'.length)).sort();
}

// The app stores /SAPPCE/TDPC01 as SAPPCE_TDPC01 (a slash cannot be in a table name).
export const sapName = (table: string): string => (table.startsWith('SAPPCE_') ? `/SAPPCE/${table.slice(7)}` : table);

async function context(db: any) {
  const { SELECT } = (cds as any).ql;
  const [loads, versions]: any[][] = await Promise.all([
    db.run(SELECT.from('jod.raw.Loads')),
    db.run(SELECT.from('jod.mart.Versions').columns('load_id').where({ status: 'checked' })),
  ]);
  return {
    loads: new Map<string, any>(loads.map((load) => [load.load_id, load])),
    good: new Set<string>(versions.map((version) => version.load_id)),
  };
}

async function describe(db: any, table: string, known: Awaited<ReturnType<typeof context>>): Promise<Feed> {
  const counts: Array<{ load_id: string; n: number }> = await (db.run as any)(
    (cds as any).ql.SELECT.from(`jod.raw.${table}`).columns('load_id', 'count(*) as n').groupBy('load_id'));
  const held = counts.filter((c) => known.loads.has(c.load_id))
    .map((c) => ({ ...known.loads.get(c.load_id), n: Number(c.n) }))
    .sort((a, b) => (a.loaded_at < b.loaded_at ? 1 : a.loaded_at > b.loaded_at ? -1 : 0));
  const [last] = held;
  const good = held.find((load) => known.good.has(load.load_id));
  return {
    table, sap_name: sapName(table),
    status: !last ? 'not loaded' : last.source === 'synthetic' ? 'synthetic only' : 'loaded',
    loads: held.length,
    last_load_id: last?.load_id ?? null, last_source: last?.source ?? null, last_loaded_at: last?.loaded_at ?? null,
    rows_in_last_load: last?.n ?? null, last_good_at: good?.loaded_at ?? null,
  };
}

export async function feedsOf(db: any): Promise<Feed[]> {
  const known = await context(db);
  return Promise.all(rawTables().map((table) => describe(db, table, known)));
}

export async function feedOf(db: any, table: unknown): Promise<Feed> {
  if (typeof table !== 'string' || !rawTables().includes(table)) return refuse(404, 'The app does not hold this table', 'UnknownTable');
  return describe(db, table, await context(db));
}
