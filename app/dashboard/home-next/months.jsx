// One company month by month: Invoiced, Paid and Committed. In Group EUR a non-EUR company also shows its
// books-currency Invoiced column, read from the server's paired series at the shown Invoiced version and rate type.
import { useEffect, useState } from 'react';
import { read } from '../compare-data.js';
import { invoicedDrillHash, monthLabel } from '../home-company-first.js';
import { invoicedMonthDrillHash } from './drill.js';
import { moneyText } from './money.js';
import { invoicedPairUrl, pairView } from './pair-model.js';
import { isShort, readSeries } from './trend.jsx';
import { chartView } from './trend-model.js';

// One answer for the books-currency Invoiced column. `url` null reads nothing, and an answer for another address
// is never handed out. A failed answer leaves the other columns working.
function useInvoicedPair(url) {
  const [attempt, setAttempt] = useState(0);
  const key = url ? `${attempt} ${url}` : null;
  const [answer, setAnswer] = useState({ key: null, loading: false, data: null, error: null });
  useEffect(() => {
    if (!url) return undefined;
    let current = true;
    const controller = new globalThis.AbortController();
    setAnswer({ key, loading: true, data: null, error: null });
    read(url, controller.signal)
      .then((data) => {
        if (current) setAnswer({ key, loading: false, data, error: null });
      })
      .catch((error) => {
        if (current) setAnswer({ key, loading: false, data: null, error });
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, [url, key]);
  const retry = () => setAttempt((value) => value + 1);
  if (!url) return { loading: false, data: null, error: null, retry };
  if (answer.key !== key) return { loading: true, data: null, error: null, retry };
  return { loading: answer.loading, data: answer.data, error: answer.error, retry };
}

export function Months({ series, company, canGoBack, onBack, preferences, wholeMonths, eur = false, view = null }) {
  const shown = readSeries(series);
  const loading = shown.some((item) => item.loading);
  const problems = shown.filter((item) => item.message);
  const drawable = shown.filter((item) => item.drawable);
  const invoicedItem = eur ? shown.find((item) => item.key === 'invoiced') : null;
  const invoicedFigure = invoicedItem?.figure?.kind === 'eur' ? invoicedItem.figure : null;
  const pairUrl = eur && invoicedFigure && company?.code
    ? invoicedPairUrl({
      company: company.code, version: invoicedFigure.version, rateType: invoicedFigure.eur?.rate_type,
      from: view?.from, to: view?.to,
    }) : null;
  const pairState = useInvoicedPair(pairUrl);
  const pair = pairUrl ? pairView(pairState, {
    company: company.code, version: invoicedFigure?.version, rateType: invoicedFigure?.eur?.rate_type,
  }) : { kind: 'none' };
  const pairBooks = pair.kind === 'books' ? pair : null;
  const pairNote = ['refused', 'stale', 'unavailable'].includes(pair.kind) ? pair : null;
  const viewMonths = !loading && drawable.length ? chartView(drawable.map((item) => ({ key: item.key, data: item.state.data })),
    [company.code], { [company.code]: company.currency }, null, eur) : null;
  const months = viewMonths?.kind === 'months' ? viewMonths : null;
  const columns = months ? shown.filter((item) => months.keys.includes(item.key)) : [];
  const tableColumns = columns.flatMap((item) => {
    const column = { key: item.key, label: `${item.label}, ${months.currency}`, item };
    if (item.key !== 'invoiced' || !months || !pairBooks) return [column];
    return [column, { key: 'invoiced-books', label: pairBooks.label, item: null }];
  });
  // A Group EUR month links at the same rate type and version as the figure above, or is not a link at all.
  const monthHref = (month, values) => {
    if (!values.invoiced) return null;
    if (eur) {
      return invoicedFigure ? invoicedMonthDrillHash({
        company: company.code, month, eur: true,
        rateType: invoicedFigure.eur?.rate_type, version: invoicedFigure.version,
      }) : null;
    }
    return invoicedDrillHash({ company: company.code, month, basis: 'LOCAL', currency: months.currency });
  };
  const moneyIn = (total, currency) => moneyText({ total, currency }, preferences, 'exact');
  const money = (total) => moneyIn(total, months.currency);
  // The last line is the server's total for the period, the one the figure above shows; nothing is added here.
  const totalOf = (item) => {
    if (item.figure.kind === 'eur') return item.figure.cell;
    return item.figure.kind === 'amounts' ? item.figure.amounts.find((row) => row.currency === months.currency) ?? null : null;
  };
  // A EUR month or total with a line not converted says so, and never reads as zero.
  const written = (value) => {
    if (!isShort(value)) return money(value.total);
    return value.state === 'none' ? 'Incomplete' : `${money(value.total)} incomplete`;
  };
  const missingBooks = () => {
    const reason = `No ${pairBooks.booksCurrency} Invoiced amount for this month`;
    return (
      <span title={reason}>
        <span aria-hidden="true">–</span>
        <span className="visually-hidden">{reason}</span>
      </span>
    );
  };
  const totalReason = pairBooks
    ? `No ${pairBooks.booksCurrency} total available: the server does not provide one, and amounts are not added in the browser`
    : '';
  return (
    <section className="hn-panel hn-by-month" aria-label="Month by month">
      <div className="hn-panel-head">
        <h2>Month by month</h2>
        {canGoBack && <button type="button" className="hn-link" onClick={onBack}>Back to all companies</button>}
      </div>
      {loading && <span className="hn-wait hn-plot-wait" aria-hidden="true" />}
      {!loading && problems.map((item) => (
        <p className="hn-text" key={item.key}>
          {shown.length > 1 ? `${item.label}: ` : ''}{item.message}{' '}
          {item.action && <button type="button" className="hn-link"
            onClick={item.action === 'retry' ? item.onRetry : item.onReload}>{item.action === 'retry' ? 'Try again' : 'Refresh'}</button>}
        </p>
      ))}
      {pairNote && (
        <p className="hn-text hn-pair-note" role="status">
          Books-currency Invoiced column unavailable: {pairNote.reason}{' '}
          {pair.kind === 'stale' && (
            <button type="button" className="hn-link"
              onClick={() => { invoicedItem?.onReload?.(); pairState.retry(); }}>Refresh</button>
          )}
          {pair.kind === 'unavailable' && (
            <button type="button" className="hn-link" onClick={pairState.retry}>Try again</button>
          )}
        </p>
      )}
      {viewMonths?.kind === 'no-amounts' && <p className="hn-text">No amounts in this period</p>}
      {months && (
        // Three amounts do not fit a phone: the table scrolls inside the card, also by keyboard.
        <div className="hn-month-scroll" role="group" aria-label="Monthly amounts" tabIndex={0}>
          <table className="hn-month-table">
            <thead>
              <tr>
                <th scope="col">Month</th>
                {tableColumns.map((column) => <th scope="col" key={column.key}>{column.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {months.months.map(({ month, values }) => {
                const href = monthHref(month, values);
                return (
                  <tr key={month}>
                    <th scope="row">
                      {href ? <a href={href}>{monthLabel(month)}</a> : monthLabel(month)}
                    </th>
                    {tableColumns.map((column) => {
                      if (column.key === 'invoiced-books') {
                        const total = pairBooks.months[month];
                        return (
                          <td key={column.key}>
                            {total === null || total === undefined ? missingBooks() : moneyIn(total, pairBooks.booksCurrency)}
                          </td>
                        );
                      }
                      return <td key={column.key}>{values[column.key] ? written(values[column.key]) : 'No amount'}</td>;
                    })}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                {tableColumns.map((column) => {
                  if (column.key === 'invoiced-books') {
                    return (
                      <td key={column.key}>
                        <span title={totalReason}>
                          <span aria-hidden="true">–</span>
                          <span className="visually-hidden">{totalReason}</span>
                        </span>
                      </td>
                    );
                  }
                  return (
                    <td key={column.key}>
                      {totalOf(column.item) === null ? '–' : written(totalOf(column.item))}
                    </td>
                  );
                })}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {months && pairBooks && (
        <p className="hn-text hn-pair-note">
          {pairBooks.emptyReason
            ? `${pairBooks.emptyReason}.`
            : `Invoiced (${pairBooks.booksCurrency}) is the company's books currency beside EUR. Its total is –: `
              + 'the server does not provide a books-currency total, and amounts are not added in the browser.'}
        </p>
      )}
      {months && wholeMonths && columns.some((item) => item.key === 'paid') && <p className="hn-text">Paid counts whole months.</p>}
    </section>
  );
}
