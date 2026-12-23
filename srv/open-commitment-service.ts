import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { exportRows } from './export.ts';
import { formatAmount } from './invoiced.ts';
import { chosenCompanies } from './scope.ts';
import { loadYearFor } from './problem-values.ts';
import { scopeReads } from './scoped-service.ts';
import { liveVersion } from './summary.ts';

const GROUPS = 'jod.mart.OpenCommitmentGroups';
const money = { type: 'cds.Decimal', precision: 28, scale: 6 };

// The Open Commitment card: headline totals across categories within one company, basis and
// currency from the live version. Stored group amounts are already floored per line and
// return-signed (docs/measures/open-commitment.md), so they are summed as stored, never
// recomputed here. There is no date dimension, so readiness is only ready or no-data and
// covered_from/covered_to are always null.
async function summariseOpenCommitment(db: any, companies: string[]) {
  const { SELECT } = (cds as any).ql;
  const live = await liveVersion(db, companies, 'open-commitment');
  const scope = { version: live.version, company_code: { in: live.published } };
  const groups = await db.run(SELECT.from(GROUPS).where(scope)
    .columns('company_code', 'basis', 'currency',
      { func: 'sum', args: [{ ref: ['open_commitment'] }], as: 'total', cast: money },
      { func: 'sum', args: [{ ref: ['line_count'] }], as: 'lines' })
    .groupBy('company_code', 'basis', 'currency')
    .orderBy('basis', 'company_code', 'currency'));
  const tcurx = await db.run(SELECT.from('jod.raw.TCURX').where({ load_id: live.load_id }));
  const decimals = Object.fromEntries(tcurx.map((r: any) => [r.CURRKEY, Number(r.CURRDEC)]));
  const totals = groups.map((g: any) => ({
    company_code: g.company_code, basis: g.basis, currency: g.currency,
    total: formatAmount(String(g.total ?? '0'), g.currency, decimals), lines: Number(g.lines),
  }));
  return {
    readiness: totals.length ? 'ready' : 'no-data',
    version: live.version, covered_from: null, covered_to: null,
    // Of the load the live version was built from, so a rebuild, a rollback or a changed setting cannot misstate it.
    ledger_year: await loadYearFor(db, live.load_id),
    not_published: live.missing, totals,
  };
}

export default class OpenCommitmentService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'open-commitment', 'Groups');
    (this as any).on('summary', async (req: any) => {
      const db = (cds as any).db;
      const companies = await chosenCompanies(db, req.user.id, req.data.companies);
      const answer = await summariseOpenCommitment(db, companies);
      await recordQuery(db, req.user.id, 'OpenCommitmentService.summary', JSON.stringify(req.data));
      return answer;
    });
    (this as any).on('exportGroups', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'OpenCommitmentService.Groups', this as any));
    return super.init();
  }
}
