// One company month by month: Invoiced, Paid and Committed, each as far as the server gives it by month.
import { invoicedDrillHash, monthLabel } from '../home-company-first.js';
import { moneyText } from './money.js';
import { offered, readSeries } from './trend.jsx';
import { chartView } from './trend-model.js';

export function Months({ series, company, canGoBack, onBack, preferences, wholeMonths }) {
  const shown = readSeries(offered(series));
  const loading = shown.some((item) => item.loading);
  const problems = shown.filter((item) => item.message);
  const drawable = shown.filter((item) => item.drawable);
  const view = !loading && drawable.length ? chartView(drawable.map((item) => ({ key: item.key, data: item.state.data })),
    [company.code], { [company.code]: company.currency }) : null;
  const months = view?.kind === 'months' ? view : null;
  const columns = months ? shown.filter((item) => months.keys.includes(item.key)) : [];
  const money = (total) => moneyText({ total, currency: months.currency }, preferences, 'exact');
  // The last line is the server's total for the period, the one the figure above shows; nothing is added here.
  const totalOf = (item) => (item.figure.kind === 'amounts'
    ? item.figure.amounts.find((row) => row.currency === months.currency)?.total ?? null : null);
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
      {view?.kind === 'no-amounts' && <p className="hn-text">No amounts in this period</p>}
      {months && (
        // Three amounts do not fit a phone: the table scrolls inside the card, also by keyboard.
        <div className="hn-month-scroll" role="group" aria-label="Monthly amounts" tabIndex={0}>
          <table className="hn-month-table">
            <thead>
              <tr>
                <th scope="col">Month</th>
                {columns.map((item) => <th scope="col" key={item.key}>{item.label}, {months.currency}</th>)}
              </tr>
            </thead>
            <tbody>
              {months.months.map(({ month, values }) => (
                <tr key={month}>
                  <th scope="row">
                    {!values.invoiced ? monthLabel(month) : (
                      <a href={invoicedDrillHash({ company: company.code, month, basis: 'LOCAL', currency: months.currency })}>
                        {monthLabel(month)}
                      </a>
                    )}
                  </th>
                  {columns.map((item) => <td key={item.key}>{values[item.key] ? money(values[item.key].total) : 'No amount'}</td>)}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                {columns.map((item) => <td key={item.key}>{totalOf(item) === null ? '–' : money(totalOf(item))}</td>)}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {months && wholeMonths && columns.some((item) => item.key === 'paid') && <p className="hn-text">Paid counts whole months.</p>}
    </section>
  );
}
