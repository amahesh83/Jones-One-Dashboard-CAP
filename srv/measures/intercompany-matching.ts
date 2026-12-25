// Which document of the buyer answers which document of the seller (docs/measures/intercompany.md, "Partner
// document"). The rules run in order, each line is used once, and no result depends on the order of the input.
import { addTo } from '../group.ts';
import { addDecimal, compareDecimal, parseDecimal, subtractDecimal, toFixedDecimal } from './decimal.ts';
import type { Line } from './intercompany.ts';

export type LinkRule = 'CROSS_COMPANY_NUMBER' | 'REFERENCE' | 'SAME_AMOUNT';
export type Unlinked = 'SEVERAL' | 'NONE' | 'MIGRATION';
// `difference` is Bought less Sold, or null when the two sides are not in one currency.
export interface Link { buyer: number[]; seller: number[]; rule: LinkRule; difference: string | null }
export interface Matching {
  links: Link[];
  unlinked: { line: number; label: Unlinked }[];
  points: { code: 'DIFFERENT_MONTHS' | 'DIFFERENT_NATURES'; line: number }[];
}

const MOST_DAYS_APART = 90;
const day = (date: string): number => Date.parse(`${date}T00:00:00Z`) / 86_400_000;
const companies = (line: Line): string => (line.figure === 'BOUGHT'
  ? `${line.partner_company}|${line.company}` : `${line.company}|${line.partner_company}`); // seller|buyer
const documentOf = (line: Line): string => `${line.company}/${line.year}/${line.document}`;
// The first place in a sorted list whose value is not below the wanted one.
const placeOf = (sorted: { day: number }[], wanted: number): number => {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle].day < wanted) low = middle + 1;
    else high = middle;
  }
  return low;
};

export function matchLines(lines: Line[], decimals: Record<string, number>): Matching {
  const links: Link[] = [];
  const unlinked: Matching['unlinked'] = [];
  const open = new Set<number>(); // lines of a pair that no rule has used yet
  lines.forEach((line, index) => {
    if ((line.figure !== 'BOUGHT' && line.figure !== 'SOLD') || !line.partner_company) return;
    if (line.nature === 'MIGRATION') unlinked.push({ line: index, label: 'MIGRATION' });
    else open.add(index);
  });
  const side = (figure: 'BOUGHT' | 'SOLD'): number[] => [...open].filter((index) => lines[index].figure === figure);

  const total = (indexes: number[]) => indexes.reduce((sum, index) => addDecimal(sum, parseDecimal(lines[index].amount)), parseDecimal('0'));
  const link = (buyer: number[], seller: number[], rule: LinkRule) => {
    const currencies = new Set([...buyer, ...seller].map((index) => lines[index].currency));
    const [currency] = currencies;
    links.push({ buyer, seller, rule, difference: currencies.size === 1
      ? toFixedDecimal(subtractDecimal(total(buyer), total(seller)), decimals[currency]) : null });
    for (const index of [...buyer, ...seller]) open.delete(index);
  };

  // L1: the same cross-company number in both companies.
  const crossCompany = (figure: 'BOUGHT' | 'SOLD') => {
    const found = new Map<string, number[]>();
    for (const index of side(figure)) {
      const line = lines[index];
      if (line.cross_company_number?.trim()) addTo(found, `${companies(line)}|${line.cross_company_number.trim()}`, index);
    }
    return found;
  };
  const sellerByNumber = crossCompany('SOLD');
  for (const [key, buyer] of crossCompany('BOUGHT')) {
    const seller = sellerByNumber.get(key);
    if (seller) link(buyer, seller, 'CROSS_COMPANY_NUMBER');
  }

  // L2: the buyer's reference is the seller's document number. Several of the buyer's documents may name one.
  const sellerDocuments = new Map<string, number[]>();
  for (const index of side('SOLD')) {
    const line = lines[index];
    addTo(sellerDocuments, `${companies(line)}|${line.year}|${line.currency}|${line.document}`, index);
  }
  const named = new Map<string, number[]>();
  const boughtOf = new Map<string, number[]>(); // the lines of one document of the buyer towards one seller
  for (const index of side('BOUGHT')) {
    const line = lines[index];
    addTo(boughtOf, `${documentOf(line)}|${companies(line)}`, index);
    const reference = line.reference?.trim() ?? '';
    const key = `${companies(line)}|${line.year}|${line.currency}|${reference}`;
    if (/^\d{10}$/.test(reference) && sellerDocuments.has(key)) addTo(named, key, index);
  }
  for (const [key, references] of named) {
    // Only lines of the same pair: one document may hold lines of two group suppliers.
    const documents = new Set(references.map((index) => `${documentOf(lines[index])}|${companies(lines[index])}`));
    const buyer = [...documents].flatMap((document) => boughtOf.get(document)!).filter((index) => open.has(index));
    if (buyer.length) link(buyer.sort((left, right) => left - right), sellerDocuments.get(key)!, 'REFERENCE');
  }

  // L3 to L5: the same amount, at most 90 days apart, and only one choice on both sides. Lines are grouped by pair,
  // currency and amount and counted by date, so that the time does not grow with the square of the lines.
  const byAmount = new Map<string, number[]>();
  const amountKey = (line: Line) =>
    `${line.figure}|${companies(line)}|${line.currency}|${toFixedDecimal(parseDecimal(line.amount), decimals[line.currency])}`;
  for (const index of open) addTo(byAmount, amountKey(lines[index]), index);
  const candidates = new Map<number, { count: number; first: number }>();
  for (const [key, own] of byAmount) {
    const [figure, ...rest] = key.split('|');
    const others = (byAmount.get([figure === 'BOUGHT' ? 'SOLD' : 'BOUGHT', ...rest].join('|')) ?? [])
      .map((index) => ({ index, day: day(lines[index].posting_date) })).sort((left, right) => left.day - right.day);
    for (const index of own) {
      const date = day(lines[index].posting_date);
      const from = placeOf(others, date - MOST_DAYS_APART);
      const count = placeOf(others, date + MOST_DAYS_APART + 1) - from;
      candidates.set(index, { count, first: count ? others[from].index : -1 });
    }
  }
  for (const index of side('BOUGHT')) {
    const { count, first } = candidates.get(index)!;
    if (count === 1 && candidates.get(first)!.count === 1) link([index], [first], 'SAME_AMOUNT');
  }
  for (const index of open) unlinked.push({ line: index, label: candidates.get(index)!.count ? 'SEVERAL' : 'NONE' });
  links.sort((left, right) => left.buyer[0] - right.buyer[0]);
  unlinked.sort((left, right) => left.line - right.line);
  const points: Matching['points'] = [];
  for (const { buyer, seller } of links) {
    const differ = (value: (line: Line) => string) => new Set([...buyer, ...seller].map((index) => value(lines[index]))).size > 1;
    if (differ((line) => line.month)) points.push({ code: 'DIFFERENT_MONTHS', line: buyer[0] });
    if (differ((line) => line.nature)) points.push({ code: 'DIFFERENT_NATURES', line: buyer[0] });
  }
  return { links, unlinked, points };
}
