// The Invoiced card: totals of the live version, with a readiness state. "Not ready" is never zero.
import cds from '@sap/cds';
import { migrationEntries } from './migration-entries.ts';
import { formatAmount } from './invoiced.ts';
import { activeVersion } from './publish.ts';
import { refuse } from './scope.ts';

const LINES = 'jod.mart.InvoiceLines';

export interface Live { version: number; load_id: string; published: string[]; missing: string[]; noActivity: string[] }

// A company with no rows is named as "no activity" only when the load can be shown to have read it
// (AUD-18): the loader recorded the load complete, which it does only for a whole-client load (a company-limited canary
// is discarded), and the company is in that load's T001. T001 alone is no proof: it lists every company of the client.
// A synthetic fixture load reads no client, so it never proves a zero.
// Only Invoiced and Fiscal periods, whose checked versions were compared with the source's Invoiced totals for all
// companies at once. It is what the load saw, not a check against SAP: a company the source access cannot read looks
// the same.
async function quietCompanies(db: any, load_id: string, codes: string[]): Promise<string[]> {
  if (!codes.length) return [];
  const { SELECT } = (cds as any).ql;
  const [complete] = await db.run(SELECT.from('jod.load.LoadHeader').where({ load_id, state: 'complete' }));
  if (!complete || complete.plan === 'synthetic') return [];
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  const rows = await db.run(SELECT.from('jod.raw.T001').columns('BUKRS')
    .where({ load_id, MANDT: load.client, BUKRS: { in: codes } }));
  const covered = new Set(rows.map((r: any) => r.BUKRS));
  // The build can leave invoices out and only note them: a company with anything left out is not a zero, whatever
  // the reason. Both tables are read, the build's own notes and the listed records.
  const left = await Promise.all([
    db.run(SELECT.from('jod.core.InvoiceNotes').columns('company_code')
      .where({ load_id, kind: 'excluded', company_code: { in: codes } })),
    db.run(SELECT.from('jod.core.DataNotes').columns('company_code')
      .where({ load_id, measure: 'invoiced', company_code: { in: codes } })),
  ]);
  const incomplete = new Set(left.flat().map((r: any) => r.company_code));
  return codes.filter((code) => covered.has(code) && !incomplete.has(code));
}

// Fiscal periods are the Invoiced lines again. What the Invoiced build listed and left out is saved only when Invoiced
// is staged, so for a load without that, Fiscal periods claim nothing.
async function leftOutSaved(db: any, measure: string, load_id: string): Promise<boolean> {
  if (measure !== 'fiscal-periods') return measure === 'invoiced';
  const { SELECT } = (cds as any).ql;
  const [staged] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'invoiced', load_id }));
  return Boolean(staged);
}

// The live version of a measure, and which of the chosen companies it holds. None of them: nothing is published,
// and the refusal names those of them that are known to have no activity, when there are any (AUD-18).
export async function liveVersion(db: any, companies: string[], measure = 'invoiced'): Promise<Live> {
  const { SELECT } = (cds as any).ql;
  const name = measure[0].toUpperCase() + measure.slice(1);
  const notPublished = (noActivity: string[] = []) => refuse(424, `${name} has not been published for this selection`,
    'SourceNotPublished', noActivity.length ? { '@jod.no_activity': noActivity } : {});
  const version = await activeVersion(db, measure);
  if (version === null) return notPublished();
  const key = { measure, version };
  const [batch] = await db.run(SELECT.from('jod.mart.Versions').where(key));
  const held = await db.run(SELECT.from('jod.mart.ControlTotals').columns('company_code')
    .where({ ...key, company_code: { in: companies } }));
  const found = new Set(held.map((r: any) => r.company_code));
  const published = companies.filter((code) => found.has(code));
  const missing = companies.filter((code) => !found.has(code));
  // Named beside `missing`, not taken out of it: the screens count any other company as reporting (AUD-18).
  const noActivity = missing.length && await leftOutSaved(db, measure, batch.load_id)
    ? await quietCompanies(db, batch.load_id, missing) : [];
  if (!published.length) return notPublished(noActivity);
  return { version, load_id: batch.load_id, published, missing, noActivity };
}

// A view stays on the version it started with: anything else asks the user to refresh.
export function checkVersion(live: Live, expected: unknown): void {
  if (expected === undefined || expected === null) return;
  if (String(expected) !== String(live.version)) {
    refuse(409, 'The data has changed since this view was loaded; refresh to continue', 'VersionChanged');
  }
}

