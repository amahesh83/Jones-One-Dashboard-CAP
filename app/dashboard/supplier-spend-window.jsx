// Shared local date narrowing controls for the supplier-class breakdown.
// Used by the Invoiced report's SupplierClasses panel and the standalone Spend
// by supplier class report. The controls only collect a request range; the
// parent intersects it with the applied posting-date range and never changes
// the dashboard scope. Keyboard focus stays inside the controls: opening the
// form focuses the first date field, Cancel returns to its opener and Apply or
// Restore moves focus to the narrowed-range control that is still on screen.
import { useEffect, useRef } from 'react';
import { normalizeDate } from './supplier-spend-window.js';
import { datedText } from './date-format.js';

export default function SupplierSpendWindowControls({
  view,
  localRange,
  windowRange,
  formOpen,
  draftFrom,
  draftTo,
  formError,
  onOpen,
  onChangeFrom,
  onChangeTo,
  onApply,
  onCancel,
  onRestore,
  idPrefix,
  unchangedText = 'The dashboard scope is unchanged.',
}) {
  const globalFrom = normalizeDate(view?.from);
  const globalTo = normalizeDate(view?.to);
  const globalActive = Boolean(globalFrom && globalTo);
  const fromId = `${idPrefix}-from`;
  const toId = `${idPrefix}-to`;
  const errorId = `${idPrefix}-error`;
  const fromRef = useRef(null);
  const openerRef = useRef(null);
  const restoreRef = useRef(null);
  const wasOpen = useRef(formOpen);
  const wasNarrowed = useRef(Boolean(localRange));

  useEffect(() => {
    if (formOpen) {
      fromRef.current?.focus();
    } else if (wasOpen.current) {
      (openerRef.current ?? restoreRef.current)?.focus();
    } else if (wasNarrowed.current && !localRange) {
      openerRef.current?.focus();
    }
    wasOpen.current = formOpen;
    wasNarrowed.current = Boolean(localRange);
  }, [formOpen, localRange]);

  const narrowed = Boolean(localRange && windowRange?.valid);

  return (
    <div className="supplier-spend-window">
      {narrowed && (
        <div className="supplier-spend-window-narrowed">
          <p>
            Supplier classes show {datedText(windowRange.from)} to {datedText(windowRange.to)} (panel only). {unchangedText}
          </p>
          <div className="supplier-spend-window-actions">
            <button type="button" className="linkish" ref={restoreRef} onClick={onRestore}>Restore full range</button>
            {!formOpen && (
              <button type="button" className="linkish" ref={openerRef} onClick={onOpen}>Change supplier-class dates</button>
            )}
          </div>
        </div>
      )}
      {!narrowed && !formOpen && (
        <p className="supplier-spend-window-open">
          <button type="button" className="linkish" ref={openerRef} onClick={onOpen}>Narrow supplier-class dates</button>
        </p>
      )}
      {formOpen && (
        <form
          className="supplier-spend-window-form"
          aria-label="Narrow supplier-class dates"
          noValidate
          onSubmit={(event) => { event.preventDefault(); onApply(); }}
          onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); onCancel(); } }}
        >
          <p className="supplier-spend-window-hint">
            Applies to the supplier-class breakdown only. It never widens the selected posting-date range
            {globalActive ? ` (${datedText(globalFrom)} to ${datedText(globalTo)})` : ''}.
          </p>
          <div className="supplier-spend-window-fields">
            <label htmlFor={fromId}>Supplier-class dates from</label>
            <input
              id={fromId}
              ref={fromRef}
              type="date"
              value={draftFrom}
              min={globalActive ? globalFrom : undefined}
              max={globalActive ? globalTo : undefined}
              aria-invalid={formError ? 'true' : undefined}
              aria-describedby={formError ? errorId : undefined}
              onChange={(event) => onChangeFrom(event.target.value)}
            />
            <label htmlFor={toId}>Supplier-class dates to</label>
            <input
              id={toId}
              type="date"
              value={draftTo}
              min={globalActive ? globalFrom : undefined}
              max={globalActive ? globalTo : undefined}
              aria-invalid={formError ? 'true' : undefined}
              aria-describedby={formError ? errorId : undefined}
              onChange={(event) => onChangeTo(event.target.value)}
            />
          </div>
          {formError && <p id={errorId} role="alert" className="supplier-spend-window-error">{formError}</p>}
          <div className="supplier-spend-window-actions">
            <button type="submit" className="btn primary sm">Apply</button>
            <button type="button" className="btn ghost sm" onClick={onCancel}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}
