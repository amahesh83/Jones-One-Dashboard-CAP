import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { eurCell, eurFigures, type EurRow } from './eur-figures.ts';
import { checkRateType, eurAsked, eurState, rateType } from './eur-read.ts';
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
async function chosen(db: any, companies: string[], date_from?: string, date_to?: string) {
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
  const outside = Boolean(date_from && date_to && (date_to < covered.first || date_from > covered.last));
  const where: Record<string, unknown> = date_from ? { ...scope, document_date: { between: date_from, and: date_to } } : scope;
  // A range that reaches past the published dates is only partly covered, whatever it holds.
  const partial = Boolean(date_from && date_to && (date_from < covered.first || date_to > covered.last));
  return { live, answer, where, outside, partial };
}

async function summariseCommitted(db: any, companies: string[], date_from?: string, date_to?: string) {
  const { SELECT } = (cds as any).ql;
  const { live, answer, where, outside, partial } = await chosen(db, companies, date_from, date_to);
  if (outside) return { ...answer, readiness: 'wrong-period', totals: [] };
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
  return { ...answer, readiness: partial ? 'partial' : totals.length ? 'ready' : 'no-data', totals };
}

// The same card in group currency EUR (decision 37): one figure per company, and one over all of them.
async function summariseCommittedEur(db: any, companies: string[], data: any) {
  const { live, answer, where, outside, partial } = await chosen(db, companies, data.date_from, data.date_to);
  const rate_type = await rateType(db);
  checkRateType(data.expected_rate_type, rate_type);
  await eurState(db, 'committed', live.version, rate_type);
  // A range with no published day in it selects nothing.
  const { rows, note } = outside
    ? { rows: [] as EurRow[], note: { rate_type, used_types: [], from_eur: [], oldest_rate: null, posting_date_lines: 0, not_converted: [] } }
    : await eurFigures(db, { view: 'jod.mart.CommittedLinesEur', measure: 'committed', load_id: live.load_id, rate_type, where });
  const totals = rows.map((row) => ({ company_code: row.company_code, basis: 'EUR', currency: 'EUR', ...eurCell([row]) }));
  const eur = {
    ...note, date_rule: 'order date', ...eurCell(rows),
    companies: rows.map((row) => ({ company_code: row.company_code, ...eurCell([row]) })),
  };
  const readiness = outside ? 'wrong-period' : partial ? 'partial' : rows.length ? 'ready' : 'no-data';
  return { ...answer, readiness, totals, eur };
}

export default class CommittedService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'committed', 'Lines');
    (this as any).on('summary', async (req: any) => {
      const db = (cds as any).db;
      const companies = await chosenCompanies(db, req.user.id, req.data.companies);
      const answer = eurAsked(req.data.currency_view) ? await summariseCommittedEur(db, companies, req.data)
        : await summariseCommitted(db, companies, req.data.date_from, req.data.date_to);
      await recordQuery(db, req.user.id, 'CommittedService.summary', JSON.stringify(req.data));
      return answer;
    });
    (this as any).on('exportLines', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'CommittedService.Lines', this as any));
    (this as any).on('exportLinesEur', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'CommittedService.LinesEur', this as any));
    return super.init();
  }
}
