// Down-payment chains in group currency EUR (decisions 37 and 38). Only document currency is stored, so it is the source
// for every company, and every figure is converted at the rate of the period end. The amounts that add up nothing else
// are converted; the others are added up from those in EUR, so that the columns still add up to the cent.
import cds from '@sap/cds';
import {
  checkEuroLines, checkGaps, checkRecalculation, checkTotal, COLUMN, eurBuild, eurStatus, loadRates, NO_RATE_NEEDED,
  type EurColumns, type EurFailure, type SourceSum,
} from './eur.ts';
import { RATE_TYPES, rateBook, toEur, type RateType } from './group-currency.ts';
import { addDecimal, parseDecimal, subtractDecimal, toFixedDecimal } from './measures/decimal.ts';
import { money } from './summary.ts';

export const CHAIN_FIGURES = ['certified_period', 'certified_running_total', 'awaiting_release', 'released', 'payable',
  'retention_held', 'paid', 'still_to_pay'] as const;
export type Figure = (typeof CHAIN_FIGURES)[number];
const CONVERTED = ['certified_running_total', 'awaiting_release', 'payable', 'retention_held', 'paid'] as const;
const MEASURE = 'down-payment-chains';

type Figures = Record<Figure, string | null>;
type Chain = Record<Figure, string> & { company_code: string; currency: string; chain_id: string };

const plus = (a: string, b: string) => toFixedDecimal(addDecimal(parseDecimal(a), parseDecimal(b)), 2);
const minus = (a: string, b: string) => toFixedDecimal(subtractDecimal(parseDecimal(a), parseDecimal(b)), 2);
const noFigures = () => Object.fromEntries(CHAIN_FIGURES.map((field) => [field, null])) as Figures;

/** The released, certified and still-to-pay figures from the converted ones. */
function addedUp(own: Pick<Figures, (typeof CONVERTED)[number]>): Figures {
  const released = plus(own.payable!, own.retention_held!);
  return { ...own, released, certified_period: plus(own.awaiting_release!, released),
    still_to_pay: minus(own.payable!, own.paid!) } as Figures;
}

/** What a build stores beside its chains: nothing when the load holds no rates. */
export async function chainsInEur(db: any, load_id: string, chains: Chain[], rate_date: string) {
  const rates = await loadRates(db, load_id);
  if (!rates) return { chains: [], groups: [], used: [], gaps: [] };
  const book = rateBook(rates);
  const eur = eurBuild(book, load_id, MEASURE);
  const rows: any[] = [];
  const groups = new Map<string, any>();
  for (const chain of chains) {
    // One record of the rate used, or of the gap, for each chain: that of its certified amount. The chain's other
    // figures must fit their columns as well, or the insert would take the document currency rows with it.
    // The chain needs no rate only when all of its amounts are zero.
    const line = eur.line({ company_code: chain.company_code,
      source: { amount: chain.certified_period, currency: chain.currency }, rateDate: rate_date,
      alongside: CONVERTED.map((field) => chain[field]),
      other: CONVERTED.map((field) => chain[field]).find((amount) => parseDecimal(amount).coefficient !== 0n) });
    for (const rate_type of RATE_TYPES) {
      const missing = line[COLUMN[rate_type]] === null;
      const answer = book.find(rate_type, chain.currency, rate_date);
      const zero = line[`${COLUMN[rate_type]}_reason`] === NO_RATE_NEEDED;
      const figures = missing ? noFigures() : addedUp(Object.fromEntries(CONVERTED.map((field) => [field,
        zero ? '0.00' : toEur(parseDecimal(chain[field]), answer)])) as Figures);
      rows.push({ load_id, company_code: chain.company_code, currency: chain.currency, chain_id: chain.chain_id, rate_type,
        ...figures, missing_reason: line[`${COLUMN[rate_type]}_reason`],
        eur_date: rate_date });
      const key = JSON.stringify([chain.company_code, rate_type]);
      const group = groups.get(key)
        ?? { load_id, company_code: chain.company_code, rate_type, ...noFigures(), line_count: 0, lines_without_rate: 0 };
      group.line_count += 1;
      if (missing) group.lines_without_rate += 1;
      else for (const field of CHAIN_FIGURES) group[field] = plus(group[field] ?? '0', figures[field]!);
      groups.set(key, group);
    }
  }
  return { chains: rows, groups: [...groups.values()], used: eur.ratesUsed(), gaps: eur.gaps() };
}

