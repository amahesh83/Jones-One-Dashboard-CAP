// Where "expected" control totals come from. They must come from outside the loaded rows (srv/publish.ts, stageMeasure):
// totals worked out from RAW would only prove that the copy did not drop rows. This file holds the interface and one
// source that reads a relation someone else fills (SAP's own totals, or the independent test oracle on the shared instance).
// With no source configured nothing can be checked, so nothing is published.
import type { ControlTotal } from '../srv/invoiced.ts';
import { plainRelation } from './loader.ts';

export interface ControlContext { db: any; load_id: string; year: string; client: string }

export interface ControlSource {
  invoiced(c: ControlContext): Promise<ControlTotal[]>;
}

/** No totals: every measure is built and staged as failed ("No control totals from the source"), none goes live. */
export const noControls: ControlSource = { invoiced: async () => [] };

export interface RelationMap {
  /** Relation to read, e.g. `"JOD_TESTREF"."EXP_INVOICED"`. */
  relation: string;
  /** Column names in that relation. `period` may be `YYYYMM` or `YYYY-MM`. Rows of one group are added together. */
  columns: { company_code: string; period: string; basis: string; currency: string; lines: string; total: string };
}

const COLUMN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Reads and groups a relation into control totals for the load's year. Never reads RAW. */
export async function controlsFromRelation(c: ControlContext, map: RelationMap): Promise<ControlTotal[]> {
  const relation = plainRelation(map.relation);
  const cols = map.columns;
  for (const name of Object.values(cols)) if (!COLUMN.test(name)) throw new Error('Control column is not a plain name');
  const rows: Record<string, unknown>[] = await c.db.run(
    `SELECT ${cols.company_code} AS company_code, ${cols.period} AS period, ${cols.basis} AS basis, ${cols.currency} AS currency, ` +
    `CAST(SUM(${cols.lines}) AS NVARCHAR(20)) AS lines, CAST(SUM(${cols.total}) AS NVARCHAR(40)) AS total FROM ${relation} ` +
    `WHERE ${cols.period} LIKE '${/^\d{4}$/.test(c.year) ? c.year : 'x'}%' ` +
    `GROUP BY ${cols.company_code}, ${cols.period}, ${cols.basis}, ${cols.currency} ORDER BY 1, 2, 3, 4`);
  return rows.map((r) => {
    const period = String(r.period).replace(/^(\d{4})(\d{2})$/, '$1-$2');
    if (!/^\d{4}-\d{2}$/.test(period)) throw new Error('Control period is not a month');
    if (r.basis !== 'DOCUMENT' && r.basis !== 'LOCAL') throw new Error('Control basis is not DOCUMENT or LOCAL');
    return { company_code: String(r.company_code), period, basis: r.basis, currency: String(r.currency), lines: Number(r.lines), total: String(r.total) };
  });
}

/** The source named in `cds.env.jod.load.controls` (measure to RelationMap); a measure not named has no totals. */
export function configuredControls(settings: Record<string, RelationMap> | undefined): ControlSource {
  return {
    invoiced: async (c) => (settings?.invoiced ? controlsFromRelation(c, settings.invoiced) : []),
  };
}
