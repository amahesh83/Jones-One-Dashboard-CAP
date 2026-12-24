// The synthetic case put through the code, in the shape of expected.json.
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
