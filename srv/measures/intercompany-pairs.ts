// Each pair of companies: only goods and services are compared, and sizes are taken without their sign
// (docs/measures/intercompany.md, "Pair").
import { addDecimal, compareDecimal, parseDecimal, subtractDecimal, toFixedDecimal, type Decimal } from './decimal.ts';
import type { Nature } from './intercompany-nature.ts';
import type { PartnerState } from './intercompany-partners.ts';

export type PairResult = 'CANNOT_COMPARE' | 'SMALL' | 'NOT_SETTLED' | 'BUYER_ONLY' | 'SELLER_ONLY' | 'AGREES' | 'DIFFERS';
export interface PairLine {
  figure: 'BOUGHT' | 'SOLD' | 'PAID' | 'ON_ACCOUNT' | 'SPECIAL_GL';
  company: string;
  partner_company: string;
  currency: string;
  state: PartnerState;
  nature: Nature;
  amount: string;
}
export interface Pair {
  seller: string;
  buyer: string;
  currency: string;
  state: PartnerState;
  bought: string | null; // goods and services only, as sold
  sold: string | null;
  not_known_bought: string | null;
  not_known_sold: string | null;
  migration_bought: string | null;
  migration_sold: string | null;
  migration_count: number;
  paid: string | null; // every payment of the pair, whatever its nature
  difference: string | null;
  result: PairResult;
  reason: '' | 'NOT_LOADED' | 'MIGRATION_ONLY';
  other_state: boolean; // the other state holds an amount for the same pair and currency
}

const SMALL = parseDecimal('1000');
const TOLERANCE = parseDecimal('100');
const ZERO = parseDecimal('0');
const absolute = (value: Decimal): Decimal => (value.coefficient < 0n ? subtractDecimal(ZERO, value) : value);
const compare = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

type Sided = Partial<Record<'BOUGHT' | 'SOLD', Decimal>>;
interface Total {
  seller: string; buyer: string; currency: string; state: PartnerState; scale: number;
  goods: Sided; notKnown: Sided; migration: Sided; migrationCount: number; paid?: Decimal;
  lines: Record<'BOUGHT' | 'SOLD', number>; migrated: Record<'BOUGHT' | 'SOLD', number>;
}

const add = (into: Sided, side: 'BOUGHT' | 'SOLD', amount: Decimal) => { into[side] = addDecimal(into[side] ?? ZERO, amount); };
const size = (value: Decimal | undefined): Decimal => absolute(value ?? ZERO);
const otherOf = (state: PartnerState): PartnerState => (state === 'CONFIRMED' ? 'TO_BE_CONFIRMED' : 'CONFIRMED');

/** The pair point "books differ or one side only". */
export const booksDiffer = (pair: Pair): boolean => ['DIFFERS', 'BUYER_ONLY', 'SELLER_ONLY'].includes(pair.result);

export function pairsOf(lines: PairLine[], companies: Map<string, { has_postings: boolean }>): Pair[] {
  const totals = new Map<string, Total>();
  for (const line of lines) {
    if (!line.partner_company || line.figure === 'SPECIAL_GL') continue;
    const seller = line.figure === 'SOLD' ? line.company : line.partner_company;
    const buyer = line.figure === 'SOLD' ? line.partner_company : line.company;
    const key = [seller, buyer, line.currency, line.state].join('|');
    const amount = parseDecimal(line.amount);
    const total: Total = totals.get(key) ?? {
      seller, buyer, currency: line.currency, state: line.state, scale: amount.scale, goods: {}, notKnown: {}, migration: {},
      migrationCount: 0, lines: { BOUGHT: 0, SOLD: 0 }, migrated: { BOUGHT: 0, SOLD: 0 },
    };
    totals.set(key, total);
    if (line.figure === 'PAID') total.paid = addDecimal(total.paid ?? ZERO, amount);
    if (line.figure !== 'BOUGHT' && line.figure !== 'SOLD') continue;
    total.lines[line.figure] += 1;
    if (line.nature === 'GOODS_SERVICES') add(total.goods, line.figure, amount);
    else if (line.nature === 'NOT_KNOWN') add(total.notKnown, line.figure, amount);
    else if (line.nature === 'MIGRATION') {
      add(total.migration, line.figure, amount);
      total.migrationCount += 1;
      total.migrated[line.figure] += 1;
    }
  }

  const compared = (total: Total) => [total.goods, total.notKnown, total.migration].some((sided) => sided.BOUGHT || sided.SOLD);
  return [...totals.keys()].sort(compare).filter((key) => compared(totals.get(key)!)).map((key) => {
    const total = totals.get(key)!;
    const { seller, buyer, currency, state, goods, notKnown, migration } = total;
    const text = (value: Decimal | undefined): string | null => (value ? toFixedDecimal(value, total.scale) : null);
    const difference = goods.BOUGHT && goods.SOLD ? subtractDecimal(goods.BOUGHT, goods.SOLD) : null;
    const larger = compareDecimal(size(goods.BOUGHT), size(goods.SOLD)) >= 0 ? size(goods.BOUGHT) : size(goods.SOLD);
    // At most 100, or at most 0.1% of the larger side.
    const allowed = (gap: Decimal) => compareDecimal(gap, TOLERANCE) <= 0 ||
      compareDecimal({ coefficient: gap.coefficient * 1000n, scale: gap.scale }, larger) <= 0;
    const small = (side: 'BOUGHT' | 'SOLD') => compareDecimal(addDecimal(size(goods[side]), size(notKnown[side])), SMALL) < 0;
    const onlyMigration = (side: 'BOUGHT' | 'SOLD') => total.lines[side] > 0 && total.lines[side] === total.migrated[side];

    let result: PairResult = 'CANNOT_COMPARE';
    let reason: Pair['reason'] = '';
    if (!companies.get(seller)?.has_postings || !companies.get(buyer)?.has_postings) reason = 'NOT_LOADED';
    else if (onlyMigration('BOUGHT') || onlyMigration('SOLD')) reason = 'MIGRATION_ONLY';
    else if (small('BOUGHT') && small('SOLD')) result = 'SMALL';
    else if (!allowed(addDecimal(size(notKnown.BOUGHT), size(notKnown.SOLD)))) result = 'NOT_SETTLED';
    else if (!goods.SOLD) result = 'BUYER_ONLY';
    else if (!goods.BOUGHT) result = 'SELLER_ONLY';
    else result = allowed(absolute(difference!)) ? 'AGREES' : 'DIFFERS';

    return {
      seller, buyer, currency, state, bought: text(goods.BOUGHT), sold: text(goods.SOLD),
      not_known_bought: text(notKnown.BOUGHT), not_known_sold: text(notKnown.SOLD),
      migration_bought: text(migration.BOUGHT), migration_sold: text(migration.SOLD), migration_count: total.migrationCount,
      paid: text(total.paid), difference: difference ? toFixedDecimal(difference, total.scale) : null, result, reason,
      other_state: totals.has([seller, buyer, currency, otherOf(state)].join('|')),
    };
  });
}
