// The parts every page with a group currency EUR view shares: the currency switch, the label with rate type and
// date rule, and the states of an amount. The words are in eur-view.js. No screen uses them yet.
import { useId } from 'react';
import { EUR_HELD_BACK, EUR_NOT_AVAILABLE, EUR_NO_AMOUNTS, EUR_NO_LINE_RATE, eurLabel } from './eur-view.js';

export const eurPartStyles = `
.eur-choice { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; max-width: 100%; }
.eur-reason { margin: 0; color: var(--muted); font-size: 12px; }
.eur-switch { display: inline-flex; flex-wrap: wrap; gap: 3px; margin: 0; padding: 4px; border: 1px solid var(--line); border-radius: 10px; }
.eur-switch button { min-height: 32px; padding: 5px 11px; border: 0; border-radius: 7px; background: transparent; color: var(--muted); font: inherit; cursor: pointer; }
.eur-switch button[aria-pressed="true"] { background: var(--panel); color: var(--accent); box-shadow: 0 1px 4px #152b5118; }
.eur-switch button:disabled { cursor: not-allowed; opacity: .55; }
.eur-switch button:focus-visible, .eur-state button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.eur-label { margin: 0; color: var(--muted); font-size: 12px; }
.eur-amount { display: inline-flex; flex-direction: column; min-width: 0; font-variant-numeric: tabular-nums; }
.eur-state { color: var(--status-text); font-size: 12px; font-weight: 600; }
.eur-detail { color: var(--muted); font-size: 12px; font-weight: 400; overflow-wrap: anywhere; }
.eur-state button { padding: 0; border: 0; background: none; color: inherit; font: inherit; text-decoration: underline; cursor: pointer; }
.eur-no-amounts-text { margin: 0; color: var(--status-text); font-size: 12px; font-weight: 600; }
@media (pointer: coarse) { .eur-switch button { min-height: 44px; } }
`;

// `value` is 'eur', 'company' or 'document'. Group EUR can be chosen only when the caller says the server has it.
export function EurSwitch({ value, onChange, available = false, reason = EUR_NOT_AVAILABLE, allowDocument = false, allowCompany = true, companyText = 'Company currency', label = 'Currency' }) {
  const reasonId = useId();
  const options = [
    ['eur', 'Group EUR', !available],
    ...(allowCompany ? [['company', companyText, false]] : []),
    ...(allowDocument ? [['document', 'Document currency', false]] : []),
  ];
  return (
    <div className="eur-choice">
      <div className="eur-switch" role="group" aria-label={label}>
        {options.map(([key, text, off]) => (
          <button type="button" key={key} disabled={off} aria-pressed={value === key}
            aria-describedby={off ? reasonId : undefined}
            onClick={() => onChange?.(key)}>{text}</button>
        ))}
      </div>
      {/* Shown, not only read out: a disabled button gives touch and keyboard users no tooltip. */}
      {!available && <p id={reasonId} className="eur-reason">{reason}</p>}
    </div>
  );
}

export function EurLabelLine(props) {
  const text = eurLabel(props);
  return text ? <p className="eur-label">{text}</p> : null;
}

// A report with no amounts: the Group EUR choice stays on and says there are no amounts. No rate, amount or
// another currency is shown in its place.
export function EurNoAmounts({ value = false, onChange = null }) {
  return (
    <div className="eur-choice">
      <EurSwitch value={value ? 'eur' : 'company'} available onChange={(next) => onChange?.(next === 'eur')} />
      {value && <p className="eur-no-amounts-text" role="note">{EUR_NO_AMOUNTS}</p>}
    </div>
  );
}

// `amount` is formatted EUR text from the caller and nothing else: no other currency is ever shown in its place.
// state: ready | incomplete | no-rate | not-available | held-back. `onWhy` opens the reason, where there is one.
// `detail` is what is missing, shown under an incomplete or unrated amount: the words of eurIncompleteText for a
// total, or the original amount and currency for a line.
export function EurAmount({ state = 'ready', amount = null, onWhy = null, detail = null }) {
  if (state === 'not-available' || state === 'held-back') {
    return <span className="eur-state">{state === 'held-back' ? EUR_HELD_BACK : EUR_NOT_AVAILABLE}</span>;
  }
  const why = (text) => (onWhy
    ? <span className="eur-state"><button type="button" onClick={onWhy}>{text}</button></span>
    : <span className="eur-state">{text}</span>);
  const missing = detail ? <span className="eur-detail">{detail}</span> : null;
  if (state === 'no-rate') return <span className="eur-amount">{why(EUR_NO_LINE_RATE)}{missing}</span>;
  // An amount that is missing, or a state not listed here, is a dash and never a figure.
  const known = (state === 'ready' || state === 'incomplete') && amount !== null && amount !== '';
  return (
    <span className="eur-amount">
      <span>{known ? amount : '—'}</span>
      {state === 'incomplete' ? why('Incomplete') : null}
      {state === 'incomplete' ? missing : null}
    </span>
  );
}
