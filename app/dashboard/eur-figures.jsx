// What the pages in group currency EUR share: one read of a server answer, the figures with their states, the table
// by company and the rate columns of a line. Nothing is converted or added here.
import { useEffect, useState } from 'react';
import { json } from './api.js';
import { formatMoneyResult } from './compare-model.js';
import { EurAmount } from './eur-parts.jsx';
import { EUR_HELD_BACK, EUR_NOT_AVAILABLE, eurIncompleteText, eurLineRateText } from './eur-view.js';

export const eurTableStyles = `
.eur-table-wrap { position: relative; max-width: 100%; overflow-x: auto; overscroll-behavior-inline: contain; }
.eur-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.eur-table th, .eur-table td { text-align: left; vertical-align: top; }
.eur-table .amount { text-align: right; }
.eur-table .eur-amount { align-items: flex-end; }
/* Inside its own scroll box a header that sticks would stand in the middle of the rows. */
.report-frame .eur-table thead th { position: static; }
.eur-scope { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; }
`;

// A company or total with no line converted has no amount: it is incomplete, never zero.
export const EUR_CELL_STATES = Object.freeze({ ready: 'ready', incomplete: 'incomplete', none: 'incomplete' });

// One answer with EUR figures. `url` null reads nothing. `key` changes when it has to be read again. An answer to
// another address or an earlier run is never handed out.
export function useEurRead(url, key) {
  const asked = `${key} ${url}`;
  const waiting = { data: null, error: null, loading: Boolean(url) };
  const [state, setState] = useState({ asked, ...waiting });
  useEffect(() => {
    const controller = new AbortController();
    setState({ asked, ...waiting });
    if (!url) return undefined;
    json(url, { signal: controller.signal })
      .then((data) => {
        if (!data?.eur) throw new Error('The service returned no EUR figures.');
        if (!controller.signal.aborted) setState({ asked, data, error: null, loading: false });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setState({ asked, data: null, error, loading: false });
      });
    return () => controller.abort();
  }, [url, key]);
  return state.asked === asked ? state : waiting;
}

// For a report that pages grouped EUR rows: one row says whether EUR can be chosen and which rate type it holds.
// `url` null reads nothing: `unasked` then says why there is nothing to ask, once that is known, and is null while the
// report is still loading. A changed rate type reads again and is remembered, so the page can say so.
export function useEurProbe(url, unasked = null) {
  const [run, setRun] = useState(0);
  const [rateChanged, setRateChanged] = useState(false);
  const asked = `${run} ${url}`;
  const [state, setState] = useState({ asked: null });
  useEffect(() => {
    if (!url) return undefined;
    const controller = new AbortController();
    json(url, { signal: controller.signal })
      .then((data) => {
        if (!Array.isArray(data?.value)) throw new Error('The service returned no EUR rows.');
        if (!controller.signal.aborted) setState({ asked, rateType: data.value[0]?.rate_type ?? null, error: null });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setState({ asked, rateType: null, error });
      });
    return () => controller.abort();
  }, [url, run]);
  let current = state.asked === asked ? state : null;
  if (!url) current = unasked ? { rateType: null, error: unasked } : null;
  return {
    loading: !current,
    ready: Boolean(current && !current.error),
    rateType: current?.rateType ?? null,
    error: current?.error ?? null,
    run,
    rateChanged,
    reload: () => setRun((value) => value + 1),
    onRateChanged: () => { setRateChanged(true); setRun((value) => value + 1); },
    forget: () => setRateChanged(false),
  };
}

// The report holds nothing for this selection, so there is no EUR view to ask for.
export const EUR_NOTHING_PUBLISHED = Object.freeze({ code: 'EurNothingPublished' });

export const eurRefused = (error) => ['EurNotAvailable', 'EurHeldBack', 'EurNothingPublished'].includes(error?.code);

