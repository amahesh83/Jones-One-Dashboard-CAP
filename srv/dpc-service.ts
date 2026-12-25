import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { CHAIN_FIGURES, inCents } from './eur-dpc.ts';
import { eurCell, eurFigures } from './eur-figures.ts';
import { checkRateType, eurState, rateType } from './eur-read.ts';
import { exportRows } from './export.ts';
import { chosenCompanies } from './scope.ts';
import { scopeReads } from './scoped-service.ts';
import { liveVersion, money } from './summary.ts';

// The eight figures in EUR, by company and over the chosen companies (decision 37). The browser never adds amounts.
async function totalsInEur(db: any, companies: string[], expected: unknown) {
  const { SELECT } = (cds as any).ql;
  const live = await liveVersion(db, companies, 'down-payment-chains');
  const rate_type = await rateType(db);
  checkRateType(expected, rate_type);
  await eurState(db, 'down-payment-chains', live.version, rate_type);
  const scope = { version: live.version, company_code: { in: live.published } };
  const { rows, note } = await eurFigures(db, { view: 'jod.mart.DpcChainsEur', measure: 'down-payment-chains',
    load_id: live.load_id, rate_type, where: scope });
  const sums = CHAIN_FIGURES.map((field) => ({ func: 'sum', args: [{ ref: [field] }], as: field, cast: money }));
  const of = () => SELECT.from('jod.mart.DpcChainsEur').where({ ...scope, rate_type });
  const byCompany = await db.run(of().columns('company_code', ...sums).groupBy('company_code').orderBy('company_code'));
  const [all] = await db.run(of().columns(...sums));
  const figuresOf = (company_code: string, found: any, chosen: typeof rows) => {
    const { state, lines, lines_without_rate } = eurCell(chosen);
    return { company_code, state, lines, lines_without_rate,
      // No converted chain: no amount, never zero.
      ...Object.fromEntries(CHAIN_FIGURES.map((field) => [field, lines > lines_without_rate ? inCents(found?.[field]) : null])) };
  };
  const figures = [
    ...byCompany.map((row: any) => figuresOf(row.company_code, row, rows.filter((own) => own.company_code === row.company_code))),
    figuresOf('', all, rows),
  ];
  const eur = {
    ...note, date_rule: 'period end', ...eurCell(rows),
    companies: rows.map((row) => ({ company_code: row.company_code, ...eurCell([row]) })),
  };
  return { version: live.version, not_published: live.missing, figures, eur };
}

export default class DpcService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'down-payment-chains', 'Dpc');
    (this as any).on('totalsEur', async (req: any) => {
      const db = (cds as any).db;
      const companies = await chosenCompanies(db, req.user.id, req.data.companies);
      const answer = await totalsInEur(db, companies, req.data.expected_rate_type);
      await recordQuery(db, req.user.id, 'DpcService.totalsEur', JSON.stringify(req.data));
      return answer;
    });
    for (const entity of ['Coverage', 'Groups', 'Chains', 'GroupsEur', 'ChainsEur']) {
      (this as any).on(`export${entity}`, (req: any) => exportRows((cds as any).db, req.user, req.data,
        `DpcService.${entity}`, this as any));
    }
    return super.init();
  }
}
