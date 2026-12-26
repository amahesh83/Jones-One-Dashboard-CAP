// The overview's pair table as a file (specification piece 10). It is made from the answer the screen gets, so a book a
// person does not hold is empty here too, and in group EUR a figure that is not complete has no amount. Each company's
// country is added, where the load holds it.
import type { Kind, Sheet } from './files.ts';

const AMOUNTS = ['sold', 'bought', 'difference', 'paid', 'not_known_sold', 'not_known_bought', 'migration_sold', 'migration_bought'];

const invoiceLines = (count: number) => `${count} ${count === 1 ? 'line' : 'lines'}`;

/** What the group partner list took out of the books held, so that nothing leaves the report unsaid. */
function leftOut(answer: any): string {
  if (!answer.outside.length) return 'none';
  if (!answer.group_eur) {
    return answer.outside.map((row: any) => `${row.currency} ${row.amount} (${invoiceLines(row.lines)})`).join('; ');
  }
  const { state, total, lines, lines_without_rate } = answer.outside_eur;
  return state === 'ready' ? `EUR ${total} (${invoiceLines(lines)})`
    : `incomplete (${invoiceLines(lines)}, ${lines_without_rate} not converted)`;
}

export function pairSheet(answer: any, missing: string[], countries: Map<string, string>, user: string): Sheet {
  const eur = answer.group_eur;
  const figures = eur ? AMOUNTS.map((name) => `${name}_eur`) : AMOUNTS;
  const text = (...names: string[]): [string, Kind][] => names.map((name) => [name, 'text']);
  const columns: Sheet['columns'] = [
    ...text('seller', 'seller_country', 'buyer', 'buyer_country', eur ? 'booked_currency' : 'currency', 'state', 'books',
      'compared', 'outcome', 'outcome_reason'),
    ...[...figures, 'migration_entries'].map((name): [string, Kind] => [name, 'amount']),
    ...(eur ? text('incomplete') : []),
  ];
  let unconverted = 0;
  const rows = answer.pairs.map((pair: any) => {
    const cells: Record<string, any> = Object.fromEntries((pair.eur ?? []).map((cell: any) => [cell.name, cell.eur]));
    const amounts = AMOUNTS.map((name, i) => {
      if (!eur) return [figures[i], pair[name]];
      if (name === 'difference') return [figures[i], pair.eur_difference];
      return [figures[i], cells[name]?.state === 'ready' ? cells[name].total : null];
    });
    unconverted += (pair.eur ?? []).reduce((count: number, cell: any) => count + cell.eur.lines_without_rate, 0);
    return {
      seller: pair.seller, seller_country: countries.get(pair.seller) ?? '',
      buyer: pair.buyer, buyer_country: countries.get(pair.buyer) ?? '',
      currency: pair.currency, booked_currency: pair.currency, state: pair.state, books: pair.access,
      compared: pair.compared ? 'yes' : 'no', outcome: pair.outcome, outcome_reason: pair.outcome_reason,
      migration_entries: String(pair.migration_count),
      ...Object.fromEntries(amounts),
      incomplete: Object.keys(cells).filter((name) => cells[name].state !== 'ready').join(' '),
    };
  });
  const changed = [answer.account_list_changed && 'account list', answer.partner_list_changed && 'group partner list']
    .filter(Boolean).join(', ');
  return {
    columns, rows,
    about: [
      ['product', 'Jones One Dashboard'],
      ['view', `Intercompany: pairs of companies${eur ? ' in EUR' : ''}`],
      ['definition', 'Goods and services each company booked as sold and as bought, by pair, document currency and state. '
        + 'A blank amount is none, or is of a book you do not hold (column books). Whether a pair agrees is decided in the '
        + 'currency the invoices were booked in.'],
      ['data_version', String(answer.version)],
      ['companies', answer.companies.join(' ')],
      ['companies_not_published', missing.join(' ') || 'none'],
      ['amounts_in', eur ? 'EUR' : 'document currency'],
      ...(eur ? [['rate_type', eur.rate_type], ['date_rule', eur.date_rule], ['lines_without_rate', String(unconverted)]] as [string, string][] : []),
      ['left_out_by_group_partner_list', leftOut(answer)],
      ['changed_since_built', changed || 'none'],
      ['exported_at', new Date().toISOString()],
      ['exported_by', user],
      ['row_count', String(rows.length)],
      ['status', 'unaudited management information'],
    ],
  };
}
