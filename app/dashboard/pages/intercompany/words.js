// What the intercompany screen says (docs/measures/intercompany.md) and how it arranges an answer. Pure functions only:
// no amount is added up or converted here, and no document number or text is in any message.

export const NATURES = [
  ['GOODS_SERVICES', 'Goods and services'], ['DIVIDEND', 'Dividend'], ['LOAN', 'Loan'], ['OTHER', 'Other'],
  ['MIGRATION', 'Migration entries'], ['NOT_KNOWN', 'Not known'],
];
export const natureWords = (nature) => (nature === 'ALL' ? 'All booked'
  : NATURES.find(([code]) => code === nature)?.[1] ?? nature);

const REASONS = {
  SEVERAL_NATURES: 'accounts of more than one nature',
  ACCOUNT_NOT_LISTED: 'account not in the list',
  SEVERAL_PARTIES: 'several parties in one document',
  NOT_WORKED_OUT: 'could not be worked out',
  NOT_COPIED: 'not copied in this load',
  NOTHING_CLEARED: 'a payment that cleared nothing',
};
const DIRECTIONS = { PAYABLE: 'payable', RECEIVABLE: 'receivable' };
export const reasonWords = (reason) => REASONS[reason] ?? String(reason || '').toLowerCase().replaceAll('_', ' ');
export const directionWords = (direction) => DIRECTIONS[direction] ?? String(direction || '').toLowerCase();

export const stateWords = (state) => (state === 'CONFIRMED' ? 'Confirmed' : 'To be confirmed');

const OUTCOMES = {
  AGREES: 'Agrees', DIFFERS: 'Differs', BUYER_ONLY: "In the buyer's book only", SELLER_ONLY: "In the seller's book only",
  NOT_SETTLED: 'Not settled: too much is not known', SMALL: 'Too small to compare',
};
const CANNOT = { NOT_LOADED: 'the other company is not in this load', MIGRATION_ONLY: 'migration entries only' };

export function outcomeWords(row) {
  if (row.access !== 'BOTH') return 'Needs both books';
  if (!row.compared) return 'Not compared';
  if (row.outcome === 'CANNOT_COMPARE') return `Cannot compare${CANNOT[row.outcome_reason] ? `: ${CANNOT[row.outcome_reason]}` : ''}`;
  return OUTCOMES[row.outcome] ?? 'Not compared';
}

export const NO_ACCESS = 'You do not have access to this company';
/** Whether the person holds the book a figure is in: a sale is in the seller's, a purchase or payment in the buyer's. */
export const holds = (row, figure) => row.access === 'BOTH' || row.access === (figure === 'SOLD' ? 'SELLER' : 'BUYER');

export const pairKey = (row) => [row.seller, row.buyer, row.currency, row.state].join('|');
export const splitPairs = (pairs) => [pairs.filter((row) => row.compared), pairs.filter((row) => !row.compared)];

export function pairCounts(pairs) {
  const compared = pairs.filter((row) => row.compared);
  const both = compared.filter((row) => row.access === 'BOTH');
  return { agree: both.filter((row) => row.outcome === 'AGREES').length, both: both.length, one: compared.length - both.length };
}

// The booked invoices, one table for each company currency and state, one line for each nature (and each reason a
// nature is not known), then all booked. Migration entries and natures with nothing are left out; "Not known" never is.
export function bookTables(totals) {
  const tables = new Map();
  for (const row of totals) {
    const key = `${row.currency}|${row.state}`;
    const table = tables.get(key) ?? { key, currency: row.currency, state: row.state, cells: new Map() };
    tables.set(key, table);
    const line = `${row.nature}|${row.reason ?? ''}`;
    const cells = table.cells.get(line) ?? { nature: row.nature, reason: row.reason ?? '' };
    cells[row.figure] = { amount: row.amount, lines: row.lines };
    table.cells.set(line, cells);
  }
  const place = (nature) => (nature === 'ALL' ? NATURES.length : NATURES.findIndex(([code]) => code === nature));
  return [...tables.values()]
    .sort((a, b) => (a.currency + a.state < b.currency + b.state ? -1 : 1))
    .map(({ cells, ...table }) => {
      const rows = [...cells.values()];
      if (!rows.some((row) => row.nature === 'NOT_KNOWN')) rows.push({ nature: 'NOT_KNOWN', reason: '', none: true });
      rows.sort((a, b) => place(a.nature) - place(b.nature) || (a.reason < b.reason ? -1 : 1));
      return { ...table, rows };
    });
}

export const rowWords = (row) => (row.reason ? `${natureWords(row.nature)}: ${reasonWords(row.reason)}` : natureWords(row.nature));

const POINTS = {
  TEXT_SAYS: 'The text says dividend, loan or interest, the account does not',
  NO_ORDER_LARGE_ROUND: 'Large round amounts with no order',
  CHAIN_WITHOUT_ORDER: 'Subcontract chain without an order',
  BOOKED_NOT_PURCHASE: 'Booked as an invoice, but not a purchase',
  NATURE_NOT_KNOWN: 'Nature not known',
  MIGRATION_ENTRY: 'Migration entries',
  ACCOUNT_NOT_LISTED: 'Account not in the list',
  ACCOUNT_NOT_CONFIRMED: 'Account not confirmed by Finance',
  DIFFERENT_MONTHS: 'Matched documents in different months',
  DIFFERENT_NATURES: 'Matched documents with different natures',
  OWN_PARTNER: 'A company as its own supplier or customer',
  NOT_CONFIRMED: 'Group company not confirmed',
  TRADING_PARTNER_ONLY: 'Trading partner without a second sign',
  MISSED_BY_CLASS: 'Group company the supplier classes miss',
  TRADING_PARTNER_CONFLICT: 'Signs point to different companies',
  FLAG_NOT_SET: 'Internal flag not set',
  UNKNOWN_FLAG_VALUE: 'Internal flag with an unknown value',
  UNKNOWN_IC_NUMBER: 'IC number with no company',
  UNKNOWN_FINANCE_COMPANY: 'Finance list names an unknown company',
};
export const pointWords = (code) => POINTS[code] ?? String(code).toLowerCase().replaceAll('_', ' ');

const MATCHES = {
  CROSS_COMPANY_NUMBER: 'Linked by the cross-company number', REFERENCE: 'Linked by the reference',
  SAME_AMOUNT: 'Possible match: same amount', SEVERAL: 'Several possible matches', NONE: 'No partner document',
  MIGRATION: 'Migration entry, not matched',
};
export const matchWords = (label) => MATCHES[label] ?? String(label);

export const HELD_BACK = { ON_ACCOUNT: 'Paid on account', SPECIAL_GL: 'Awaiting release or retention (special G/L)' };

export function errorWords(error) {
  const status = error?.status;
  if (status === 401 || error?.requiresSignIn) return 'Sign in again.';
  if (status === 403) return 'You do not have access.';
  if (status === 404) return 'This item is not available.';
  if (status === 409 || error?.code === 'VersionChanged') return 'The data has changed. Refresh.';
  if (status === 424) return 'The intercompany report has not been published for these companies.';
  return 'Could not load. Try again.';
}
