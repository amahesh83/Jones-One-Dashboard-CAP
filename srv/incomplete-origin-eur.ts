// Incomplete invoice origin in group currency EUR (decisions 37 and 38): the EUR of the Invoiced lines, added up for
// each company that lacks an expected origin, and the check of those sums (E3) when the version is staged.
import cds from '@sap/cds';
import { asText } from './eur-figures.ts';
import { COLUMN, type EurFailure } from './eur.ts';
import { RATE_TYPES, type RateType } from './group-currency.ts';
import { addDecimal, compareDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import { WORKING_ORIGIN_RULE, type IncompleteOriginSettings } from './measures/incomplete-origin.ts';
import { money } from './summary.ts';

export type IncompleteOriginGroupEur = {
  company_code: string; rate_type: RateType; metric_revision: string; expected_origins: string; missing_origins: string;
  po_total: string | null; non_po_total: string | null; lines: number; lines_without_rate: number;
};

const AMOUNT = { PO: 'po_total', NON_PO: 'non_po_total' } as const;
type Origin = keyof typeof AMOUNT;

// The companies that lack an expected origin. In EUR amounts of all currencies are added, so a company is one group.
function lacking(origins: Map<string, Set<string>>, settings: IncompleteOriginSettings): Map<string, Origin[]> {
  return new Map([...origins]
    .map(([company_code, held]) => [company_code, settings.expected_origins.filter((origin) => !held.has(origin))] as const)
    .filter(([, missing]) => missing.length > 0));
}

/** The EUR rows of a build, from the stored Invoiced lines and their EUR amounts. */
export function incompleteOriginEur(lines: any[], settings: IncompleteOriginSettings): IncompleteOriginGroupEur[] {
  const origins = new Map<string, Set<string>>();
  for (const line of lines) origins.set(line.company_code, (origins.get(line.company_code) ?? new Set()).add(line.origin));
  const missing = lacking(origins, settings);
  const rows = new Map<string, IncompleteOriginGroupEur>();
  for (const line of lines) {
    const absent = missing.get(line.company_code);
    if (!absent) continue;
    for (const rate_type of RATE_TYPES) {
      const key = `${line.company_code}\0${rate_type}`;
      const row = rows.get(key) ?? { company_code: line.company_code, rate_type, metric_revision: settings.metric_revision,
        expected_origins: settings.expected_origins.join(','), missing_origins: absent.join(','),
        po_total: null, non_po_total: null, lines: 0, lines_without_rate: 0 };
      const value = line[COLUMN[rate_type]];
      const column = AMOUNT[line.origin as Origin];
      row.lines += 1;
      if (value === null) row.lines_without_rate += 1;
      else row[column] = toFixedDecimal(addDecimal(parseDecimal(row[column] ?? '0'), parseDecimal(asText(value))), 6);
      rows.set(key, row);
    }
  }
  return [...rows.values()];
}

const same = (stored: unknown, sum: unknown): boolean => (stored === null || sum === null || stored === undefined
  || sum === undefined ? (stored ?? null) === (sum ?? null)
  : compareDecimal(parseDecimal(asText(stored)), parseDecimal(asText(sum))) === 0);

/**
 * E3 for the stored EUR groups. The database adds up the Invoiced lines by company and origin, and every company that
 * lacks an expected origin has a row for each rate type with those sums and line counts, and no other company has one.
 * The rows are also held to the report's own groups in company currency: the same companies, the same missing origins
 * and the same number of lines.
 */
export async function incompleteOriginEurFailures(db: any, load_id: string): Promise<EurFailure[]> {
  const { SELECT } = (cds as any).ql;
  const found = await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id }).columns('company_code', 'origin',
    { func: 'count', args: [{ val: 1 }], as: 'lines' },
    ...RATE_TYPES.flatMap((type) => [
      { func: 'sum', args: [{ ref: [COLUMN[type]] }], as: `sum_${type}`, cast: money },
      { func: 'count', args: [{ ref: [COLUMN[type]] }], as: `count_${type}` },
    ])).groupBy('company_code', 'origin'));
  const origins = new Map<string, Set<string>>();
  for (const row of found) origins.set(row.company_code, (origins.get(row.company_code) ?? new Set()).add(row.origin));
  const missing = lacking(origins, WORKING_ORIGIN_RULE);
  const stored = await db.run(SELECT.from('jod.core.IncompleteOriginGroupsEur').where({ load_id }));
  // The report's own groups: one company has one currency of its books.
  const report = new Map<string, string>((await db.run(SELECT.from('jod.core.IncompleteOriginGroups')
    .where({ load_id, basis: 'LOCAL' }))).map((row: any) => [row.company_code, row.missing_origins]));
  const listed = new Map<string, number>((await db.run(SELECT.from('jod.core.IncompleteOriginDetails')
    .where({ load_id, basis: 'LOCAL' }).columns('company_code', { func: 'count', args: [{ val: 1 }], as: 'lines' })
    .groupBy('company_code'))).map((row: any) => [row.company_code, Number(row.lines)]));
  const failed: EurFailure[] = [];
  for (const rate_type of RATE_TYPES) {
    const held = new Map<string, any>(stored.filter((row: any) => row.rate_type === rate_type)
      .map((row: any) => [row.company_code, row]));
    for (const company_code of new Set([...missing.keys(), ...held.keys(), ...report.keys()])) {
      const row = held.get(company_code);
      const own = found.filter((group: any) => group.company_code === company_code);
      const of = (origin: string) => own.find((group: any) => group.origin === origin);
      const sum = (origin: string) => of(origin)?.[`sum_${rate_type}`] ?? null;
      const lines = own.reduce((total: number, group: any) => total + Number(group.lines), 0);
      const open = own.reduce((total: number, group: any) => total + Number(group.lines) - Number(group[`count_${rate_type}`]), 0);
      if (!row || !missing.has(company_code) || !same(row.po_total, sum('PO')) || !same(row.non_po_total, sum('NON_PO'))
        || Number(row.lines) !== lines || Number(row.lines_without_rate) !== open
        || row.missing_origins !== report.get(company_code) || Number(row.lines) !== listed.get(company_code)) {
        failed.push({ check: 'E3', rate_type, company_code });
      }
    }
  }
  return failed;
}
