// The intercompany report in group currency EUR (specification 5.2). The figures, states and rates are the service's;
// nothing is converted or added here. The parts are the ones every page with EUR uses; only the field names differ.
import { createContext, useContext } from 'react';
import { datedText } from '../../date-format.js';
import { EurFigure, eurAmountColumns, money } from '../../eur-figures.jsx';

/** `rate_type` and the reader's number settings while the page shows EUR; null otherwise. */
export const Eur = createContext(null);

/** One figure as the service gives it: the converted part, what it leaves out and whether it is complete. */
export function EurValue({ part }) {
  const { rate_type, preferences } = useContext(Eur);
  if (!part) return <span className="intercompany-none">—</span>;
  return <EurFigure eur={{ rate_type, not_converted: part.not_converted }} cell={part} preferences={preferences} />;
}

/** A EUR amount the service worked out whole, such as a difference of two complete figures. */
export function EurText({ value }) {
  const { preferences } = useContext(Eur);
  return money(value, 'EUR', preferences) ?? <span className="intercompany-none">—</span>;
}

const day = (value) => (value ? datedText(value) : '—');

// A line of this report under the names of the shared EUR columns.
function shared(row, rateType) {
  let status = 'converted';
  if (row.missing_reason === 'no_rate_needed') status = 'no_rate_needed';
  else if (row.amount_eur === null || row.amount_eur === undefined) status = 'missing_rate';
  return { ...row, original_currency: row.currency, rate_type: rateType, eur_status: status };
}

/** The line columns with the EUR amount before the original one, and the rate after it. */
export function eurLineColumns(columns, { rate_type, preferences }) {
  const from = Object.fromEntries(eurAmountColumns(preferences).map((column) => [column.key, column]));
  const taken = (key) => ({ ...from[key], render: (row) => from[key].render(shared(row, rate_type)) });
  const extra = [
    taken('rate_type'),
    taken('rate'),
    { key: 'rate_valid_from', label: 'Rate valid from', render: (row) => day(row.rate_valid_from) },
    { key: 'eur_date', label: 'Rate date',
      render: (row) => `${day(row.eur_date)}${row.eur_date_source === 'posting' ? ' (posting date)' : ''}` },
  ];
  return columns.flatMap((column) => (column.key === 'amount'
    ? [taken('amount_eur'), { ...column, label: 'Original amount' }, ...extra]
    : [column]));
}
