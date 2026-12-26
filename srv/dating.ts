// AUD-08: the four facts that date a measure's figures, for the caller's own companies: which date the measure goes
// by, what that date covers (or the as-of day), when the version was published and where its load came from.
// Measures may go live from different loads. That is allowed, and here it is said rather than hidden.
import cds from '@sap/cds';
import { activeVersion } from './publish.ts';
import { liveVersion } from './summary.ts';

interface Basis {
  basis: string;                  // which date of the record the figures go by
  entity?: string;                // the rows that carry it, keyed by load and company
  from?: string; to?: string;     // columns whose lowest and highest value are the coverage
  asOf?: string;                  // the column holding the as-of day of a snapshot
}

const NOT_STORED = 'no date is stored with this measure';

export const DATING: Record<string, Basis> = {
  invoiced: { basis: 'posting date', entity: 'jod.core.InvoiceLines', from: 'posting_date', to: 'posting_date' },
  paid: { basis: 'payment month', entity: 'jod.core.PaidLines', from: 'month', to: 'month' },
  committed: { basis: 'order date', entity: 'jod.core.CommittedLines', from: 'document_date', to: 'document_date' },
  received: { basis: 'posting date', entity: 'jod.core.ReceivedEvents', from: 'posting_date', to: 'posting_date' },
  'po-counts': { basis: 'order date', entity: 'jod.core.PoCountCoverage', from: 'date_from', to: 'date_to' },
  people: { basis: 'document date', entity: 'jod.core.PeopleCoverage', from: 'date_from', to: 'date_to' },
  'down-payment-chains': { basis: 'certified period', entity: 'jod.core.DpcCoverage', from: 'period_from', to: 'period_through' },
  'commitment-ageing': { basis: 'as-of date', entity: 'jod.core.CommitmentAgeingCoverage', asOf: 'business_date' },
  'payables-ageing': { basis: 'as-of date', entity: 'jod.core.PayablesAgeCoverage', asOf: 'as_of' },
  'recoverable-money': { basis: 'as-of date', entity: 'jod.core.RecoverableCoverage', asOf: 'as_of' },
  'fiscal-periods': { basis: 'fiscal period', entity: 'jod.core.FiscalPeriodTotals' },
  'project-costs': { basis: 'fiscal year in SAP', entity: 'jod.core.ProjectCostLines', from: 'fiscal_year', to: 'fiscal_year' },
  'open-commitment': { basis: NOT_STORED },
  'invoice-timing': { basis: NOT_STORED },
  lifecycle: { basis: NOT_STORED },
  'incomplete-origin': { basis: NOT_STORED },
  allocation: { basis: NOT_STORED },
  intercompany: { basis: 'posting date', entity: 'jod.core.IntercompanyLines', from: 'posting_date', to: 'posting_date' },
};

export interface Dating {
  measure: string; version: number; date_basis: string; effective_date: string | null;
  covered_from: string | null; covered_to: string | null;
  published_at: string; loaded_at: string | null; source: string | null;
}

const text = (value: unknown): string | null =>
  value === null || value === undefined ? null : value instanceof Date ? value.toISOString().slice(0, 10) : String(value);

async function range(db: any, spec: Basis, where: Record<string, unknown>) {
  const { SELECT } = (cds as any).ql;
  const none = { effective_date: null, covered_from: null, covered_to: null };
  if (!spec.entity) return none;
  if (spec.from) {
    const [found] = await db.run(SELECT.from(spec.entity)
      .columns(`min(${spec.from}) as first`, `max(${spec.to}) as last`).where(where));
    return { ...none, covered_from: text(found?.first), covered_to: text(found?.last) };
  }
  if (spec.asOf) {
    // Companies of one load share their as-of day; were they ever to differ, the latest is not claimed for all.
    const [found] = await db.run(SELECT.from(spec.entity)
      .columns(`min(${spec.asOf}) as first`, `max(${spec.asOf}) as last`).where(where));
    return found?.first && text(found.first) === text(found.last)
      ? { ...none, effective_date: text(found.first) }
      : { ...none, covered_from: text(found?.first), covered_to: text(found?.last) };
  }
  // A fiscal period is two columns, so the ends are read in their own order. Written YYYY-PP (13 to 16 are special).
  const end = async (direction: string) => {
    const [row] = await db.run(SELECT.from(spec.entity).columns('fiscal_year', 'fiscal_period').where(where)
      .orderBy(`fiscal_year ${direction}`, `fiscal_period ${direction}`).limit(1));
    return row ? `${row.fiscal_year}-${String(row.fiscal_period).padStart(2, '0')}` : null;
  };
  return { ...none, covered_from: await end('asc'), covered_to: await end('desc') };
}

// One row per published measure that holds any of the chosen companies, in the order of DATING.
export async function measureDating(db: any, companies: string[]): Promise<{ mixed_loads: boolean; measures: Dating[] }> {
  const { SELECT } = (cds as any).ql;
  const measures: Dating[] = [];
  const loads = new Set<string>();
  for (const [measure, spec] of Object.entries(DATING)) {
    if (await activeVersion(db, measure) === null) continue;
    let live;
    try {
      live = await liveVersion(db, companies, measure);
    } catch (error: any) {
      if (error?.code === 'SourceNotPublished') continue;
      throw error;
    }
    const [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure }));
    const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id: live.load_id }));
    loads.add(live.load_id);
    measures.push({
      measure, version: live.version, date_basis: spec.basis,
      ...await range(db, spec, { load_id: live.load_id, company_code: { in: live.published } }),
      published_at: active.changed_at, loaded_at: load?.loaded_at ?? null, source: load?.source ?? null,
    });
  }
  return { mixed_loads: loads.size > 1, measures };
}
