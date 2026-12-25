// The monthly trend of the new Home: Invoiced by posting month. Paid and Committed join when the server sends them
// by month (step H1); until then there is no switch and no empty line.
import { useState } from 'react';
import { JoDialog } from '../compare-common.jsx';
import { invoicedDrillHash, monthLabel } from '../home-company-first.js';
import { moneyText } from './money.js';
import { highest, plot, trendView } from './trend-model.js';

const WORDS = {
  unpublished: 'Not published yet', 'no-invoices': 'No amounts in this period', 'no-amounts': 'No amounts in this period',
};

export function Trend({ state, onRetry, onReload, figure, figureVersion, companies, missing, exactFirst, preferences, bars }) {
  const [chosen, setChosen] = useState(null);
  const [active, setActive] = useState(null);
  const [list, setList] = useState(false);
  const codes = companies.map((company) => company.code);
  const currencyOf = Object.fromEntries(companies.map((company) => [company.code, company.currency]));
  const money = (total, currency, display) => moneyText({ total, currency }, preferences, display);
  // A company the chart leaves out is named next to it, the same ones the figure above leaves out.
  // When the figure could not be read, the months' own answer says which companies it leaves out.
  const quiet = state.data?.no_activity ?? [];
  const left = missing ?? codes.filter((code) => (state.data?.not_published ?? []).includes(code) && !quiet.includes(code));
  const without = left.map((code) => [code, companies.find((company) => company.code === code)?.name]
    .filter(Boolean).join(' ')).join(', ');

  let view = null;
  let message = null;
  let action = null;
  if (figure.kind === 'unpublished' || figure.kind === 'no-invoices') message = WORDS[figure.kind];
  else if (state.loading || figure.kind === 'loading') message = null;
  else if (state.error) {
    message = 'The monthly amounts could not be loaded';
    action = ['Try again', onRetry];
  } else if (figureVersion !== null && state.data.version !== figureVersion) {
    // The months have to add up to the figure above them, so two versions are never shown together.
    message = 'Data was updated.';
    action = ['Refresh', onReload];
  } else {
    view = trendView(state.data, codes, currencyOf, chosen);
    if (view.kind === 'one-company-only') message = 'Choose one company to see the months';
    else if (view.kind === 'no-amounts') message = WORDS['no-amounts'];
  }
  const months = view?.kind === 'months' ? view : null;
  const drawing = months ? plot(months.months) : null;
  const best = months ? highest(months.months) : null;
  const shown = drawing?.points.find((point) => point.month === active) ?? null;
  const short = (month) => monthLabel(month).slice(0, 3);
  const say = (point, name = monthLabel(point.month)) => (point.total === null
    ? `${name}: no amount`
    : `${name}: ${money(point.total, months.currency, 'exact')} invoiced`);
  // Unbroken stretches of months with an amount; a gap is never drawn over.
  const lines = (drawing?.points ?? []).reduce((all, point) => {
    if (point.y === null) return [...all, []];
    all.at(-1).push(`${point.x},${100 - point.y}`);
    return all;
  }, [[]]).filter((line) => line.length > 1);
  const several = codes.length > 1;

  return (
    <section className="hn-panel hn-trend" aria-label="Monthly trend">
      <div className="hn-panel-head">
        <h2>Invoiced by month</h2>
        {months && months.currencies.length > 1 && (
          <div className="hn-currencies" role="group" aria-label="Currency of the chart">
            {months.currencies.map((currency) => (
              <button type="button" key={currency} aria-pressed={currency === months.currency}
                onClick={() => setChosen(currency)}>{currency}</button>
            ))}
          </div>
        )}
      </div>
      {best && (
        <p className="hn-text">
          Highest: {monthLabel(best.month)}, {money(best.total, months.currency, exactFirst ? 'exact' : 'compact')} invoiced
        </p>
      )}
      {!view && !message && <span className="hn-wait hn-plot-wait" aria-hidden="true" />}
      {message && (
        <p className="hn-text hn-trend-message">
          {message} {action && <button type="button" className="hn-link" onClick={action[1]}>{action[0]}</button>}
        </p>
      )}
      {months && (
        <div className="hn-plot" onMouseLeave={() => setActive(null)}>
          {drawing.top && (
            <span className="hn-grid" style={{ bottom: `${drawing.top.at}%` }}>
              <span>{money(drawing.top.total, months.currency, 'compact')}</span>
            </span>
          )}
          <span className="hn-grid" style={{ bottom: `${drawing.zero}%` }}><span>0</span></span>
          {/* Line or bars, as the saved display choice says. */}
          {!bars && (
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              {lines.map((line) => <polyline key={line[0]} points={line.join(' ')} />)}
            </svg>
          )}
          {drawing.points.map((point) => point.y !== null && (bars ? (
            <i key={point.month} className="hn-bar" aria-hidden="true" style={{
              left: `${point.x - 30 / drawing.points.length}%`, width: `${60 / drawing.points.length}%`,
              bottom: `${Math.min(point.y, drawing.zero)}%`, height: `${Math.abs(point.y - drawing.zero)}%`,
            }} />
          ) : (
            <i key={point.month} className="hn-dot" aria-hidden="true" style={{ left: `${point.x}%`, bottom: `${point.y}%` }} />
          )))}
          {drawing.points.map((point) => (
            <button type="button" key={point.month} className="hn-month"
              // The name starts with the month as it is written under the chart.
              aria-label={say(point, `${short(point.month)} ${point.month.slice(0, 4)}`)}
              style={{ left: `${point.x - 50 / drawing.points.length}%`, width: `${100 / drawing.points.length}%` }}
              onMouseEnter={() => setActive(point.month)} onFocus={() => setActive(point.month)}
              onBlur={() => setActive(null)} onClick={() => setActive(point.month)}>
              <span>{short(point.month)}</span>
            </button>
          ))}
          {shown && (
            <div className="hn-tip" style={shown.x > 50 ? { right: `${100 - shown.x}%` } : { left: `${shown.x}%` }}>
              {say(shown)}
            </div>
          )}
        </div>
      )}
      {months && (
        <div className="hn-panel-head">
          <p className="hn-text">Company currency</p>
          <button type="button" className="hn-link" onClick={() => setList(true)}>See the monthly amounts</button>
        </div>
      )}
      {months && left.length > 0 && (
        <p className="hn-text">Without {without}: not published</p>
      )}
      {list && months && (
        <JoDialog title="Invoiced by month" onClose={() => setList(false)}>
          <p>Amounts in {months.currency}.{without ? ` Without ${without}: not published.` : ''}</p>
          <ul className="hn-months">
            {months.months.map((item) => (
              <li key={item.month}>
                {item.total === null ? <span>{monthLabel(item.month)}</span> : (
                  <a href={invoicedDrillHash({
                    company: several ? '' : codes[0], month: item.month, basis: 'LOCAL', currency: months.currency,
                  })}>{monthLabel(item.month)}</a>
                )}
                <b>{item.total === null ? 'No amount' : money(item.total, months.currency, 'exact')}</b>
                <small>{item.lines === null ? '' : `${item.lines} ${item.lines === 1 ? 'line' : 'lines'}`}</small>
              </li>
            ))}
          </ul>
        </JoDialog>
      )}
    </section>
  );
}
