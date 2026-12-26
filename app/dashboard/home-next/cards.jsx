// The cards of the new Home: Invoices without a PO, Open Commitment by age and My pinned reports.
import { datedText } from '../date-format.js';
import { eurShortfall, usedTypes } from '../eur-figures.jsx';
import { eurLabel } from '../eur-view.js';
import { resolveReportValue } from '../report-values.js';
import { moneyText } from './money.js';
import { withoutPoHref } from './attention.jsx';

const PINS_SHOWN = 6;
const AGE_LABEL = 'Open Commitment by age';

// A count in the user's number format.
function numberText(count, preferences, label) {
  const result = resolveReportValue(count.toString(), { role: 'count', label, preferences });
  return result.ok ? result.display : count.toString();
}

function counted(count, preferences) {
  return `${numberText(count, preferences, 'Invoice lines')} ${count.toString() === '1' ? 'line' : 'lines'}`;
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

function ageSubtitle(age) {
  const date = age.keyDate ? datedText(age.keyDate) : null;
  if (age.eurView) {
    const label = eurLabel({
      reportId: 'commitment-ageing', rateType: age.rateType, usedTypes: usedTypes(age.eur),
      postingDateLines: age.eur?.posting_date_lines ?? 0,
    });
    if (label) return date ? label.replace('key date', date) : label;
    return date ? `EUR, ${date}` : 'EUR, key date not returned';
  }
  return date ? `${age.currency}, ${date}` : `${age.currency}, key date not returned`;
}

function BandValue({ age, band, preferences, exactFirst }) {
  const display = exactFirst ? 'exact' : 'compact';
  const amount = band.total === null || band.total === undefined ? null
    : moneyText({ currency: age.eurView ? 'EUR' : age.currency, total: band.total }, preferences, display, 'plain');
  if (!age.eurView) return <b>{amount ?? '—'}</b>;
  if (band.state === 'ready') return <b>{amount ?? '—'}</b>;
  if (band.state === 'incomplete') return <b>{amount ?? '—'} <span className="hn-short">Incomplete</span></b>;
  if (band.state === 'none') return <b className="hn-short">Incomplete</b>;
  return <b>—</b>;
}

function AgeTotal({ age, preferences }) {
  const currency = age.eurView ? 'EUR' : age.currency;
  const exact = age.total.total === null || age.total.total === undefined ? null
    : moneyText({ currency, total: age.total.total }, preferences, 'exact', 'plain');
  if (!age.eurView || age.total.state === 'ready') return <b>{exact ?? '—'}</b>;
  const shortfall = eurShortfall({ eur: age.eur, cell: age.total, preferences });
  if (age.total.state === 'none') {
    return (
      <span className="hn-age-total-value">
        <b className="hn-short">Incomplete</b>
        {shortfall && <span className="hn-text">{shortfall}</span>}
      </span>
    );
  }
  return (
    <span className="hn-age-total-value">
      <b>{exact ?? '—'}</b> <span className="hn-short">Incomplete</span>
      {shortfall && <span className="hn-text">{shortfall}</span>}
    </span>
  );
}

function Age({ age, onRetry, preferences, exactFirst }) {
  const ready = age.kind === 'ready';
  return (
    <section className="hn-panel hn-age" aria-label={AGE_LABEL}>
      <h2>{AGE_LABEL}</h2>
      {age.kind === 'loading' && <span className="hn-wait" aria-hidden="true" />}
      {age.kind === 'error' && (
        <p className="hn-text" role="alert">
          {AGE_LABEL} could not be loaded{' '}
          <button type="button" className="hn-link" onClick={onRetry}>Try again</button>
        </p>
      )}
      {age.kind === 'stale' && (
        <p className="hn-text" role="alert">
          Data was updated.{' '}
          <button type="button" className="hn-link" onClick={onRetry}>Refresh</button>
        </p>
      )}
      {age.kind === 'unpublished' && <p className="hn-text">Not published</p>}
      {age.kind === 'empty' && <p className="hn-text">No amounts in this period</p>}
      {age.kind === 'eur-refused' && <p className="hn-text">{age.reason}</p>}
      {ready && (
        <>
          <p className="hn-text">{ageSubtitle(age)}</p>
          <div className="hn-age-bands">
            {age.bands.map((band) => (
              <div className="hn-age-band" key={band.key}>
                <span>{band.label}</span>
                <span className="hn-age-track" aria-hidden="true"><i style={{ width: `${band.width}%` }} /></span>
                <BandValue age={age} band={band} preferences={preferences} exactFirst={exactFirst} />
              </div>
            ))}
          </div>
          <div className="hn-age-total">
            <span>Open Commitment</span>
            <AgeTotal age={age} preferences={preferences} />
          </div>
          {age.covers && (
            <p className="hn-text">
              Covers {numberText(age.covers.included, preferences, 'Ageing lines')} of{' '}
              {numberText(age.covers.total, preferences, 'Ageing lines')} lines
            </p>
          )}
        </>
      )}
      <p className="hn-text">Age counts from the order date. It does not mean late delivery.</p>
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

export function Cards({
  mix, age = { kind: 'loading' }, period, onRetryMix, onRetryAge, pins, onNavigate, preferences, exactFirst = false,
  showMix = true, showAge = true, showPins = true,
}) {
  return (
    <div className="hn-cards">
      {showMix && <WithoutPo mix={mix} period={period} onRetry={onRetryMix} preferences={preferences} />}
      {showAge && <Age age={age} onRetry={onRetryAge} preferences={preferences} exactFirst={exactFirst} />}
      {showPins && <Pins pins={pins} onNavigate={onNavigate} />}
    </div>
  );
}
