import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { exportRows } from './export.ts';
import { formatAmount } from './invoiced.ts';
import { chosenCompanies } from './scope.ts';
import { scopeReads } from './scoped-service.ts';
import { checkDates, companyDates, liveVersion } from './summary.ts';

const LINES = 'jod.mart.PaidLines';
const money = { type: 'cds.Decimal', precision: 28, scale: 6 };

// The Paid card: headline Paid totals per company, basis and currency from the live version.
// A company/basis/currency group whose rows in range are only DOWN_PAYMENT has no Paid total and is
// omitted. Any other class in range makes Paid observed, including a zero after reversals, a settlement-only
// group or a key-21-only group. `lines` counts the VENDOR_PAYMENT rows contributing to the total.
async function summarisePaid(db: any, companies: string[], date_from?: string, date_to?: string) {
  const { SELECT } = (cds as any).ql;
  checkDates(date_from, date_to);
  const live = await liveVersion(db, companies, 'paid');
  const scope = { version: live.version, company_code: { in: live.published } };
  const [covered] = await db.run(SELECT.from(LINES)
    .columns('min(month) as first', 'max(month) as last').where(scope));
  const answer = {
    version: live.version, covered_from: covered.first, covered_to: covered.last, not_published: live.missing,
    company_dates: await companyDates(db, LINES, 'month', scope),
  };
  const fromMonth = date_from?.slice(0, 7);
  const toMonth = date_to?.slice(0, 7);
  if (fromMonth && toMonth && (toMonth < covered.first || fromMonth > covered.last)) {
    return { ...answer, readiness: 'wrong-period', totals: [] };
  }
  const where = fromMonth
    ? { ...scope, month: { between: fromMonth, and: toMonth } }
    : scope;
  const groups = await db.run(SELECT.from(LINES).where(where)
    .columns('company_code', 'basis', 'currency', 'entry_class',
      { func: 'sum', args: [{ ref: ['amount'] }], as: 'total', cast: money },
      { func: 'count', args: [{ val: 1 }], as: 'lines' })
    .groupBy('company_code', 'basis', 'currency', 'entry_class')
    .orderBy('basis', 'company_code', 'currency', 'entry_class'));
  const combined = new Map<string, {
    company_code: string; basis: string; currency: string; observed: boolean; vendorTotal?: string; vendorLines: number;
  }>();
  for (const row of groups) {
    const key = [row.basis, row.company_code, row.currency].join('\0');
    let group = combined.get(key);
    if (!group) {
      group = {
        company_code: row.company_code, basis: row.basis, currency: row.currency,
        observed: false, vendorLines: 0,
      };
      combined.set(key, group);
    }
    if (row.entry_class !== 'DOWN_PAYMENT') group.observed = true;
    if (row.entry_class === 'VENDOR_PAYMENT') {
      group.vendorTotal = String(row.total);
      group.vendorLines = Number(row.lines);
    }
  }
  const tcurx = await db.run(SELECT.from('jod.raw.TCURX').where({ load_id: live.load_id }));
  const decimals = Object.fromEntries(tcurx.map((r: any) => [r.CURRKEY, Number(r.CURRDEC)]));
  const totals = [];
  for (const group of combined.values()) {
    if (!group.observed) continue;
    totals.push({
      company_code: group.company_code, basis: group.basis, currency: group.currency,
      total: formatAmount(group.vendorTotal ?? '0', group.currency, decimals),
      lines: group.vendorTotal === undefined ? 0 : group.vendorLines,
    });
  }
  // A range that reaches past the published months is only partly covered, whatever it holds.
  const partial = Boolean(fromMonth && toMonth && (fromMonth < covered.first || toMonth > covered.last));
  return { ...answer, readiness: partial ? 'partial' : totals.length ? 'ready' : 'no-data', totals };
}

export default class PaidService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'paid', 'Lines');
    (this as any).on('summary', async (req: any) => {
      const db = (cds as any).db;
      const companies = await chosenCompanies(db, req.user.id, req.data.companies);
      const answer = await summarisePaid(db, companies, req.data.date_from, req.data.date_to);
      await recordQuery(db, req.user.id, 'PaidService.summary', JSON.stringify(req.data));
      return answer;
    });
    (this as any).on('exportLines', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'PaidService.Lines', this as any));
    return super.init();
  }
}
