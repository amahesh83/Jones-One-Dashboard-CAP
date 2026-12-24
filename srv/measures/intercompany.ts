// The intercompany lines of both books with their route, accounts and nature, and each pair of companies
// (docs/measures/intercompany.md). Amounts arrive as unsigned decimal text in their currency's units: the caller shifts
// partner lines and the other lines of the document alike (TCURX), or the accounts cannot add up to the line.
import { addTo } from '../group.ts';
import { addDecimal, compareDecimal, parseDecimal, subtractDecimal, toFixedDecimal, type Decimal } from './decimal.ts';
import { accountParts, otherAccounts, partyCount, type AccountKind, type LedgerLine } from './intercompany-accounts.ts';
import { matchLines, type Matching } from './intercompany-matching.ts';
import { bookingRoute, documentNature, migrationNature, paymentNature, ROUTES_THAT_GIVE, type LineNature, type ListedAccount,
  type Route } from './intercompany-nature.ts';
import { pairsOf, type Pair } from './intercompany-pairs.ts';
import { partnerKey, sapNumber, type Partner, type PartnerState, type Side } from './intercompany-partners.ts';

// SPECIAL_GL lines are shown in the detail and added to nothing.
export type Figure = 'BOUGHT' | 'SOLD' | 'PAID' | 'ON_ACCOUNT' | 'SPECIAL_GL';
export type Exclusion = 'NOT_A_PARTNER' | 'OWN_PARTNER' | 'NO_HEADER' | 'REVERSAL_DOCUMENT' | 'NOT_IN_A_FIGURE';
export type LinePointCode = 'OWN_PARTNER' | 'TEXT_SAYS' | 'NO_ORDER_LARGE_ROUND' | 'CHAIN_WITHOUT_ORDER' |
  'BOOKED_NOT_PURCHASE' | 'NATURE_NOT_KNOWN' | 'MIGRATION_ENTRY' | 'ACCOUNT_NOT_LISTED' | 'DIFFERENT_MONTHS' | 'DIFFERENT_NATURES';

export interface DocumentKey { company: string; document: string; year: string }
export interface Header extends DocumentKey {
  type: string;
  awtyp: string;
  posting_date: string; // YYYY-MM-DD
  rate_date: string; // WWERT, for a group currency amount
  reference: string | null; // null: not copied
  cross_company_number: string | null;
  header_text: string | null;
  reversal_document: string; // STBLG
}
export interface Item extends DocumentKey {
  item: string;
  side: Side;
  partner: string;
  posting_key: string;
  debit_credit: string;
  special_gl: string;
  currency: string;
  amount: string;
  local_amount: string;
  order: string;
  clearing_document: string;
  invoice_reference: string; // REBZG: the invoice a part payment names
  on_account: boolean; // a payment Paid leaves out: nothing cleared, no invoice reference
}
export interface PaidEvent extends DocumentKey {
  item: string;
  event_document: string;
  month: string;
  currency: string;
  amount: string; // signed, as the Paid measure gives it
  local_amount: string;
}
export interface IntercompanyInput {
  companies: { company: string; currency: string; chart: string; has_postings: boolean }[];
  decimals: Record<string, number>;
  partners: Partner[];
  headers: Header[];
  items: Item[];
  ledger: (DocumentKey & LedgerLine)[];
  order_accounts: { order: string; account: string }[];
  paid: PaidEvent[];
  accounts_copied: boolean;
  account_list: (ListedAccount & { chart: string })[];
  migration_types: string[]; // none: nothing is treated as a migration entry
}

export interface Line extends DocumentKey, LineNature {
  figure: Figure;
  partner_company: string; // '' when no single company is known
  partner_number: string;
  side: Side;
  state: PartnerState;
  item: string;
  event_document: string;
  posting_date: string;
  rate_date: string;
  month: string;
  type: string;
  route: Route;
  currency: string;
  amount: string;
  local_currency: string;
  local_amount: string;
  order: string;
  reference: string | null;
  cross_company_number: string | null;
  header_text: string | null;
  clearing_document: string;
}
export interface LineAccount { line: number; kind: AccountKind; account: string; amount: string; local_amount: string }
export interface IntercompanyResult {
  lines: Line[];
  accounts: LineAccount[];
  pairs: Pair[];
  links: Matching['links'];
  unlinked: Matching['unlinked']; // lines of a pair with no partner document, and why
  points: { code: LinePointCode; line: number }[]; // the own partner point names an excluded item instead
  unconfirmed_accounts: { chart: string; account: string }[]; // accounts that gave a nature before Finance confirmed them
  excluded: { company: string; document: string; year: string; item: string; reason: Exclusion }[];
}

