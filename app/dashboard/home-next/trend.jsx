// The monthly trend of the new Home: Invoiced and Paid, or Committed. A month read that fails, whatever the reason,
// is named; it never takes a measure off the page.
import { useEffect, useState } from 'react';
import { JoDialog } from '../compare-common.jsx';
import { invoicedDrillHash, monthLabel } from '../home-company-first.js';
import { invoicedMonthDrillHash } from './drill.js';
import { moneyText } from './money.js';
import { chartView, highest, leftOut, monthsMessage, scaleOf } from './trend-model.js';

const DATE_WORDS = { invoiced: 'invoiced', paid: 'paid', committed: 'committed' };

// Each series with what it may draw, or why it may not.
export function readSeries(series) {
  return series.map((item) => {
    const waiting = monthsMessage(item.figure, item.state);
    const loading = !waiting.message && (item.state.loading || item.figure.kind === 'loading');
    return { ...item, ...waiting, loading, drawable: !waiting.message && !loading };
  });
}

export function withoutText(series, companies) {
  const codes = companies.map((company) => company.code);
  return series.map((item) => {
    // The same companies the figure above leaves out; the months' own answer says it if the figure could not.
    const left = item.figure.missing ?? leftOut(item.state.data, codes);
    const names = left.map((code) => [code, companies.find((company) => company.code === code)?.name]
      .filter(Boolean).join(' ')).join(', ');
    if (!names) return null;
    return series.length > 1 ? `${item.label} without ${names}: not published` : `Without ${names}: not published`;
  }).filter(Boolean);
}

// A month in EUR whose lines were not all converted.
export const isShort = (value) => Boolean(value?.state) && value.state !== 'ready';

