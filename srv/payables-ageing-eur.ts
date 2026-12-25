// Group currency EUR for Supplier invoice ageing (decisions 37 and 38): every open item of the payable at the rate of
// the key date, added into the age groups of the report. A group is added up here and nowhere else.
import cds from '@sap/cds';
import { stageEurLines } from './eur-stage.ts';
import { COLUMN, eurBuild, eurLine, loadRates, type EurFailure } from './eur.ts';
import { RATE_TYPES } from './group-currency.ts';
import { sameAmount } from './invoiced.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import type { PayablesAgeGroup, PayablesAgeRow } from './measures/payablesAgeing.ts';
import { money } from './summary.ts';

const MEASURE = 'payables-ageing';
const KEYS = ['company_code', 'bucket'] as const;

/**
 * What a build stores beside its age groups: nothing when the load holds no rates. The items are those the groups count,
 * in either basis; each needs both of its amounts. Their keys pair them here and are not stored.
 */
export async function payablesAgeingEur(db: any, load_id: string, as_of: string, age_basis: string,
  rows: readonly PayablesAgeRow[], groups: readonly PayablesAgeGroup[]) {
  const rates = await loadRates(db, load_id);
  if (!rates) return { lines: [], groups: [], used: [], gaps: [] };
  const eur = eurBuild(rates, load_id, MEASURE);
  const id = (company_code: string, row_key: string) => `${company_code}/${row_key}`;
  const amounts = new Map<string, Partial<Record<PayablesAgeRow['basis'], PayablesAgeRow>>>();
  for (const row of rows) {
    const key = id(row.company_code, `${row.document_key}/${row.line_key}`);
    amounts.set(key, { ...amounts.get(key), [row.basis]: row });
  }
  const bucketOf = new Map<string, { company_code: string; bucket: string }>();
  for (const group of groups) {
    for (const row_key of group.row_keys) bucketOf.set(id(group.company_code, row_key), group);
  }
  const lines = [...bucketOf].sort(([a], [b]) => a.localeCompare(b)).map(([key, { company_code, bucket }], at) => {
    const { DOCUMENT: document, LOCAL: local } = amounts.get(key)!;
    if (!document || !local) throw new Error('Payables ageing EUR needs the document and company amount of every item');
    const both = { local: local.open_amount, currency_local: local.currency,
      document: document.open_amount, currency_document: document.currency };
    return { load_id, line_no: at + 1, company_code, bucket, amount_local: both.local, currency_local: both.currency_local,
      amount_document: both.document, currency_document: both.currency_document,
      ...eurLine(eur, company_code, both, { date: as_of, source: 'key' }) };
  });
  const sums = new Map<string, any>();
  for (const line of lines) for (const rate_type of RATE_TYPES) {
    const key = JSON.stringify([line.company_code, line.bucket, rate_type]);
    let group = sums.get(key);
    if (!group) {
      sums.set(key, group = { load_id, company_code: line.company_code, bucket: line.bucket, rate_type, age_basis, as_of,
        amount: null, line_count: 0, lines_without_rate: 0 });
    }
    const value = line[COLUMN[rate_type]];
    group.line_count += 1;
    if (value === null) group.lines_without_rate += 1;
    else group.amount = toFixedDecimal(addDecimal(parseDecimal(group.amount ?? '0'), parseDecimal(value)), 6);
  }
  return { lines, groups: [...sums.values()], used: eur.ratesUsed(), gaps: eur.gaps() };
}

export async function insertPayablesAgeingEur(tx: any, eur: Awaited<ReturnType<typeof payablesAgeingEur>>): Promise<void> {
  const { INSERT } = (cds as any).ql;
  for (const [entity, entries] of [
    ['jod.core.PayablesAgeEurLines', eur.lines], ['jod.core.PayablesAgeGroupsEur', eur.groups],
    ['jod.core.EurRatesUsed', eur.used], ['jod.core.EurGaps', eur.gaps],
  ] as const) {
    if (entries.length) await tx.run(INSERT.into(entity).entries(entries));
  }
}

const text = (value: unknown): string => (value === null || value === undefined ? '0'
  : typeof value === 'number' ? value.toFixed(6) : String(value));

