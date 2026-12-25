// Group currency EUR for Commitment Ageing (decisions 37 and 38): what each line still has open, at the rate of the
// business date of the report, added into the age bands. Open Commitment takes a line's EUR by the same rule.
import cds from '@sap/cds';
import type { CommitmentAgeingLine } from './measures/commitmentAgeing.ts';
import { stageEurLines } from './eur-stage.ts';
import { COLUMN, eurBuild, eurLine, loadRates, type EurFailure } from './eur.ts';
import { RATE_TYPES } from './group-currency.ts';
import { sameAmount } from './invoiced.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import { money } from './summary.ts';

const MEASURE = 'commitment-ageing';
const KEYS = ['company_code', 'category', 'bucket'] as const;

export async function commitmentAgeingEur(db: any, load_id: string, business_date: string, lines: CommitmentAgeingLine[]) {
  const rates = await loadRates(db, load_id);
  if (!rates) return { lines: [], groups: [], used: [], gaps: [] };
  const eur = eurBuild(rates, load_id, MEASURE);
  const columns = lines.map((line) => eurLine(eur, line.company_code, {
    local: line.open_local, currency_local: line.currency_local,
    document: line.open_document, currency_document: line.currency_document,
  }, { date: business_date, source: 'key' }));
  const groups = new Map<string, any>();
  for (const [at, line] of lines.entries()) for (const rate_type of RATE_TYPES) {
    const key = JSON.stringify([line.company_code, line.category, line.bucket, rate_type]);
    let group = groups.get(key);
    if (!group) {
      groups.set(key, group = { load_id, company_code: line.company_code, category: line.category, bucket: line.bucket,
        rate_type, open_commitment: null, lines: 0, lines_without_rate: 0 });
    }
    const value = columns[at][COLUMN[rate_type]];
    group.lines += 1;
    if (value === null) group.lines_without_rate += 1;
    else group.open_commitment = toFixedDecimal(addDecimal(parseDecimal(group.open_commitment ?? '0'), parseDecimal(value)), 6);
  }
  return { lines: columns, groups: [...groups.values()], used: eur.ratesUsed(), gaps: eur.gaps() };
}

// The stored bands against the database's own sum of the lines.
async function groupFailures(db: any, load_id: string): Promise<EurFailure[]> {
  const { SELECT } = (cds as any).ql;
  const sums = await db.run(SELECT.from('jod.core.CommitmentAgeingLines').where({ load_id })
    .columns(...KEYS, { func: 'count', args: [{ val: 1 }], as: 'lines' }, ...RATE_TYPES.flatMap((type) => [
      { func: 'sum', args: [{ ref: [COLUMN[type]] }], as: `sum_${type}`, cast: money },
      { func: 'count', args: [{ ref: [COLUMN[type]] }], as: `count_${type}` },
    ])).groupBy(...KEYS));
  const groups = await db.run(SELECT.from('jod.core.CommitmentAgeingGroupsEur').where({ load_id }));
  const keyOf = (row: any) => JSON.stringify(KEYS.map((key) => row[key]));
  const text = (value: unknown) => (value === null || value === undefined ? '0'
    : typeof value === 'number' ? value.toFixed(6) : String(value));
  const failed: EurFailure[] = [];
  for (const rate_type of RATE_TYPES) {
    const lines = new Map<string, any>(sums.map((row: any) => [keyOf(row), row]));
    const wrong = new Set<string>();
    for (const group of groups.filter((row: any) => row.rate_type === rate_type)) {
      const sum = lines.get(keyOf(group));
      lines.delete(keyOf(group));
      const count = Number(sum?.lines ?? 0);
      const without = count - Number(sum?.[`count_${rate_type}`] ?? 0);
      if (Number(group.lines) !== count || Number(group.lines_without_rate) !== without ||
        !sameAmount(text(sum?.[`sum_${rate_type}`]), text(group.open_commitment))) wrong.add(group.company_code);
    }
    // Lines with no stored band are as wrong as a band with no lines.
    for (const sum of lines.values()) wrong.add(sum.company_code);
    failed.push(...[...wrong].map((company_code) => ({ check: 'E3' as const, rate_type, company_code })));
  }
  return failed;
}

export const stageCommitmentAgeingEur = (db: any, version: number, load_id: string): Promise<void> =>
  stageEurLines(db, { measure: MEASURE, version, load_id, table: 'jod.core.CommitmentAgeingLines', local: 'open_local',
    document: 'open_document', also: () => groupFailures(db, load_id) });
