// Committed in group currency EUR (decision 37): the server's figures, its rate type and date rule, and its reasons
// when it has none. Nothing is converted or added here, and no other currency stands under a EUR label.
import { useEffect, useState } from 'react';
import { json, text } from '../../api.js';
import { formatMoneyResult } from '../../compare-model.js';
import { EurAmount } from '../../eur-parts.jsx';
import { EUR_HELD_BACK, EUR_NOT_AVAILABLE, eurIncompleteText, eurLineRateText } from '../../eur-view.js';

const SERVICE = 'odata/v4/committed/';
// A company or total with no line converted has no amount: it is incomplete, never zero.
const STATES = Object.freeze({ ready: 'ready', incomplete: 'incomplete', none: 'incomplete' });

// Read in company currency too: Group EUR can be chosen only when the server has it.
export function useEurSummary(view, period, reload) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  useEffect(() => {
    const controller = new AbortController();
    setState({ data: null, error: null, loading: !period?.invalid });
    if (period?.invalid) return undefined;
    const dates = period ? `,date_from=${period.from},date_to=${period.to}` : '';
    json(`${SERVICE}summary(companies=${text(view.companies)}${dates},currency_view='EUR')`, { signal: controller.signal })
      .then((data) => {
        if (!data?.eur) throw new Error('The service returned no EUR figures.');
        if (!controller.signal.aborted) setState({ data, error: null, loading: false });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setState({ data: null, error, loading: false });
      });
    return () => controller.abort();
  }, [view, reload]);
  return state;
}

export function eurReason(error) {
  if (error?.code === 'EurHeldBack') return EUR_HELD_BACK;
  if (error?.code === 'EurNotAvailable') return EUR_NOT_AVAILABLE;
  return 'EUR could not be checked';
}

function money(amount, currency, preferences) {
  if (amount === null || amount === undefined || amount === '') return null;
  const result = formatMoneyResult(amount, { currency, preferences, display: 'exact', currencyDisplay: 'iso-before' });
  return result.ok ? result.text : null;
}

// One figure: over the chosen companies (`company` empty) or of one company, with what could not be converted.
export function EurFigure({ eur, cell, company = '', preferences }) {
  const notConverted = (eur.not_converted ?? [])
    .filter((item) => (item.company_code ?? '') === company)
    .map((item) => ({ amount: money(item.amount, item.currency, preferences) ?? `${item.currency} ${item.amount}`, lines: item.lines }));
  const detail = eurIncompleteText({
    rateType: eur.rate_type,
    converted: cell.state === 'incomplete' ? money(cell.total, 'EUR', preferences) : null,
    notConverted,
  });
  return <EurAmount state={STATES[cell.state] ?? 'ready'} amount={money(cell.total, 'EUR', preferences)} detail={detail} />;
}

export function EurCompanies({ eur, preferences }) {
  return (
    <div className="committed-eur-wrap" role="region" aria-label="Committed in EUR by company" tabIndex={0}>
      <table className="plain-table committed-eur-table">
        <thead><tr><th scope="col">Company</th><th scope="col" className="amount">Committed, EUR</th><th scope="col" className="amount">Lines</th></tr></thead>
        <tbody>
          {eur.companies.map((row) => (
            <tr key={row.company_code}>
              <th scope="row">{row.company_code}</th>
              <td className="amount"><EurFigure eur={eur} cell={row} company={row.company_code} preferences={preferences} /></td>
              <td className="amount">{row.lines}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// A line's EUR amount. Zero that needed no rate says so; a state not known here still shows what the line holds.
function lineAmount(row, preferences) {
  if (row.eur_status === 'no_rate_needed') {
    return (
      <span className="eur-amount">
        <span>{money(row.amount_eur ?? '0.00', 'EUR', preferences) ?? '—'}</span>
        <span className="eur-detail">No rate needed</span>
      </span>
    );
  }
  if (row.eur_status === 'missing_rate') return <EurAmount state="no-rate" />;
  return money(row.amount_eur, 'EUR', preferences) ?? '—';
}

// The rate the line was converted at, as the server names it: none for an amount that was EUR already.
function lineRate(row) {
  if (row.rate === null || row.rate === undefined || row.rate === '') return '—';
  const [from, to] = [row.rate_factor_from, row.rate_factor_to];
  const factors = from && to && !(Number(from) === 1 && Number(to) === 1) ? `, factors ${from} to ${to}` : '';
  return `${row.rate}${factors}`;
}

export function eurColumns(preferences) {
  return [
    { key: 'company_code', label: 'Company' },
    { key: 'document_date', label: 'PO document date' },
    { key: 'document_key', label: 'Document key' },
    { key: 'line_key', label: 'Line key' },
    { key: 'category', label: 'Category' },
    { key: 'amount_eur', label: 'EUR amount', amount: true,
      render: (row) => lineAmount(row, preferences) },
    { key: 'original_amount', label: 'Original amount', amount: true,
      typed: { role: 'amount', isoField: 'original_currency', companyField: 'company_code', basis: 'ORIGINAL', datesField: 'document_date' } },
    { key: 'original_currency', label: 'Original currency' },
    { key: 'rate_type', label: 'Rate type',
      render: (row) => eurLineRateText({
        rateType: row.rate_type, usedType: row.rate_type_used || row.rate_type, currency: row.original_currency,
        fromEur: row.rate_direction === 'opposite',
      }) },
    { key: 'rate', label: 'Rate', render: lineRate },
    { key: 'rate_valid_from', label: 'Rate valid from' },
    { key: 'eur_date', label: 'Rate date' },
  ];
}