// The stored age groups against the database's own sum of the lines.
async function groupFailures(db: any, load_id: string): Promise<EurFailure[]> {
  const { SELECT } = (cds as any).ql;
  const found = await db.run(SELECT.from('jod.core.PayablesAgeEurLines').where({ load_id })
    .columns(...KEYS, { func: 'count', args: [{ val: 1 }], as: 'lines' }, ...RATE_TYPES.flatMap((type) => [
      { func: 'sum', args: [{ ref: [COLUMN[type]] }], as: `sum_${type}`, cast: money },
      { func: 'count', args: [{ ref: [COLUMN[type]] }], as: `count_${type}` },
    ])).groupBy(...KEYS));
  const groups = await db.run(SELECT.from('jod.core.PayablesAgeGroupsEur').where({ load_id }));
  const keyOf = (row: any) => JSON.stringify(KEYS.map((key) => row[key]));
  const failed: EurFailure[] = [];
  for (const rate_type of RATE_TYPES) {
    const lines = new Map<string, any>(found.map((row: any) => [keyOf(row), row]));
    const wrong = new Set<string>();
    for (const group of groups.filter((row: any) => row.rate_type === rate_type)) {
      const sum = lines.get(keyOf(group));
      lines.delete(keyOf(group));
      const count = Number(sum?.lines ?? 0);
      const without = count - Number(sum?.[`count_${rate_type}`] ?? 0);
      if (Number(group.line_count) !== count || Number(group.lines_without_rate) !== without ||
        !sameAmount(text(sum?.[`sum_${rate_type}`]), text(group.amount))) wrong.add(group.company_code);
    }
    // Lines with no stored group are as wrong as a group with no lines.
    for (const sum of lines.values()) wrong.add(sum.company_code);
    failed.push(...[...wrong].map((company_code) => ({ check: 'E3' as const, rate_type, company_code })));
  }
  return failed;
}

// The lines against the report's own age groups in both currency views, by number and by amount, so that an item lost
// on the way to the EUR lines is seen.
async function reportFailures(db: any, load_id: string): Promise<EurFailure[]> {
  const { SELECT } = (cds as any).ql;
  const report = await db.run(SELECT.from('jod.core.PayablesAgeGroups').where({ load_id }));
  const wrong = new Set<string>();
  for (const [basis, currency, amount] of [
    ['DOCUMENT', 'currency_document', 'amount_document'], ['LOCAL', 'currency_local', 'amount_local'],
  ]) {
    const sums = await db.run(SELECT.from('jod.core.PayablesAgeEurLines').where({ load_id })
      .columns(...KEYS, { ref: [currency], as: 'currency' },
        { func: 'count', args: [{ val: 1 }], as: 'lines' }, { func: 'sum', args: [{ ref: [amount] }], as: 'total', cast: money })
      .groupBy(...KEYS, currency));
    const keyOf = (row: any) => JSON.stringify([row.company_code, row.bucket, row.currency]);
    const lines = new Map<string, any>(sums.map((row: any) => [keyOf(row), row]));
    for (const group of report.filter((row: any) => row.basis === basis)) {
      const sum = lines.get(keyOf(group));
      lines.delete(keyOf(group));
      if (Number(sum?.lines ?? 0) !== Number(group.line_count) ||
        !sameAmount(text(sum?.total), String(group.total_text))) wrong.add(group.company_code);
    }
    for (const sum of lines.values()) wrong.add(sum.company_code);
  }
  return RATE_TYPES.flatMap((rate_type) => [...wrong].map((company_code) => ({ check: 'E3' as const, rate_type, company_code })));
}

/** The EUR status of a staged version. EUR never holds back the document and company currency figures. */
export const stagePayablesAgeingEur = (db: any, version: number, load_id: string): Promise<void> =>
  stageEurLines(db, { measure: MEASURE, version, load_id, table: 'jod.core.PayablesAgeEurLines', local: 'amount_local',
    document: 'amount_document', also: async () => [
      ...await groupFailures(db, load_id), ...await reportFailures(db, load_id),
    ] });
