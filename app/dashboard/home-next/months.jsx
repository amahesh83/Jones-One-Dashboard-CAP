// One company month by month. Paid and Committed join when the server sends them by month (step H1).
import { invoicedDrillHash, monthLabel } from '../home-company-first.js';
import { moneyText } from './money.js';
import { monthsMessage, trendView } from './trend-model.js';

export function Months({ state, onRetry, onReload, figure, company, canGoBack, onBack, preferences }) {
  const { message, action } = monthsMessage(figure, state);
  const view = !message && !state.loading
    ? trendView(state.data, [company.code], { [company.code]: company.currency })
    : null;
  const months = view?.kind === 'months' ? view : null;
  const money = (total) => moneyText({ total, currency: months.currency }, preferences, 'exact');
  // The last line is the server's total for the period, the one the figure above shows; nothing is added here.
  const total = months && figure.kind === 'amounts'
    ? figure.amounts.find((row) => row.currency === months.currency) : null;
  return (
    <section className="hn-panel hn-by-month" aria-label="Month by month">
      <div className="hn-panel-head">
        <h2>Month by month</h2>
        {canGoBack && <button type="button" className="hn-link" onClick={onBack}>Back to all companies</button>}
      </div>
      {!months && !message && state.loading && <span className="hn-wait hn-plot-wait" aria-hidden="true" />}
      {(message || view?.kind === 'no-amounts') && (
        <p className="hn-text">
          {message ?? 'No amounts in this period'}{' '}
          {action && <button type="button" className="hn-link" onClick={action === 'retry' ? onRetry : onReload}>
            {action === 'retry' ? 'Try again' : 'Refresh'}
          </button>}
        </p>
      )}
      {months && (
        <table className="hn-month-table">
          <thead><tr><th scope="col">Month</th><th scope="col">Invoiced, {months.currency}</th></tr></thead>
          <tbody>
            {months.months.map((item) => (
              <tr key={item.month}>
                <th scope="row">
                  {item.total === null ? monthLabel(item.month) : (
                    <a href={invoicedDrillHash({
                      company: company.code, month: item.month, basis: 'LOCAL', currency: months.currency,
                    })}>{monthLabel(item.month)}</a>
                  )}
                </th>
                <td>{item.total === null ? 'No amount' : money(item.total)}</td>
              </tr>
            ))}
          </tbody>
          {total && <tfoot><tr><th scope="row">Total</th><td>{money(total.total)}</td></tr></tfoot>}
        </table>
      )}
    </section>
  );
}