export const money = { type: 'cds.Decimal', precision: 28, scale: 6 };

export function checkDates(date_from?: string, date_to?: string): void {
  if (!date_from !== !date_to) refuse(400, 'Give both dates or neither');
  if (date_from && date_to && date_from > date_to) refuse(400, 'The dates are the wrong way round');
}

// The covered dates again, company by company (AUD-47): the first and last dated record each one holds in this
// version, whatever dates are asked for. A company's own ends can lie inside the ends for all of them together.
export async function companyDates(db: any, entity: string, column: string, scope: object) {
  return db.run((cds as any).ql.SELECT.from(entity)
    .columns('company_code', `min(${column}) as covered_from`, `max(${column}) as covered_to`)
    .where(scope).groupBy('company_code').orderBy('company_code'));
}

// The live version, the published days and the days asked for: the same in every currency view.
export async function chosenDays(db: any, companies: string[], date_from?: string, date_to?: string) {
  const { SELECT } = (cds as any).ql;
  checkDates(date_from, date_to);
  const live = await liveVersion(db, companies);
  const scope = { version: live.version, company_code: { in: live.published } };
  const [covered] = await db.run(SELECT.from(LINES)
    .columns('min(posting_date) as first', 'max(posting_date) as last').where(scope));
  const answer = {
    version: live.version, covered_from: covered.first, covered_to: covered.last, not_published: live.missing,
    no_activity: live.noActivity, company_dates: await companyDates(db, LINES, 'posting_date', scope),
  };
  const outside = Boolean(date_from && date_to && (date_to < covered.first || date_from > covered.last));
  const where: Record<string, unknown> = date_from ? { ...scope, posting_date: { between: date_from, and: date_to } } : scope;
  // A range that reaches past the published dates is only partly covered, whatever it holds.
  const partial = Boolean(date_from && date_to && (date_from < covered.first || date_to > covered.last));
  return { live, answer, where, outside, partial };
}

// `byMonth` splits every total by the calendar month of the posting date (`month`, YYYY-MM).
export async function summarise(db: any, companies: string[], date_from?: string, date_to?: string, byMonth = false) {
  const { SELECT } = (cds as any).ql;
  const { live, answer, where, outside, partial } = await chosenDays(db, companies, date_from, date_to);
  if (outside) return { ...answer, readiness: 'wrong-period', totals: [], migration_entries: [] };
  const tcurx = await db.run(SELECT.from('jod.raw.TCURX').where({ load_id: live.load_id }));
  const decimals = Object.fromEntries(tcurx.map((r: any) => [r.CURRKEY, Number(r.CURRDEC)]));
  const posted = (part: 'year' | 'month') => ({ func: part, args: [{ ref: ['posting_date'] }] });
  const parts = byMonth ? (['year', 'month'] as const) : [];
  const totals = [];
  for (const [basis, currency, amount] of [
    ['DOCUMENT', 'currency_document', 'net_document'],
    ['LOCAL', 'currency_local', 'net_local'],
  ]) {
    const groups = await db.run(SELECT.from(LINES).where(where)
      .columns('company_code', 'origin', { ref: [currency], as: 'currency' },
        { func: 'sum', args: [{ ref: [amount] }], as: 'total', cast: money },
        { func: 'count', args: [{ val: 1 }], as: 'lines' },
        ...parts.map((part) => ({ ...posted(part), as: `posted_${part}` })))
      .groupBy('company_code', 'origin', currency, ...parts.map((part) => `${part}(posting_date)`))
      .orderBy('company_code', currency, 'origin'));
    for (const g of groups) {
      totals.push({
        company_code: g.company_code, basis, currency: g.currency, origin: g.origin,
        total: formatAmount(String(g.total), g.currency, decimals), lines: g.lines,
        ...(byMonth ? { month: `${g.posted_year}-${String(g.posted_month).padStart(2, '0')}` } : {}),
      });
    }
  }
  const { version, ...chosen } = where;
  return {
    ...answer, readiness: partial ? 'partial' : totals.length ? 'ready' : 'no-data', totals,
    migration_entries: await migrationEntries(db, { ...chosen, load_id: live.load_id }, decimals),
  };
}