const text = (value: unknown): string => (value === null || value === undefined ? '0'
  : typeof value === 'number' ? value.toFixed(6) : String(value));
const sameText = (a: unknown, b: unknown) => (a === null || b === null ? a === b
  : toFixedDecimal(parseDecimal(text(a)), 6) === toFixedDecimal(parseDecimal(text(b)), 6));

// The checks of the stored EUR chains and groups (E1 to E5 of srv/eur.ts), for every converted figure.
async function checked(db: any, load_id: string) {
  const { SELECT } = (cds as any).ql;
  const rates = await loadRates(db, load_id);
  if (!rates) return; // no status row: the reader is told that EUR comes with the next load
  const where = { load_id };
  const sum = (field: string, as = field) => ({ func: 'sum', args: [{ ref: [field] }], as, cast: money });
  const count = (value: object, as: string) => ({ func: 'count', args: [value], as });
  const [chains, eurRows, groups, gaps] = await Promise.all([
    db.run(SELECT.from('jod.core.DpcChains').where(where)),
    db.run(SELECT.from('jod.core.DpcChainsEur').where(where)),
    db.run(SELECT.from('jod.core.DpcGroupsEur').where(where)),
    db.run(SELECT.from('jod.core.EurGaps').where({ load_id, measure: MEASURE })),
  ]);
  const chainId = (row: any) => JSON.stringify([row.company_code, row.currency, row.chain_id]);
  const own = new Map<string, any>(chains.map((row: any) => [chainId(row), row]));
  // One line for each chain, with its three amounts of a figure beside its own amount.
  const lines = (field: Figure) => {
    const byChain = new Map<string, any>();
    for (const row of eurRows) {
      const id = chainId(row);
      const line = byChain.get(id) ?? { company_code: row.company_code, currency: row.currency,
        amount: text(own.get(id)?.[field]), eur_eurx: null, eur_m: null, eur_p: null };
      line[COLUMN[row.rate_type as RateType]] = row[field] === null ? null : text(row[field]);
      byChain.set(id, line);
    }
    return [...byChain.values()] as Array<EurColumns & { company_code: string; currency: string; amount: string }>;
  };
  const failed: EurFailure[] = [];
  // E1: a chain in EUR shows its own amounts.
  for (const field of CHAIN_FIGURES) {
    failed.push(...checkEuroLines(lines(field), (line) => ({ amount: line.amount, currency: line.currency })));
  }
  // E2: every chain has its EUR figures or is counted in the gaps.
  failed.push(...checkGaps(lines('certified_period'), gaps));
  // E3: each chain's columns add up, and each group is the database's sum of its chains.
  const wrong = (rate_type: RateType, company_code: string, check: 'E3') => failed.push({ check, rate_type, company_code });
  for (const row of eurRows) {
    const figures = Object.fromEntries(CHAIN_FIGURES.map((field) => [field, row[field] === null ? null : text(row[field])])) as Figures;
    if (CONVERTED.some((field) => figures[field] === null)) {
      if (CHAIN_FIGURES.some((field) => figures[field] !== null)) wrong(row.rate_type, row.company_code, 'E3');
      continue;
    }
    const again = addedUp(figures);
    if (CHAIN_FIGURES.some((field) => !sameText(again[field], figures[field]))) wrong(row.rate_type, row.company_code, 'E3');
  }
  const summed = await db.run(SELECT.from('jod.core.DpcChainsEur').where(where)
    .columns('company_code', 'rate_type', count({ val: 1 }, 'lines'), count({ ref: ['certified_period'] }, 'converted'),
      ...CHAIN_FIGURES.map((field) => sum(field)))
    .groupBy('company_code', 'rate_type'));
  const groupId = (row: any) => JSON.stringify([row.company_code, row.rate_type]);
  const stored = new Map<string, any>(groups.map((row: any) => [groupId(row), row]));
  for (const found of summed) {
    const group = stored.get(groupId(found));
    stored.delete(groupId(found));
    if (!group || Number(group.line_count) !== Number(found.lines)
      || Number(group.lines_without_rate) !== Number(found.lines) - Number(found.converted)
      || CHAIN_FIGURES.some((field) => !sameText(found[field] ?? null, group[field] ?? null))) {
      wrong(found.rate_type, found.company_code, 'E3');
    }
  }
  for (const group of stored.values()) wrong(group.rate_type, group.company_code, 'E3');
  // E4: the converted figures, recalculated from the sums of the chains' own amounts, added up by a query of their own.
  // The chains with nothing but zeros are counted from those amounts, and beside them the rows that say so.
  const zeroChains = await db.run(SELECT.from('jod.core.DpcChains')
    .where({ ...where, ...Object.fromEntries(CONVERTED.map((field) => [field, 0])) })
    .columns('company_code', 'currency', count({ val: 1 }, 'lines')).groupBy('company_code', 'currency'));
  const marked = await db.run(SELECT.from('jod.core.DpcChainsEur').where({ ...where, missing_reason: NO_RATE_NEEDED })
    .columns('company_code', 'currency', 'rate_type', count({ val: 1 }, 'lines'))
    .groupBy('company_code', 'currency', 'rate_type'));
  const counted = (rows: any[], source: any, rate_type?: RateType) => Number(rows.find((row) => row.company_code
    === source.company_code && row.currency === source.currency && row.rate_type === rate_type)?.lines ?? 0);
  for (const field of CONVERTED) {
    const sources = await db.run(SELECT.from('jod.core.DpcChains').where(where)
      .columns('company_code', 'currency', count({ val: 1 }, 'lines'), sum(field, 'source'))
      .groupBy('company_code', 'currency'));
    const converted = await db.run(SELECT.from('jod.core.DpcChainsEur').where(where)
      .columns('company_code', 'currency', 'rate_type', 'eur_date', sum(field, 'amount'), count({ ref: [field] }, 'lines'))
      .groupBy('company_code', 'currency', 'rate_type', 'eur_date'));
    const recalculate: SourceSum[] = sources.map((source: any) => {
      const mine = converted.filter((row: any) => row.company_code === source.company_code && row.currency === source.currency);
      return {
        company_code: source.company_code, currency: source.currency, rateDate: String(mine[0]?.eur_date).slice(0, 10),
        source: text(source.source), lines: Number(source.lines),
        zeros: source.currency === 'EUR' ? 0 : counted(zeroChains, source),
        eur: Object.fromEntries(RATE_TYPES.map((type) => {
          const row = mine.find((entry: any) => entry.rate_type === type);
          return [type, { amount: text(row?.amount), lines: Number(row?.lines ?? 0), zeros: counted(marked, source, type) }];
        })) as SourceSum['eur'],
      };
    });
    failed.push(...checkRecalculation(recalculate, rates));
  }
  // E5: one sum over everything against the sum of the companies.
  for (const field of CHAIN_FIGURES) {
    const all = await db.run(SELECT.from('jod.core.DpcChainsEur').where(where)
      .columns('rate_type', sum(field, 'amount')).groupBy('rate_type'));
    for (const type of RATE_TYPES) {
      failed.push(...checkTotal(type, text(all.find((row: any) => row.rate_type === type)?.amount),
        new Map(summed.filter((row: any) => row.rate_type === type).map((row: any) => [row.company_code, text(row[field])]))));
    }
  }
  if (failed.length) {
    // Which check, rate type and company; no amounts.
    (cds as any).log('publish').warn(`EUR checks failed for ${MEASURE}: ${[...new Set(failed
      .map((entry) => `${entry.check} ${entry.rate_type} ${entry.company_code}`.trim()))].join('; ').slice(0, 900)}`);
  }
  return eurStatus(gaps, failed);
}

/** The EUR status of a staged version. EUR never holds back the document currency figures. */
export async function stageChainsEur(db: any, load_id: string, version: number): Promise<void> {
  const { INSERT } = (cds as any).ql;
  let states;
  try {
    states = await checked(db, load_id);
  } catch (error) {
    (cds as any).log('publish').warn(`EUR checks could not run for ${MEASURE}: ${String((error as Error).message).slice(0, 300)}`);
    states = RATE_TYPES.map((rate_type) => ({ rate_type, state: 'failed', reason: 'the checks could not run' }));
  }
  if (!states) return;
  await db.run(INSERT.into('jod.mart.EurStatus').entries(states.map((row) => ({ measure: MEASURE, version, ...row }))));
}

/** A euro amount of a chain figure as the answers write it. */
export const inCents = (value: unknown): string => toFixedDecimal(parseDecimal(text(value)), 2);
