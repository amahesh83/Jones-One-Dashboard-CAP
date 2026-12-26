// Shared screen parts of incomplete-origin groups in group currency EUR (decision 37): the currency
// switch with the rate type and translation-date label, and one company/origin amount cell. The server
// alone converts and adds; a missing origin is a dash and a line without a rate says Incomplete, never zero.
import { eurReason, money } from './eur-figures.jsx';
import { EurAmount, EurLabelLine, EurSwitch, eurPartStyles } from './eur-parts.jsx';
import { eurRateTypeChanged } from './eur-view.js';
import { originEurField, originEurRateNote } from './incomplete-origin-eur.js';

export function OriginEurAmount({ row, origin, preferences }) {
  const field = originEurField(row, origin);
  if (field.missing) return <EurAmount state="missing" />;
  const amount = field.value === null ? null : money(field.value, 'EUR', preferences);
  return <EurAmount state={field.state} amount={amount} detail={originEurRateNote(row)} />;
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
