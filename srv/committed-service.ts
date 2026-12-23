import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { exportRows } from './export.ts';
import { formatAmount } from './invoiced.ts';
import { chosenCompanies } from './scope.ts';
import { scopeReads } from './scoped-service.ts';
import { checkDates, companyDates, liveVersion } from './summary.ts';

const LINES = 'jod.mart.CommittedLines';
const money = { type: 'cds.Decimal', precision: 28, scale: 6 };

// The Committed card: headline Committed totals per company, basis and currency from the live version.
// Stored amounts already embody the measure rules (returns signed, deleted lines at consumed value), so
// they are summed as stored. Categories hold no totals of their own, and currencies are never combined.
async function summariseCommitted(db: any, companies: string[], date_from?: string, date_to?: string) {
  const { SELECT } = (cds as any).ql;
  checkDates(date_from, date_to);
  const live = await liveVersion(db, companies, 'committed');
  const scope = { version: live.version, company_code: { in: live.published } };
  const [covered] = await db.run(SELECT.from(LINES)
    .columns('min(document_date) as first', 'max(document_date) as last').where(scope));
  const answer = {
    version: live.version, covered_from: covered.first, covered_to: covered.last, not_published: live.missing,
    company_dates: await companyDates(db, LINES, 'document_date', scope),
  };
  if (date_from && date_to && (date_to < covered.first || date_from > covered.last)) {
    return { ...answer, readiness: 'wrong-period', totals: [] };
  }
  const where = date_from ? { ...scope, document_date: { between: date_from, and: date_to } } : scope;
  const tcurx = await db.run(SELECT.from('jod.raw.TCURX').where({ load_id: live.load_id }));
  const decimals = Object.fromEntries(tcurx.map((r: any) => [r.CURRKEY, Number(r.CURRDEC)]));
  const totals = [];
  for (const [basis, currency, amount] of [
    ['DOCUMENT', 'currency_document', 'amount_document'],
    ['LOCAL', 'currency_local', 'amount_local'],
  ]) {
    const groups = await db.run(SELECT.from(LINES).where(where)
      .columns('company_code', { ref: [currency], as: 'currency' },
        { func: 'sum', args: [{ ref: [amount] }], as: 'total', cast: money },
        { func: 'count', args: [{ val: 1 }], as: 'lines' })
      .groupBy('company_code', currency)
      .orderBy('company_code', currency));
    for (const g of groups) {
      totals.push({
        company_code: g.company_code, basis, currency: g.currency,
        total: formatAmount(String(g.total), g.currency, decimals), lines: g.lines,
      });
    }
  }
  // A range that reaches past the published dates is only partly covered, whatever it holds.
  const partial = Boolean(date_from && date_to && (date_from < covered.first || date_to > covered.last));
  return { ...answer, readiness: partial ? 'partial' : totals.length ? 'ready' : 'no-data', totals };
}

export default class CommittedService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'committed', 'Lines');
    (this as any).on('summary', async (req: any) => {
      const db = (cds as any).db;
      const companies = await chosenCompanies(db, req.user.id, req.data.companies);
      const answer = await summariseCommitted(db, companies, req.data.date_from, req.data.date_to);
      await recordQuery(db, req.user.id, 'CommittedService.summary', JSON.stringify(req.data));
      return answer;
    });
    (this as any).on('exportLines', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'CommittedService.Lines', this as any));
    return super.init();
  }
}