// Reverse invoice and reverse credit memo, both sides: they tell a reversal from what it reversed on the same day.
const REVERSAL_KEYS = new Set(['22', '32', '02', '12']);
const INVOICE_KEYS: Record<Side, Set<string>> = {
  SUPPLIER: new Set(['21', '22', '31', '32']),
  CUSTOMER: new Set(['01', '02', '11', '12']),
};
const NOT_TRADING = /\b(dividends?|div|loans?|interest)\b/i;
const LARGE = parseDecimal('100000');
const ZERO = parseDecimal('0');

const negate = (value: Decimal): Decimal => subtractDecimal(ZERO, value);
const absolute = (value: Decimal): Decimal => (value.coefficient < 0n ? negate(value) : value);
const documentKey = (row: DocumentKey): string => `${row.company}/${row.year}/${row.document}`;
const itemKey = (row: DocumentKey & { item: string }): string => `${documentKey(row)}/${row.item}`;
const compare = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);
const isInvoice = (item: Item): boolean => INVOICE_KEYS[item.side].has(item.posting_key) && !item.special_gl;
const largeRound = (value: Decimal): boolean => {
  const size = absolute(value);
  return compareDecimal(size, LARGE) >= 0 && size.coefficient % (50_000n * 10n ** BigInt(size.scale)) === 0n;
};

