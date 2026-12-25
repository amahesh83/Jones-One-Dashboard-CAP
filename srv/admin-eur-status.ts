// What an administrator sees before changing the EUR rate type (decisions 37 and 38): for each rate type, how many of
// the live reports are ready, incomplete or held back in EUR, and which rates are missing. Read from the live versions
// only. No amounts, documents or names of people.
import cds from '@sap/cds';
import { rateType } from './eur-read.ts';
import { RATE_TYPES } from './group-currency.ts';
import { addTo } from './group.ts';

// Fiscal periods are the Invoiced lines again, so the gaps of their load are stored under Invoiced.
const GAPS_OF: Record<string, string> = { 'fiscal-periods': 'invoiced' };

export async function eurOverview(db: any) {
  const { SELECT } = (cds as any).ql;
  const live = new Map<string, number>((await db.run(SELECT.from('jod.mart.Active').columns('measure', 'version')))
    .map((row: any) => [row.measure, row.version]));
  const states = (await db.run(SELECT.from('jod.mart.EurStatus').orderBy('measure', 'rate_type')))
    .filter((row: any) => live.get(row.measure) === row.version);
  const rate_types = RATE_TYPES.map((rate_type) => {
    const of = (state: string) => states.filter((row: any) => row.rate_type === rate_type && row.state === state).length;
    return { rate_type, ready: of('ready'), incomplete: of('incomplete'), failed: of('failed') };
  });

  // Which reports read the gaps stored under a load and measure.
  const versions = await db.run(SELECT.from('jod.mart.Versions').columns('measure', 'version', 'load_id'));
  const readers = new Map<string, string[]>();
  for (const report of [...new Set<string>(states.map((row: any) => row.measure))]) {
    const { load_id } = versions.find((row: any) => row.measure === report && row.version === live.get(report));
    const key = `${load_id}\0${GAPS_OF[report] ?? report}`;
    addTo(readers, key, report);
  }
  const stored = readers.size ? await db.run(SELECT.from('jod.core.EurGaps')
    .where({ load_id: { in: [...new Set([...readers.keys()].map((key) => key.split('\0')[0]))] } })
    .columns('load_id', 'measure', 'rate_type', 'currency', 'reason', 'company_code', 'min(month) as first_month',
      'max(month) as last_month', 'min(first_rate) as first_rate', 'sum(lines) as lines')
    .groupBy('load_id', 'measure', 'rate_type', 'currency', 'reason', 'company_code')) : [];

  // One entry for each rate type, currency and reason. A stored gap counts once, however many reports read it.
  const missing = new Map<string, any>();
  const earlier = (a: any, b: any) => (a === null || a === undefined || (b !== null && b !== undefined && b < a) ? b : a);
  for (const row of stored) {
    const reports = readers.get(`${row.load_id}\0${row.measure}`);
    if (!reports) continue; // a report that is no longer live
    const key = [row.rate_type, row.currency, row.reason].join('\0');
    const held = missing.get(key) ?? { rate_type: row.rate_type, currency: row.currency, reason: row.reason,
      first_month: row.first_month, last_month: row.last_month, first_rate: null, reports: new Set<string>(),
      companies: new Set<string>(), lines: 0 };
    held.first_month = earlier(held.first_month, row.first_month);
    held.last_month = held.last_month > row.last_month ? held.last_month : row.last_month;
    held.first_rate = earlier(held.first_rate, row.first_rate);
    for (const report of reports) held.reports.add(report);
    held.companies.add(row.company_code);
    held.lines += Number(row.lines);
    missing.set(key, held);
  }
  return {
    rate_type: await rateType(db),
    rate_types,
    reports: states.map((row: any) => ({ report: row.measure, rate_type: row.rate_type, state: row.state, reason: row.reason })),
    missing: [...missing].sort(([a], [b]) => a.localeCompare(b)).map(([, held]) => ({
      ...held, reports: [...held.reports].sort(), companies: [...held.companies].sort(),
    })),
  };
}
