// The cards of the new Home. Open Commitment by age joins when the server gives it as one answer (step H2); until
// then the two others share the width.
import { resolveReportValue } from '../report-values.js';
import { withoutPoHref } from './attention.jsx';

const PINS_SHOWN = 6;
// A count in the user's number format.
function counted(count, preferences) {
  const result = resolveReportValue(count.toString(), { role: 'count', label: 'Invoice lines', preferences });
  return `${result.ok ? result.display : count} ${count.toString() === '1' ? 'line' : 'lines'}`;
}

function WithoutPo({ mix, period, onRetry, preferences }) {
  const lines = (count) => counted(count, preferences);
  const shown = mix.state === 'ready' || mix.state === 'partial';
  return (
    <section className="hn-panel" aria-label="Invoices without a PO">
      <h2>Invoices without a PO</h2>
      <p className="hn-text">Share of invoice lines, {period}</p>
      {mix.state === 'loading' && <span className="hn-wait" aria-hidden="true" />}
      {!shown && mix.state !== 'loading' && (
        <p className="hn-text">
          {mix.state === 'empty' ? 'No invoices to show' : mix.reason}{' '}
          {mix.state !== 'empty' && <button type="button" className="hn-link" onClick={onRetry}>Try again</button>}
        </p>
      )}
      {shown && (
        <>
          <div className="hn-share" aria-hidden="true">
            <i style={{ width: `${mix.poShare}%` }} /><i style={{ width: `${mix.nonPoShare}%` }} />
          </div>
          <dl className="hn-rows">
            <div><dt>With a PO</dt><dd><b>{mix.poShare}%</b> {lines(mix.po)}</dd></div>
            <div><dt>Without a PO</dt><dd><b>{mix.nonPoShare}%</b> {lines(mix.nonPo)}</dd></div>
          </dl>
          {mix.other !== '0' && <p className="hn-text">Unresolved origin: {lines(mix.other)}, not in the share</p>}
          {mix.state === 'partial' && <p className="hn-text">{mix.reason}</p>}
          {mix.top.length > 0 && (
            <>
              <p className="hn-text">Highest share without a PO</p>
              <ul className="hn-top">
                {mix.top.map((row) => (
                  <li key={row.code}><a href={withoutPoHref(row.code)}>{row.name}</a><b>{row.share}%</b></li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}

function Pins({ pins, onNavigate }) {
  return (
    <section className="hn-panel" aria-label="My pinned reports">
      <h2>My pinned reports</h2>
      {pins.length ? (
        <>
          <p className="hn-text">Open with the choices above</p>
          <ul className="hn-pins">
            {pins.slice(0, PINS_SHOWN).map((pin) => (
              <li key={pin.id}><button type="button" onClick={() => onNavigate(pin.id)}>{pin.title}</button></li>
            ))}
          </ul>
          {pins.length > PINS_SHOWN && (
            <button type="button" className="hn-link" onClick={() => onNavigate('favourites')}>All favourites</button>
          )}
        </>
      ) : (
        <p className="hn-text">
          Star a report to find it here.{' '}
          <button type="button" className="hn-link" onClick={() => onNavigate('reports')}>All reports</button>
        </p>
      )}
    </section>
  );
}

export function Cards({ mix, period, onRetryMix, pins, onNavigate, preferences, showMix = true, showPins = true }) {
  return (
    <div className="hn-cards">
      {showMix && <WithoutPo mix={mix} period={period} onRetry={onRetryMix} preferences={preferences} />}
      {showPins && <Pins pins={pins} onNavigate={onNavigate} />}
    </div>
  );
}
