import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { currencyTotals } from './currency-totals.ts';
import { eurAsked } from './eur-read.ts';
import { exportRows } from './export.ts';
import { formatAmount } from './invoiced.ts';
import { paidEurFigures } from './paid-eur.ts';
import { chosenCompanies } from './scope.ts';
import { scopeReads } from './scoped-service.ts';
import { monthDays } from './invoiced-eur.ts';
import { checkDates, checkVersion, companyDates, liveVersion } from './summary.ts';

const LINES = 'jod.mart.PaidLines';
const money = { type: 'cds.Decimal', precision: 28, scale: 6 };

// The chosen companies' rows in the live version, and the months of the chosen dates.
async function chosen(db: any, companies: string[], date_from?: string, date_to?: string) {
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
  const outside = Boolean(fromMonth && toMonth && (toMonth < covered.first || fromMonth > covered.last));
  const months: Record<string, unknown> = fromMonth ? { month: { between: fromMonth, and: toMonth } } : {};
  const where: Record<string, unknown> = { ...scope, ...months };
  // A range that reaches past the published months is only partly covered, whatever it holds.
  const partial = Boolean(fromMonth && toMonth && (fromMonth < covered.first || toMonth > covered.last));
  return { live, answer, where, months, outside, partial };
}

// Paid totals per `keys`, basis and currency. A group whose rows are only DOWN_PAYMENT has no Paid total and is
// omitted. Any other class makes Paid observed, including a zero after reversals, a settlement-only group or a
// key-21-only group. `lines` counts the VENDOR_PAYMENT rows contributing to the total.
async function paidTotals(db: any, load_id: string, where: Record<string, unknown>, keys: string[]) {
  const { SELECT } = (cds as any).ql;
  const groups = await db.run(SELECT.from(LINES).where(where)
    .columns(...keys, 'basis', 'currency', 'entry_class',
      { func: 'sum', args: [{ ref: ['amount'] }], as: 'total', cast: money },
      { func: 'count', args: [{ val: 1 }], as: 'lines' })
    .groupBy(...keys, 'basis', 'currency', 'entry_class'));
  const combined = new Map<string, {
    named: Record<string, string>; basis: string; currency: string; observed: boolean;
    vendorTotal?: string; vendorLines: number;
  }>();
  for (const row of groups) {
    const key = [...keys.map((name) => row[name]), row.basis, row.currency].join('\0');
    let group = combined.get(key);
    if (!group) {
      group = {
        named: Object.fromEntries(keys.map((name) => [name, row[name]])), basis: row.basis, currency: row.currency,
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
  const tcurx = await db.run(SELECT.from('jod.raw.TCURX').where({ load_id }));
  const decimals = Object.fromEntries(tcurx.map((r: any) => [r.CURRKEY, Number(r.CURRDEC)]));
  const order = (group: { named: Record<string, string>; basis: string; currency: string }) =>
    [group.named.month ?? '', group.basis, group.named.company_code ?? '', group.currency].join('\0');
  return [...combined.values()].filter((group) => group.observed)
    .sort((a, b) => order(a).localeCompare(order(b)))
    .map((group) => ({
      ...group.named, basis: group.basis, currency: group.currency,
      total: formatAmount(group.vendorTotal ?? '0', group.currency, decimals),
      lines: group.vendorTotal === undefined ? 0 : group.vendorLines,
    }));
}

// The published companies with a payment event of any class in the chosen months.
async function withEvents(db: any, where: Record<string, unknown>): Promise<Set<string>> {
  const { SELECT } = (cds as any).ql;
  return new Set((await db.run(SELECT.distinct.from(LINES).columns('company_code').where(where)))
    .map((row: any) => row.company_code));
}

// A published company with no payment event at all in the chosen months paid nothing: zero in its own currency (basis
// LOCAL; it has no document currency to name). A company with down payments only still has no Paid total.
async function nothingPaid(db: any, live: { load_id: string; published: string[] }, held: Set<string>) {
  const { SELECT } = (cds as any).ql;
  const empty = live.published.filter((company) => !held.has(company));
  if (!empty.length) return [];
  const tcurx = await db.run(SELECT.from('jod.raw.TCURX').where({ load_id: live.load_id }));
  const decimals = Object.fromEntries(tcurx.map((r: any) => [r.CURRKEY, Number(r.CURRDEC)]));
  const own = await db.run(SELECT.from('jod.raw.T001').columns('BUKRS', 'WAERS')
    .where({ load_id: live.load_id, BUKRS: { in: empty } }));
  return own.map(({ BUKRS, WAERS }: any) => ({ company_code: BUKRS, basis: 'LOCAL', currency: WAERS,
    total: formatAmount('0', WAERS, decimals), lines: 0 }));
}

// The Paid card: headline Paid totals per company, basis and currency from the live version.
async function summarisePaid(db: any, companies: string[], date_from?: string, date_to?: string) {
  const { live, answer, where, outside, partial } = await chosen(db, companies, date_from, date_to);
  if (outside) return { ...answer, readiness: 'wrong-period', totals: [], currency_totals: [], down_payments_only: [] };
  const held = await withEvents(db, where);
  const totals = [...await paidTotals(db, live.load_id, where, ['company_code']),
    ...await nothingPaid(db, live, held)];
  totals.sort((a: any, b: any) => [a.basis, a.company_code, a.currency].join().localeCompare([b.basis, b.company_code, b.currency].join()));
  // Events and no total: down payments alone. Named, so that a screen can say why the company has no figure.
  const down_payments_only = [...held].filter((code) => !totals.some((row: any) => row.company_code === code)).sort();
  return { ...answer, readiness: partial ? 'partial' : totals.length ? 'ready' : 'no-data', totals,
    currency_totals: currencyTotals(totals as any), down_payments_only };
}

// The same figures in group currency EUR (decision 37), by company.
async function summarisePaidEur(db: any, companies: string[], data: any) {
  const at = await chosen(db, companies, data.date_from, data.date_to);
  const { totals = [], currency_totals = [], down_payments_only = [], eur } =
    await paidEurFigures(db, at, data.expected_rate_type, false);
  const readiness = at.outside ? 'wrong-period' : at.partial ? 'partial' : totals.length ? 'ready' : 'no-data';
  return { ...at.answer, readiness, totals, currency_totals, down_payments_only, eur };
}

async function monthlyPaidEur(db: any, companies: string[], data: any) {
  const at = await chosen(db, companies, data.date_from, data.date_to);
  checkVersion(at.live, data.expected_version);
  const { months = [], month_totals = [], eur } = await paidEurFigures(db, at, data.expected_rate_type, true);
  const readiness = at.outside ? 'wrong-period' : at.partial ? 'partial' : months.length ? 'ready' : 'no-data';
  return { ...at.answer, readiness, months, month_totals, eur };
}

// The card month by month, and each month over the chosen companies within one basis and currency.
async function monthlyPaid(db: any, companies: string[], data: any) {
  const { live, answer, where, outside, partial } = await chosen(db, companies, data.date_from, data.date_to);
  checkVersion(live, data.expected_version);
  if (outside) return { ...answer, readiness: 'wrong-period', months: [], month_totals: [] };
  const months = (await paidTotals(db, live.load_id, where, ['month', 'company_code']))
    .map((row: any) => ({ ...row, ...monthDays(row.month) }));
  const month_totals = await paidTotals(db, live.load_id, where, ['month']);
  const readiness = partial ? 'partial' : months.length ? 'ready' : 'no-data';
  return { ...answer, readiness, months, month_totals };
}

export default class PaidService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'paid', 'Lines');
    (this as any).on('summary', async (req: any) => {
      const db = (cds as any).db;
      const companies = await chosenCompanies(db, req.user.id, req.data.companies);
      const answer = eurAsked(req.data.currency_view) ? await summarisePaidEur(db, companies, req.data)
        : await summarisePaid(db, companies, req.data.date_from, req.data.date_to);
      await recordQuery(db, req.user.id, 'PaidService.summary', JSON.stringify(req.data));
      return answer;
    });
    (this as any).on('monthly', async (req: any) => {
      const db = (cds as any).db;
      const companies = await chosenCompanies(db, req.user.id, req.data.companies);
      const answer = eurAsked(req.data.currency_view) ? await monthlyPaidEur(db, companies, req.data)
        : await monthlyPaid(db, companies, req.data);
      await recordQuery(db, req.user.id, 'PaidService.monthly', JSON.stringify(req.data));
      return answer;
    });
    (this as any).on('exportLines', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'PaidService.Lines', this as any));
    (this as any).on('exportLinesEur', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'PaidService.LinesEur', this as any));
    return super.init();
  }
}
