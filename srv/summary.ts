// The Invoiced card: totals of the live version, with a readiness state. "Not ready" is never zero.
import cds from '@sap/cds';
import { formatAmount } from './invoiced.ts';
import { activeVersion } from './publish.ts';
import { refuse } from './scope.ts';

const LINES = 'jod.mart.InvoiceLines';

export interface Live { version: number; load_id: string; published: string[]; missing: string[] }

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
  const published = companies.filter((code) => found.has(code));
  if (!published.length) return notPublished();
  return { version, load_id: batch.load_id, published, missing: companies.filter((code) => !found.has(code)) };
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
  const [covered] = await db.run(SELECT.from(LINES)
    .columns('min(posting_date) as first', 'max(posting_date) as last').where(scope));
  const answer = {
    version: live.version, covered_from: covered.first, covered_to: covered.last, not_published: live.missing,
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
