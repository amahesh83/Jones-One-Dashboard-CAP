// One line's detail drawer in group currency EUR (docs/measures/group-currency.md): the EUR amount, the original
// amount and currency, and the rate, valid-from date and type that were used. Nothing is converted or added here.
import { datedText } from './date-format.js';
import { EurAmount } from './eur-parts.jsx';
import { money } from './eur-figures.jsx';
import { eurLineDetail } from './eur-line-detail.js';
import { useReportNumberPreferences } from './report-values.jsx';

export default function EurLineDrawer({ kicker, title, facts = [], row, onClose, note }) {
  const preferences = useReportNumberPreferences();
  const detail = eurLineDetail(row);
  const amountNode = detail?.state === 'no-rate' ? <EurAmount state="no-rate" /> : (
    <span className="eur-amount">
      <span>{detail?.amount !== null && detail?.amount !== undefined
        ? (money(detail.amount, 'EUR', preferences) ?? '—') : '—'}</span>
      {detail?.detail ? <span className="eur-detail">{detail.detail}</span> : null}
    </span>
  );
  const original = detail?.originalAmount !== null && detail?.originalAmount !== undefined && detail?.originalCurrency
    ? (money(detail.originalAmount, detail.originalCurrency, preferences) ?? '—')
    : '—';
  const eurFacts = [
    ['EUR amount', amountNode],
    ['Original amount', original],
    ['Original currency', detail?.originalCurrency ?? '—'],
    ['Rate type', detail?.rateType ?? '—'],
    ['Rate', detail?.rate ?? '—'],
    ['Rate valid from', detail?.rateValidFrom ? datedText(detail.rateValidFrom) : '—'],
    ['Rate date', detail?.rateDate
      ? `${datedText(detail.rateDate)}${detail.rateDateSourcePosting ? ' (posting date)' : ''}` : '—'],
  ];
  return (
    <>
      <div className="drawer-head">
        <div>
          <p className="drawer-kicker">{kicker}</p>
          <h2>{title ?? '—'}</h2>
        </div>
        <button type="button" className="btn ghost sm" onClick={onClose} aria-label="Close row details">Close</button>
      </div>
      <div className="drawer-body">
        <h3>Line facts</h3>
        <div className="facts">
          {facts.map(([label, value]) => (
            <div key={label}><span>{label}</span><b>{value ?? '—'}</b></div>
          ))}
        </div>
        <h3>Group currency EUR</h3>
        <div className="facts">
          {eurFacts.map(([label, value]) => (
            <div key={label}><span>{label}</span><b>{value}</b></div>
          ))}
        </div>
        {note && <p className="muted">{note}</p>}
      </div>
    </>
  );
}