export function eurReason(error) {
  if (error?.code === 'EurHeldBack') return EUR_HELD_BACK;
  if (error?.code === 'EurNotAvailable') return EUR_NOT_AVAILABLE;
  if (error?.code === 'EurNothingPublished') return 'Nothing is published for this selection, so there is no EUR view.';
  return 'EUR could not be checked';
}

export function money(amount, currency, preferences) {
  if (amount === null || amount === undefined || amount === '') return null;
  const result = formatMoneyResult(amount, { currency, preferences, display: 'exact', currencyDisplay: 'iso-before' });
  return result.ok ? result.text : null;
}

export const usedTypes = (eur) => (eur.used_types ?? []).map((used) => ({ rateType: used.rate_type, currencies: used.currencies }));

// A month, a source or any cell that does not list what is missing itself.
export function EurCell({ cell, preferences }) {
  return <EurAmount state={EUR_CELL_STATES[cell.state] ?? 'ready'} amount={money(cell.total, 'EUR', preferences)} />;
}

// What could not be converted, in words, over the chosen companies (`company` empty) or for one of them.
export function eurShortfall({ eur, cell, company = '', preferences }) {
  const notConverted = (eur.not_converted ?? [])
    .filter((item) => (item.company_code ?? '') === company)
    .map((item) => ({ amount: money(item.amount, item.currency, preferences) ?? `${item.currency} ${item.amount}`, lines: item.lines }));
  return eurIncompleteText({
    rateType: eur.rate_type,
    converted: cell.state === 'incomplete' ? money(cell.total, 'EUR', preferences) : null,
    notConverted,
  });
}

// One figure: over the chosen companies (`company` empty) or of one company, with what could not be converted.
export function EurFigure({ eur, cell, company = '', preferences }) {
  return (
    <EurAmount state={EUR_CELL_STATES[cell.state] ?? 'ready'} amount={money(cell.total, 'EUR', preferences)}
      detail={eurShortfall({ eur, cell, company, preferences })} />
  );
}

export function EurCompanies({ eur, preferences, measure }) {
  return (
    <div className="eur-table-wrap" role="region" aria-label={`${measure} in EUR by company`} tabIndex={0}>
      <table className="plain-table eur-table">
        <thead><tr><th scope="col">Company</th><th scope="col" className="amount">{measure}, EUR</th><th scope="col" className="amount">Lines</th></tr></thead>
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

// A grouped row of a report: its EUR amount with the state, and the lines that have no rate.
export function eurGroupAmount(row, preferences) {
  const missing = Number(row.lines_without_rate) || 0;
  return (
    <EurAmount state={EUR_CELL_STATES[row.eur_status] ?? 'ready'} amount={money(row.amount_eur, 'EUR', preferences)}
      detail={missing ? `${missing} ${missing === 1 ? 'line has' : 'lines have'} no EUR rate` : null} />
  );
}

// The rate the line was converted at, as the server names it: none for an amount that was EUR already.
function lineRate(row) {
  if (row.rate === null || row.rate === undefined || row.rate === '') return '—';
  const [from, to] = [row.rate_factor_from, row.rate_factor_to];
  const factors = from && to && !(Number(from) === 1 && Number(to) === 1) ? `, factors ${from} to ${to}` : '';
  return `${row.rate}${factors}`;
}

// The EUR amount, the original beside it and the rate, for the lines of any report. `datesField` dates the original.
export function eurAmountColumns(preferences, datesField) {
  return [
    { key: 'amount_eur', label: 'EUR amount', amount: true, render: (row) => lineAmount(row, preferences) },
    { key: 'original_amount', label: 'Original amount', amount: true,
      typed: { role: 'amount', isoField: 'original_currency', companyField: 'company_code', basis: 'ORIGINAL', datesField } },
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

export const EUR_AMOUNT_FIELDS = Object.freeze(['amount_eur', 'original_amount', 'original_currency', 'rate_type', 'rate', 'rate_valid_from', 'eur_date']);
export const EUR_FIELD_TYPES = Object.freeze({
  rate_valid_from: 'date', eur_date: 'date', amount_eur: 'amount', original_amount: 'amount', rate: 'amount',
});
