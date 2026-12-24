// The synthetic case put through the code, in the shape of expected.json.
import { addDecimal, parseDecimal, toFixedDecimal } from '../../srv/measures/decimal.ts';
import { calculateIntercompany } from '../../srv/measures/intercompany.ts';
import { booksDiffer } from '../../srv/measures/intercompany-pairs.ts';
import { recognisePartners, sapNumber, SIGNS } from '../../srv/measures/intercompany-partners.ts';

const keyOf = (row) => `${row.company}/${row.document}/${row.item}`;

export function recognise(input) {
  const lineTradingPartner = new Map(input.ledger.map((row) => [keyOf(row), row.trading_partner]));
  const numbers = new Map(input.partners.map((row) => [`${row.side}/${sapNumber(row.number)}`, {
    side: row.side, number: row.number, trading_partner: row.trading_partner,
    flag_values: row.flag ? row.flag.split('|') : [], account_group: row.account_group,
    linked_supplier: row.linked_supplier, line_trading_partners: [],
  }]));
  for (const item of input.items) {
    const found = numbers.get(`${item.side}/${sapNumber(item.partner)}`);
    const partner = lineTradingPartner.get(keyOf(item));
    if (found && partner) found.line_trading_partners.push(partner);
  }
  const groups = (side) => input.account_groups.filter((row) => row.side === side).map((row) => row.account_group);
  return recognisePartners({
    companies: input.companies, numbers: [...numbers.values()], finance: input.finance_list, flag: 'COPIED',
    signs: { use: SIGNS, account_groups: groups('SUPPLIER'), customer_account_groups: groups('CUSTOMER') },
  });
}

const DECIMALS = { EUR: 2, GBP: 2, CHF: 2, USD: 2, BHD: 3, JPY: 0 };

export function calculate(input) {
  return calculateIntercompany({
    companies: input.companies.map((row) => ({ ...row, chart: '', has_postings: row.has_postings === 'Y' })),
    decimals: DECIMALS, partners: recognise(input).partners,
    headers: input.documents.map((row) => ({ ...row, rate_date: row.posting_date })),
    items: input.items.map((row) => ({ ...row, invoice_reference: '', on_account: row.on_account === 'Y' })),
    ledger: input.ledger, order_accounts: input.order_accounts, paid: input.paid_events, accounts_copied: true,
    account_list: input.account_list.map((row) => ({ ...row, chart: '' })),
    migration_types: input.migration_document_types.map((row) => row.document_type),
  });
}

// Exact total of amounts that have the same number of decimal places.
const total = (amounts) => toFixedDecimal(amounts.reduce((sum, amount) => addDecimal(sum, parseDecimal(amount)),
  parseDecimal('0')), (amounts[0].split('.')[1] ?? '').length);
const rowOf = (line) => `${line.company}/${line.document}/${line.item}`;

// The result in the shape of expected.json.
export function shaped(result) {
  const figures = new Map();
  for (const line of result.lines) {
    if (line.figure === 'SPECIAL_GL') continue;
    const head = [line.figure, line.company, line.partner_company, line.state, line.currency, line.nature];
    const found = figures.get(head.join('|')) ?? { head, amounts: [], rows: [] };
    figures.set(head.join('|'), found);
    found.amounts.push(line.amount);
    found.rows.push(line.event_document === line.document ? rowOf(line) : `${rowOf(line)}@${line.event_document}`);
  }
  const accounts = new Map();
  for (const part of result.accounts) {
    const line = result.lines[part.line];
    const head = [line.figure, line.company, line.partner_company, line.state, line.currency].join('|');
    const groups = accounts.get(head) ?? new Map();
    accounts.set(head, groups);
    const key = `${part.kind}|${part.account}`;
    groups.set(key, [...(groups.get(key) ?? []), part.amount]);
  }
  return {
    figures: [...figures.values()].map(({ head: [figure, company, partner, state, currency, nature], amounts, rows }) => (
      { figure, company, partner, state, currency, nature, amount: total(amounts), rows: rows.sort() })),
    accounts: new Map([...accounts].map(([head, groups]) => [head, [...groups].map(([key, amounts]) => {
      const [kind, account] = key.split('|');
      return { kind, account, amount: total(amounts) };
    })])),
    excluded: [
      ...result.excluded.map((row) => ({ row: rowOf(row), reason: row.reason })),
      ...result.lines.filter((line) => line.figure === 'SPECIAL_GL').map((line) => ({ row: rowOf(line), reason: 'SPECIAL_GL' })),
    ],
    pairs: result.pairs.map((pair) => ({
      seller: pair.seller, buyer: pair.buyer, currency: pair.currency, state: pair.state, bought: pair.bought, sold: pair.sold,
      notKnownBought: pair.not_known_bought, notKnownSold: pair.not_known_sold, paid: pair.paid, difference: pair.difference,
      result: pair.result, reason: pair.reason || null, otherState: pair.other_state,
    })),
    links: result.links.map((link) => ({ buyer: link.buyer.map((i) => rowOf(result.lines[i])),
      seller: link.seller.map((i) => rowOf(result.lines[i])), rule: link.rule, difference: link.difference })),
    unlinked: Object.fromEntries(['SEVERAL', 'NONE', 'MIGRATION'].map((label) => [label,
      result.unlinked.filter((row) => row.label === label).map((row) => rowOf(result.lines[row.line])).sort()])),
    points: [
      ...result.points.map((point) => `${point.code} ${rowOf(result.lines[point.line])}`),
      ...result.excluded.filter((row) => row.reason === 'OWN_PARTNER').map((row) => `OWN_PARTNER ${rowOf(row)}`),
      ...result.unconfirmed_accounts.map((row) => `ACCOUNT_NOT_CONFIRMED ${row.account}`),
      ...result.pairs.filter(booksDiffer).map((pair) => `BOOKS_DIFFER ${pair.seller}/${pair.buyer}/${pair.currency}/${pair.state}`),
    ],
  };
}