export function calculateIntercompany(input: IntercompanyInput): IntercompanyResult {
  const places = (currency: string): number => {
    const found = input.decimals[currency];
    if (!Number.isInteger(found)) throw new Error('Intercompany currency has no decimal places');
    return found;
  };
  const companies = new Map(input.companies.map((row) => [row.company, row]));
  const partners = new Map(input.partners.map((row) => [partnerKey(row.side, row.number), row]));
  const headers = new Map(input.headers.map((row) => [documentKey(row), row]));
  // A payment, or its reversal, is found by company and number; the month only chooses between years.
  const payments = new Map<string, Header[]>();
  for (const row of input.headers) addTo(payments, `${row.company}/${row.document}`, row);
  const paymentOf = (company: string, document: string, month: string): Header | undefined => {
    const found = payments.get(`${company}/${document}`) ?? [];
    if (found.length < 2) return found[0];
    const posted = (row: Header) => row.posting_date.slice(0, 7);
    // Paid can count a payment in a later month than its posting: then the latest one not after that month.
    return found.find((row) => posted(row) === month) ??
      found.filter((row) => posted(row) < month).sort((a, b) => (a.posting_date < b.posting_date ? 1 : -1))[0];
  };
  const ledger = new Map<string, LedgerLine[]>();
  for (const row of input.ledger) addTo(ledger, documentKey(row), row);
  const orderAccounts = new Map<string, Set<string>>();
  for (const row of input.order_accounts) {
    const set = orderAccounts.get(row.order) ?? new Set<string>();
    orderAccounts.set(row.order, set.add(row.account));
  }
  const lists = new Map<string, Map<string, ListedAccount>>();
  for (const row of input.account_list) {
    const list = lists.get(row.chart) ?? new Map<string, ListedAccount>();
    lists.set(row.chart, list.set(row.account, row));
  }
  const migration = new Set(input.migration_types);
  const special = new Set(input.items.filter((row) => row.special_gl).map(documentKey));
  const events = new Map<string, PaidEvent[]>();
  for (const event of input.paid) addTo(events, itemKey(event), event);
  const reversals = new Set(input.paid.filter((event) => event.event_document !== event.document)
    .map((event) => `${event.company}/${event.event_document}`));

  const items = [...input.items].sort((left, right) => compare(itemKey(left), itemKey(right)));
  const byDocument = new Map<string, Item[]>();
  for (const item of items) addTo(byDocument, documentKey(item), item);

  // Credit adds in the buyer's books, debit in the seller's.
  const signed = (item: Item, value: string, currency: string): string => {
    const amount = parseDecimal(value);
    if (amount.coefficient < 0n) throw new Error('Intercompany source amounts must be unsigned');
    return toFixedDecimal(item.debit_credit === (item.side === 'SUPPLIER' ? 'H' : 'S') ? amount : negate(amount), places(currency));
  };
  // `ofLine` false: the accounts against all the party's lines together, for the nature of the document.
  const partsOf = (item: Item, onOrder: string | null, ofLine = true) => accountParts({
    lines: ledger.get(documentKey(item)) ?? [], amount: ofLine ? parseDecimal(signed(item, item.amount, item.currency)) : null,
    local_amount: ofLine ? parseDecimal(signed(item, item.local_amount, companies.get(item.company)!.currency)) : null,
    plus: item.side === 'SUPPLIER' ? 'S' : 'H', onOrder, specialLine: special.has(documentKey(item)), copied: input.accounts_copied,
  });

  // A reversal takes the nature of what it reversed: the earlier of the two documents. Posted on one day, the one with
  // a reversal posting key is the reversal; only where the keys do not tell does the number decide.
  const reversing = (header: Header): boolean =>
    (byDocument.get(documentKey(header)) ?? []).some((row) => REVERSAL_KEYS.has(row.posting_key));
  const originalOf = (header: Header): Header => {
    const other = header.reversal_document
      ? headers.get(documentKey({ company: header.company, year: header.year, document: header.reversal_document })) : undefined;
    if (!other) return header;
    if (other.posting_date !== header.posting_date) return other.posting_date < header.posting_date ? other : header;
    if (reversing(header) !== reversing(other)) return reversing(header) ? other : header;
    return compare(other.document, header.document) < 0 ? other : header;
  };
  const unconfirmed = new Map<string, { chart: string; account: string }>();
  const unlisted = new Set<string>(); // documents given their nature by the route beside an account not on the list
  const natureOf = (item: Item, header: Header): LineNature => {
    const original = originalOf(header);
    if (migration.has(header.type) || migration.has(original.type)) return migrationNature();
    const source = byDocument.get(documentKey(original))?.find((row) => row.side === item.side && row.partner === item.partner) ?? item;
    const ledgerLines = ledger.get(documentKey(source)) ?? [];
    const chart = companies.get(source.company)!.chart;
    const list = lists.get(chart) ?? new Map<string, ListedAccount>();
    const route = bookingRoute(original.awtyp, original.type);
    const others = input.accounts_copied ? otherAccounts(ledgerLines) : [];
    const oneParty = partyCount(ledgerLines) <= 1;
    const found = documentNature({
      parts: partsOf(source, null, false), accounts: list, route, others, oneParty,
      onlyPartnerLine: ledgerLines.every((line) => line.account_type === 'K' || line.account_type === 'D'),
    });
    if (oneParty && ROUTES_THAT_GIVE.has(route) && found.nature !== 'NOT_KNOWN' && others.some((account) => !list.has(account))) {
      unlisted.add(documentKey(item));
    }
    for (const account of found.proposed ? others : []) {
      const entry = list.get(account);
      if (entry && entry.nature !== 'CLEARING' && entry.state !== 'CONFIRMED') unconfirmed.set(`${chart}|${account}`, { chart, account });
    }
    return found;
  };
  // The invoices a payment cleared (AUGBL), or names for a part payment (REBZG).
  // Indexed once: one partner can have thousands of invoices and payments.
  const byClearing = new Map<string, Item[]>();
  const byNumber = new Map<string, Item[]>();
  const holder = (item: Item) => `${item.company}|${item.side}|${sapNumber(item.partner)}`;
  for (const item of items.filter(isInvoice)) {
    if (item.clearing_document) addTo(byClearing, `${holder(item)}|${item.clearing_document}`, item);
    addTo(byNumber, `${holder(item)}|${item.document}`, item);
  }
  const paymentNatureOf = (payment: Item): LineNature => {
    const cleared = payment.clearing_document ? byClearing.get(`${holder(payment)}|${payment.clearing_document}`) ?? [] : [];
    // The load holds no year for the named invoice: the payment's own year first, else the only year with the number.
    const named = byNumber.get(`${holder(payment)}|${payment.invoice_reference}`) ?? [];
    const sameYear = named.filter((invoice) => invoice.year === payment.year);
    const referred = sameYear.length ? sameYear : new Set(named.map((invoice) => invoice.year)).size === 1 ? named : [];
    return paymentNature([...new Set([...cleared, ...referred])].flatMap((invoice) => {
      const header = headers.get(documentKey(invoice));
      return header ? [natureOf(invoice, header)] : [];
    }));
  };

  const lines: Line[] = [];
  const accounts: LineAccount[] = [];
  const points: IntercompanyResult['points'] = [];
  const excluded: IntercompanyResult['excluded'] = [];
  const seen = new Set<string>();

  for (const item of items) {
    const key = itemKey(item);
    if (seen.has(key)) throw new Error('An intercompany item is listed twice');
    seen.add(key);
    const leaveOut = (reason: Exclusion) => excluded.push({ company: item.company, document: item.document, year: item.year, item: item.item, reason });
    const number = sapNumber(item.partner);
    const partner = partners.get(partnerKey(item.side, number));
    if (!partner) { leaveOut('NOT_A_PARTNER'); continue; }
    if (partner.company === item.company) { leaveOut('OWN_PARTNER'); continue; }
    const header = headers.get(documentKey(item));
    const company = companies.get(item.company);
    if (!header || !company) { leaveOut('NO_HEADER'); continue; }
    if (item.debit_credit !== 'S' && item.debit_credit !== 'H') throw new Error('Intercompany debit/credit indicator must be S or H');

    const add = (figure: Figure, amount: string, local_amount: string, month: string, event_document: string,
      nature: LineNature, dated: Pick<Header, 'posting_date' | 'rate_date'> = header): number => lines.push({
      company: item.company, document: item.document, year: item.year, item: item.item, partner_company: partner.company,
      partner_number: number, side: item.side, state: partner.state, figure, ...nature,
      type: header.type, route: nature.nature === 'MIGRATION' ? 'MIGRATION' : bookingRoute(header.awtyp, header.type),
      currency: item.currency, amount, local_currency: company.currency, local_amount, month, event_document,
      posting_date: dated.posting_date, rate_date: dated.rate_date, order: item.order, reference: header.reference,
      cross_company_number: header.cross_company_number, header_text: header.header_text,
      clearing_document: item.clearing_document,
    }) - 1;
    const month = header.posting_date.slice(0, 7);
    const own = (figure: Figure, nature: LineNature) => add(figure, signed(item, item.amount, item.currency),
      signed(item, item.local_amount, company.currency), month, item.document, nature);

    const paid = events.get(key);
    if (paid) {
      const nature = paymentNatureOf(item);
      for (const event of paid) {
        // Paid lines are dated by the payment document, or by its reversal; its translation date gives the EUR rate.
        // A payment that is not in the load gives no date: never the date of the invoice.
        const payment = event.event_document === item.document ? header
          : paymentOf(item.company, event.event_document, event.month) ?? { posting_date: '', rate_date: '' };
        add('PAID', toFixedDecimal(parseDecimal(event.amount), places(event.currency)),
          toFixedDecimal(parseDecimal(event.local_amount), places(company.currency)), event.month, event.event_document, nature, payment);
      }
    } else if (item.special_gl) {
      own('SPECIAL_GL', natureOf(item, header));
    } else if (item.on_account) {
      // Debit plus, as Paid: the opposite of an invoice in the same books.
      const paidSign = (value: string, currency: string) => toFixedDecimal(
        item.debit_credit === 'S' ? parseDecimal(value) : negate(parseDecimal(value)), places(currency));
      add('ON_ACCOUNT', paidSign(item.amount, item.currency), paidSign(item.local_amount, company.currency), month,
        item.document, paymentNatureOf(item));
    } else if (isInvoice(item)) {
      const figure: Figure = item.side === 'SUPPLIER' ? 'BOUGHT' : 'SOLD';
      const nature = natureOf(item, header);
      const index = own(figure, nature);
      const line = lines[index];
      const chain = figure === 'BOUGHT' && line.route === 'SUBCONTRACT_CHAIN';
      for (const part of partsOf(item, chain ? [...(orderAccounts.get(item.order) ?? [])].sort().join(' ') : null)) {
        accounts.push({ line: index, kind: part.kind, account: part.account,
          amount: toFixedDecimal(part.amount, places(item.currency)),
          local_amount: toFixedDecimal(part.local_amount, places(company.currency)) });
      }
      const point = (code: LinePointCode) => points.push({ code, line: index });
      const trade = nature.nature === 'GOODS_SERVICES' || nature.nature === 'NOT_KNOWN';
      if (trade && NOT_TRADING.test(`${header.reference ?? ''} ${header.header_text ?? ''}`)) point('TEXT_SAYS');
      if (trade && figure === 'BOUGHT' && line.route === 'DIRECT_NO_ORDER' && largeRound(parseDecimal(line.amount))) {
        point('NO_ORDER_LARGE_ROUND');
      }
      if (chain && !item.order) point('CHAIN_WITHOUT_ORDER');
      if (unlisted.has(documentKey(item))) point('ACCOUNT_NOT_LISTED');
      if (nature.nature === 'NOT_KNOWN') point('NATURE_NOT_KNOWN');
      else if (nature.nature === 'MIGRATION') point('MIGRATION_ENTRY');
      else if (!trade) point('BOOKED_NOT_PURCHASE');
    } else {
      leaveOut(reversals.has(`${item.company}/${item.document}`) ? 'REVERSAL_DOCUMENT' : 'NOT_IN_A_FIGURE');
    }
  }
  // Paid here cannot differ from the Paid report without a word: a Paid line with no item stops the calculation.
  if ([...events.keys()].some((key) => !seen.has(key))) throw new Error('A Paid line names an item that was not given');
  const matching = matchLines(lines, input.decimals);
  points.push(...matching.points);
  return {
    lines, accounts, pairs: pairsOf(lines, companies), links: matching.links, unlinked: matching.unlinked, points, excluded,
    unconfirmed_accounts: [...unconfirmed.keys()].sort(compare).map((key) => unconfirmed.get(key)!),
  };
}
