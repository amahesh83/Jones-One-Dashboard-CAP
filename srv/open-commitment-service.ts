import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { currencyTotals, eurTotals } from './currency-totals.ts';
import { eurCell, eurFigures, eurGroups } from './eur-figures.ts';
import { checkRateType, eurAsked, eurState, rateType } from './eur-read.ts';
import { exportRows } from './export.ts';
import { formatAmount } from './invoiced.ts';
import { chosenCompanies } from './scope.ts';
import { loadYearFor } from './problem-values.ts';
import { scopeReads } from './scoped-service.ts';
import { keyDateOf } from './open-commitment-eur.ts';
import { checkVersion, liveVersion, type Live } from './summary.ts';

const GROUPS = 'jod.mart.OpenCommitmentGroups';
const money = { type: 'cds.Decimal', precision: 28, scale: 6 };

// The Open Commitment card: headline totals across categories within one company, basis and
// currency from the live version. Stored group amounts are already floored per line and
// return-signed (docs/measures/open-commitment.md), so they are summed as stored, never
// recomputed here. There is no date dimension, so readiness is only ready or no-data and
// covered_from/covered_to are always null.
async function summariseOpenCommitment(db: any, companies: string[], live: Live) {
  const { SELECT } = (cds as any).ql;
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
  return { totals, currency_totals: currencyTotals(totals) };
}

// The same figures in group currency EUR (decision 37), by company.
async function summariseOpenCommitmentEur(db: any, live: Live, expected: unknown) {
  const rate_type = await rateType(db);
  checkRateType(expected, rate_type);
  await eurState(db, 'open-commitment', live.version, rate_type);
  const { rows, note } = await eurFigures(db, {
    view: 'jod.core.OpenCommitmentEurLines', stored: true, measure: 'open-commitment', load_id: live.load_id, rate_type,
    where: { load_id: live.load_id, company_code: { in: live.published } },
  });
  const companies = [...eurGroups(rows, (row) => row.company_code)]
    .map(([company_code, group]) => ({ company_code, ...eurCell(group) }));
  const eur = { ...note, date_rule: 'rate at key date', ...eurCell(rows), companies };
  return { totals: companies.map((row) => ({ basis: 'EUR', currency: 'EUR', ...row })), currency_totals: eurTotals(eur), eur };
}

async function summary(db: any, companies: string[], data: any) {
  const live = await liveVersion(db, companies, 'open-commitment');
  checkVersion(live, data.expected_version);
  const figures = eurAsked(data.currency_view) ? await summariseOpenCommitmentEur(db, live, data.expected_rate_type)
    : await summariseOpenCommitment(db, companies, live);
  // Of the load the live version was built from, so a rebuild, a rollback or a changed setting cannot misstate it.
  const ledger_year = await loadYearFor(db, live.load_id);
  return {
    readiness: figures.totals.length ? 'ready' : 'no-data',
    version: live.version, covered_from: null, covered_to: null,
    ledger_year, key_date: keyDateOf(ledger_year), not_published: live.missing, ...figures,
  };
}

export default class OpenCommitmentService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'open-commitment', 'Groups');
    (this as any).on('summary', async (req: any) => {
      const db = (cds as any).db;
      const companies = await chosenCompanies(db, req.user.id, req.data.companies);
      const answer = await summary(db, companies, req.data);
      await recordQuery(db, req.user.id, 'OpenCommitmentService.summary', JSON.stringify(req.data));
      return answer;
    });
    for (const entity of ['Groups', 'GroupsEur']) {
      (this as any).on(`export${entity}`, (req: any) => exportRows((cds as any).db, req.user, req.data,
        `OpenCommitmentService.${entity}`, this as any));
    }
    return super.init();
  }
}
