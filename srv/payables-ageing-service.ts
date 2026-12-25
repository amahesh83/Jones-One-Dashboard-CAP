import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { eurCell, eurFigures, eurGroups } from './eur-figures.ts';
import { checkRateType, eurState, rateType } from './eur-read.ts';
import { chosenCompanies } from './scope.ts';
import { scopeReads } from './scoped-service.ts';
import { liveVersion } from './summary.ts';

// The payable in EUR, by company and over the chosen companies (decision 37). The browser never adds amounts.
async function totalsInEur(db: any, companies: string[], expected: unknown) {
  const live = await liveVersion(db, companies, 'payables-ageing');
  const rate_type = await rateType(db);
  checkRateType(expected, rate_type);
  await eurState(db, 'payables-ageing', live.version, rate_type);
  const { rows, note } = await eurFigures(db, { view: 'jod.core.PayablesAgeEurLines', stored: true,
    measure: 'payables-ageing', load_id: live.load_id, rate_type,
    where: { load_id: live.load_id, company_code: { in: live.published } } });
  const byCompany = eurGroups(rows, (row) => row.company_code);
  // A published company with nothing open owes 0.00: that is a figure, not a missing one.
  const cellOf = (chosen: typeof rows) => {
    const cell = eurCell(chosen);
    return { ...cell, total: cell.lines ? cell.total : '0.00' };
  };
  const figure = (company_code: string, chosen: typeof rows) => ({ company_code, ...cellOf(chosen) });
  const totals = [
    ...[...live.published].sort().map((company_code) => figure(company_code, byCompany.get(company_code) ?? [])),
    figure('', rows),
  ];
  const eur = {
    ...note, date_rule: 'rate at key date', ...cellOf(rows),
    companies: [...byCompany].map(([company_code, group]) => ({ company_code, ...eurCell(group) })),
  };
  return { version: live.version, not_published: live.missing, totals, eur };
}

// Read-only projections of the published synthetic aggregate buckets and coverage, and the same groups in EUR. The
// shared guards enforce the caller's companies, the live version, version pinning, name rules, the ban on association
// traversal and the audit row. age_basis and as_of are passed through exactly as published: there is no default or
// inference here, and no export function exists for this measure.
export default class PayablesAgeingService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'payables-ageing', 'PayablesAgeing');
    (this as any).on('totalsEur', async (req: any) => {
      const db = (cds as any).db;
      const companies = await chosenCompanies(db, req.user.id, req.data.companies);
      const answer = await totalsInEur(db, companies, req.data.expected_rate_type);
      await recordQuery(db, req.user.id, 'PayablesAgeingService.totalsEur', JSON.stringify(req.data));
      return answer;
    });
    return super.init();
  }
}
