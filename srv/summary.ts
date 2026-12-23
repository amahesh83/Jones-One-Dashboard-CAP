// The Invoiced card: totals of the live version, with a readiness state. "Not ready" is never zero.
import cds from '@sap/cds';
import { formatAmount } from './invoiced.ts';
import { activeVersion } from './publish.ts';
import { refuse } from './scope.ts';

const LINES = 'jod.mart.InvoiceLines';

export interface Live { version: number; load_id: string; published: string[]; missing: string[]; noActivity: string[] }

// A company with no rows is "no activity" (published, as nothing) only when the load can be shown to have read it
// (AUD-18): the loader recorded the load complete, which it does only for a whole-client load (a company-limited canary
// is discarded), and the company is in that load's T001. T001 alone is no proof: it lists every company of the client.
// A synthetic fixture load reads no client, so it never proves a zero.
// Only Invoiced, whose checked version was compared with the source's totals for all companies at once. It is what the
// load saw, not a check against SAP: a company the source access cannot read looks the same.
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

// The live version of a measure, and which of the chosen companies it holds. None of them: nothing is published.
export async function liveVersion(db: any, companies: string[], measure = 'invoiced'): Promise<Live> {
  const { SELECT } = (cds as any).ql;
  const name = measure[0].toUpperCase() + measure.slice(1);
  const notPublished = () => refuse(424, `${name} has not been published for this selection`, 'SourceNotPublished');
  const version = await activeVersion(db, measure);
  if (version === null) return notPublished();
  const key = { measure, version };
  const [batch] = await db.run(SELECT.from('jod.mart.Versions').where(key));
  const held = await db.run(SELECT.from('jod.mart.ControlTotals').columns('company_code')
    .where({ ...key, company_code: { in: companies } }));
  const found = new Set(held.map((r: any) => r.company_code));
  const noActivity = measure === 'invoiced'
    ? await quietCompanies(db, batch.load_id, companies.filter((code) => !found.has(code))) : [];
  const quiet = new Set(noActivity);
  const published = companies.filter((code) => found.has(code) || quiet.has(code));
  if (!published.length) return notPublished();
  return { version, load_id: batch.load_id, published, noActivity,
    missing: companies.filter((code) => !published.includes(code)) };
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

export async function summarise(db: any, companies: string[], date_from?: string, date_to?: string) {
  const { SELECT } = (cds as any).ql;
  checkDates(date_from, date_to);
  const live = await liveVersion(db, companies);
  const scope = { version: live.version, company_code: { in: live.published } };
  const range = (where: Record<string, unknown>) => db.run(SELECT.from(LINES)
    .columns('min(posting_date) as first', 'max(posting_date) as last').where(where));
  let [covered] = await range(scope);
  // Only companies with no activity were chosen: the dates are the version's own, which the zero was checked over.
  if (!covered.first) [covered] = await range({ version: live.version });
  const answer = {
    version: live.version, covered_from: covered.first, covered_to: covered.last, not_published: live.missing,
    no_activity: live.noActivity,
  };
  if (date_from && date_to && (date_to < covered.first || date_from > covered.last)) {
    return { ...answer, readiness: 'wrong-period', totals: [] };
  }
  const where = date_from ? { ...scope, posting_date: { between: date_from, and: date_to } } : scope;
  const tcurx = await db.run(SELECT.from('jod.raw.TCURX').where({ load_id: live.load_id }));
  const decimals = Object.fromEntries(tcurx.map((r: any) => [r.CURRKEY, Number(r.CURRDEC)]));
  const totals = [];
  for (const [basis, currency, amount] of [
    ['DOCUMENT', 'currency_document', 'net_document'],
    ['LOCAL', 'currency_local', 'net_local'],
  ]) {
    const groups = await db.run(SELECT.from(LINES).where(where)
      .columns('company_code', 'origin', { ref: [currency], as: 'currency' },
        { func: 'sum', args: [{ ref: [amount] }], as: 'total', cast: money },
        { func: 'count', args: [{ val: 1 }], as: 'lines' })
      .groupBy('company_code', 'origin', currency)
      .orderBy('company_code', currency, 'origin'));
    for (const g of groups) {
      totals.push({
        company_code: g.company_code, basis, currency: g.currency, origin: g.origin,
        total: formatAmount(String(g.total), g.currency, decimals), lines: g.lines,
      });
    }
  }
  // A range that reaches past the published dates is only partly covered, whatever it holds.
  const partial = Boolean(date_from && date_to && (date_from < covered.first || date_to > covered.last));
  return { ...answer, readiness: partial ? 'partial' : totals.length ? 'ready' : 'no-data', totals };
}