export function Trend({
  series, companies, exactFirst, preferences, bars, wholeMonths, eur = false,
  chosen = null, onChoose, onCurrency,
}) {
  const [mode, setMode] = useState('paid');
  const [active, setActive] = useState(null);
  const [list, setList] = useState(false);
  const flows = series.filter((item) => item.key !== 'committed');
  const shownSeries = readSeries(mode === 'committed' ? series.filter((item) => item.key === 'committed') : flows);
  const flowsName = flows.map((item) => item.label).join(' and ');
  const title = `${mode === 'committed' ? 'Committed' : flowsName} by month`;
  const codes = companies.map((company) => company.code);
  const currencyOf = Object.fromEntries(companies.map((company) => [company.code, company.currency]));
  const money = (total, currency, display) => moneyText({ total, currency }, preferences, display);

  const loading = shownSeries.some((item) => item.loading);
  const problems = shownSeries.filter((item) => item.message);
  const drawable = shownSeries.filter((item) => item.drawable);
  const view = !loading && drawable.length
    ? chartView(drawable.map((item) => ({ key: item.key, data: item.state.data })), codes, currencyOf, chosen, eur) : null;
  const months = view?.kind === 'months' ? view : null;
  // The age card follows the currency the trend is showing in company currency.
  useEffect(() => {
    if (months?.currency) onCurrency?.(months.currency);
  }, [months?.currency, onCurrency]);
  const drawn = months ? shownSeries.filter((item) => months.keys.includes(item.key)) : [];
  const scale = months ? scaleOf(months.months.flatMap((month) => months.keys.map((key) => month.values[key]?.total ?? null))) : null;
  const points = months ? months.months.map((month, index) => ({ ...month, x: ((index + 0.5) / months.months.length) * 100 })) : [];
  const total = (point, key) => point.values[key]?.total ?? null;
  const first = drawn[0];
  // In Group EUR the month drill carries the same rate type and version as the Invoiced figure above the chart.
  const invoicedItem = eur ? series.find((item) => item.key === 'invoiced') : null;
  const invoicedFigure = invoicedItem?.figure?.kind === 'eur' ? invoicedItem.figure : null;
  const monthHref = (point) => {
    const company = codes.length > 1 ? '' : codes[0];
    if (eur) {
      if (!point.values.invoiced || !invoicedFigure) return null;
      return invoicedMonthDrillHash({
        company, month: point.month, eur: true,
        rateType: invoicedFigure.eur?.rate_type, version: invoicedFigure.version,
      });
    }
    if (total(point, 'invoiced') === null) return null;
    return invoicedDrillHash({ company, month: point.month, basis: 'LOCAL', currency: months.currency });
  };
  const shortAt = (point, key) => isShort(point.values[key]);
  // An incomplete month is not ranked among the complete ones.
  const best = first ? highest(points.filter((point) => !shortAt(point, first.key))
    .map((point) => ({ month: point.month, total: total(point, first.key) }))) : null;
  const shown = points.find((point) => point.month === active) ?? null;
  const short = (month) => monthLabel(month).slice(0, 3);
  const amount = (value) => (value === null ? 'no amount' : money(value, months.currency, 'exact'));
  const said = (point, key) => {
    if (!shortAt(point, key)) return amount(total(point, key));
    return total(point, key) === null ? 'incomplete' : `${amount(total(point, key))} incomplete`;
  };
  const amounts = (point) => drawn.map((item) => (total(point, item.key) === null && drawn.length === 1 && !shortAt(point, item.key)
    ? 'no amount' : `${said(point, item.key)} ${DATE_WORDS[item.key]}`)).join(', ');
  const incomplete = points.filter((point) => drawn.some((item) => shortAt(point, item.key))).map((point) => monthLabel(point.month));
  // Unbroken stretches of months with an amount; a gap is never drawn over.
  const lines = (key) => points.reduce((found, point) => {
    const y = scale.height(total(point, key));
    if (y === null) return [...found, []];
    found.at(-1).push(`${point.x},${100 - y}`);
    return found;
  }, [[]]).filter((line) => line.length > 1);
  const without = months ? withoutText(drawn, companies) : [];

  return (
    <section className="hn-panel hn-trend" aria-label="Monthly trend">
      <div className="hn-panel-head">
        <h2>{title}</h2>
        <div className="hn-currencies" role="group" aria-label="Figures in the chart">
          <button type="button" aria-pressed={mode !== 'committed'} onClick={() => setMode('paid')}>{flowsName}</button>
          <button type="button" aria-pressed={mode === 'committed'} onClick={() => setMode('committed')}>Committed</button>
        </div>
        {months && months.currencies.length > 1 && (
          <div className="hn-currencies" role="group" aria-label="Currency of the chart">
            {months.currencies.map((currency) => (
              <button type="button" key={currency} aria-pressed={currency === months.currency}
                onClick={() => onChoose?.(currency)}>{currency}</button>
            ))}
          </div>
        )}
      </div>
      {best && (
        <p className="hn-text">
          Highest: {monthLabel(best.month)}, {money(best.total, months.currency, exactFirst ? 'exact' : 'compact')} {DATE_WORDS[first.key]}
        </p>
      )}
      {loading && <span className="hn-wait hn-plot-wait" aria-hidden="true" />}
      {!loading && problems.map((item) => (
        <p className="hn-text hn-trend-message" key={item.key}>
          {shownSeries.length > 1 ? `${item.label}: ` : ''}{item.message}{' '}
          {item.action && <button type="button" className="hn-link"
            onClick={item.action === 'retry' ? item.onRetry : item.onReload}>{item.action === 'retry' ? 'Try again' : 'Refresh'}</button>}
        </p>
      ))}
      {view && !months && (
        <p className="hn-text hn-trend-message">
          {view.kind === 'one-company-only' ? 'Choose one company to see the months' : 'No amounts in this period'}
        </p>
      )}
      {months && drawn.length > 1 && (
        <p className="hn-key">
          {drawn.map((item) => <span key={item.key}><i className={`hn-swatch ${item.key}`} aria-hidden="true" />{item.label}</span>)}
        </p>
      )}
      {months && (
        <div className="hn-plot" onMouseLeave={() => setActive(null)}>
          {scale.top && (
            <span className="hn-grid" style={{ bottom: `${scale.top.at}%` }}>
              <span>{money(scale.top.total, months.currency, 'compact')}</span>
            </span>
          )}
          <span className="hn-grid" style={{ bottom: `${scale.zero}%` }}><span>0</span></span>
          {/* Line or bars, as the saved display choice says. */}
          {!bars && (
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              {drawn.map((item) => lines(item.key).map((line) => (
                <polyline key={`${item.key} ${line[0]}`} className={item.key} points={line.join(' ')} />
              )))}
            </svg>
          )}
          {drawn.map((item, place) => points.map((point) => {
            const y = scale.height(total(point, item.key));
            if (y === null) return null;
            const width = 60 / points.length / drawn.length;
            return bars ? (
              <i key={`${item.key} ${point.month}`} className={`hn-bar ${item.key}${shortAt(point, item.key) ? ' short' : ''}`} aria-hidden="true" style={{
                left: `${point.x - 30 / points.length + place * width}%`, width: `${width}%`,
                bottom: `${Math.min(y, scale.zero)}%`, height: `${Math.abs(y - scale.zero)}%`,
              }} />
            ) : (
              <i key={`${item.key} ${point.month}`} className={`hn-dot ${item.key}${shortAt(point, item.key) ? ' short' : ''}`} aria-hidden="true"
                style={{ left: `${point.x}%`, bottom: `${y}%` }} />
            );
          }))}
          {points.map((point) => (
            <button type="button" key={point.month} className="hn-month"
              // The name starts with the month as it is written under the chart.
              aria-label={`${short(point.month)} ${point.month.slice(0, 4)}: ${amounts(point)}`}
              style={{ left: `${point.x - 50 / points.length}%`, width: `${100 / points.length}%` }}
              onMouseEnter={() => setActive(point.month)} onFocus={() => setActive(point.month)}
              onBlur={() => setActive(null)} onClick={() => setActive(point.month)}>
              <span>{short(point.month)}</span>
            </button>
          ))}
          {shown && (
            <div className="hn-tip" style={shown.x > 50 ? { right: `${100 - shown.x}%` } : { left: `${shown.x}%` }}>
              {monthLabel(shown.month)}: {amounts(shown)}
            </div>
          )}
        </div>
      )}
      {months && (
        <div className="hn-panel-head">
          <p className="hn-text">
            {eur ? 'Group currency EUR' : 'Company currency'}{wholeMonths && drawn.some((item) => item.key === 'paid') ? '. Paid counts whole months.' : ''}
          </p>
          <button type="button" className="hn-link" onClick={() => setList(true)}>See the monthly amounts</button>
        </div>
      )}
      {incomplete.length > 0 && (
        <p className="hn-short">Incomplete: {incomplete.join(', ')}. Some lines have no EUR rate; only the converted part is drawn.</p>
      )}
      {without.map((text) => <p className="hn-text" key={text}>{text}</p>)}
      {list && months && (
        <JoDialog title={title} onClose={() => setList(false)}>
          <p>
            Amounts in {months.currency}.{drawn.length > 1 ? ' Each line shows Invoiced, then Paid.' : ''}
            {without.map((text) => ` ${text}.`).join('')}
          </p>
          <ul className="hn-months">
            {points.map((point) => {
              const href = monthHref(point);
              return (
                <li key={point.month}>
                  {href ? <a href={href}>{monthLabel(point.month)}</a> : <span>{monthLabel(point.month)}</span>}
                  <b>{drawn.map((item) => (total(point, item.key) === null && !shortAt(point, item.key)
                    ? 'No amount' : said(point, item.key))).join(' / ')}</b>
                  <small>{drawn.map((item) => point.values[item.key]?.lines ?? '–').join(' / ')} {
                    drawn.length === 1 && point.values[drawn[0].key]?.lines === 1 ? 'line' : 'lines'}</small>
                </li>
              );
            })}
          </ul>
        </JoDialog>
      )}
    </section>
  );
}
