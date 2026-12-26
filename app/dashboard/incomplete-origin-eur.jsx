// Shared screen parts of incomplete-origin groups in group currency EUR (decision 37): the currency
// switch with the rate type and translation-date label, and one company/origin amount cell. The server
// alone converts and adds; a missing origin is a dash and a line without a rate says Incomplete, never zero.
import { eurReason, money } from './eur-figures.jsx';
import { EurAmount, EurLabelLine, EurSwitch, eurPartStyles } from './eur-parts.jsx';
import { eurRateTypeChanged } from './eur-view.js';
import { originEurField, originEurRateNote } from './incomplete-origin-eur.js';

const valueText = (value) => (value === undefined || value === null ? '—' : String(value));
const originLabel = (origin) => (origin === 'NON_PO' ? 'No PO' : valueText(origin));

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

export function OriginEurAmount({ row, origin, preferences }) {
  const field = originEurField(row, origin);
  if (field.missing) return <EurAmount state="missing" />;
  const amount = field.value === null ? null : money(field.value, 'EUR', preferences);
  return <EurAmount state={field.state} amount={amount} detail={originEurRateNote(row)} />;
}

export function OriginEurTable({ rows, preferences }) {
  return (
    <div className="area-table-wrap" role="region" aria-label="Incomplete-origin groups in EUR" tabIndex={0}
      onKeyDown={scrollTableWithKeyboard}>
      <table className="area-table">
        <caption className="area-sr">Published incomplete-origin groups in group currency EUR by company: rate type,
          expected and missing required origins, PO and non-PO totals converted and added by the server, lines and
          lines without a rate. A missing origin and a line without a rate are never zero.</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">Rate type</th>
          <th scope="col">Missing required origin</th><th scope="col" className="amount">PO total (EUR)</th>
          <th scope="col" className="amount">Non-PO total (EUR)</th><th scope="col" className="amount">Lines</th>
          <th scope="col" className="amount">Lines without EUR rate</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={`${row.company_code}|${row.rate_type}`}>
          <th scope="row">{valueText(row.company_code)}</th>
          <td>{valueText(row.rate_type)}</td>
          <td>{String(row.missing_origins).split(',').map((origin) => originLabel(origin.trim())).join(', ')}</td>
          <td className="amount"><OriginEurAmount row={row} origin="PO" preferences={preferences} /></td>
          <td className="amount"><OriginEurAmount row={row} origin="NON_PO" preferences={preferences} /></td>
          <td className="amount">{valueText(row.lines)}</td>
          <td className="amount">{valueText(row.lines_without_rate)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  );
}

export function IncompleteOriginEurControl({
  groupEur, onGroupEurChange, available, loading, error, rateType, rateChanged, showBack = false,
}) {
  return (
    <div className="eur-scope">
      <style>{eurPartStyles}</style>
      <EurSwitch value={groupEur ? 'eur' : 'company'} available={available}
        reason={loading ? 'Checking whether EUR is available' : eurReason(error)}
        onChange={(next) => onGroupEurChange?.(next === 'eur')} />
      {groupEur && rateType && <EurLabelLine reportId="incomplete-origin" rateType={rateType} />}
      {groupEur && rateChanged && rateType && <p role="status">{eurRateTypeChanged(rateType)}</p>}
      {groupEur && !loading && (showBack || !available) && (
        <button type="button" className="btn sm" onClick={() => onGroupEurChange?.(false)}>Show company currency</button>
      )}
    </div>
  );
}
