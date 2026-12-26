// Customise Home for the new Home: move the three rows, hide or show parts, choose a home company, and open the
// shared Display settings dialog. Changes apply only after Save layout; Cancel discards the draft.
import { useEffect, useRef, useState } from 'react';
import { JoDialog } from '../compare-common.jsx';
import { DisplaySettingsDialog } from '../compare-dialogs.jsx';
import {
  PART_LABELS, ROW_LABELS, defaultHomeLayout, effectiveHomeCompany, moveRow, normalizeHomeLayout,
  setPartHidden,
} from './layout.js';

// The Open Commitment by age card is not part of the new Home yet; its show/hide choice joins when the card does.
const SHOWN_PARTS = Object.freeze(['trend', 'attention', 'mix', 'pins']);
const LAYOUT_NOTE = 'Changes apply only after Save layout.';
const DEFAULT_LAYOUT_NOTE = 'Default order restored in the draft.';

export function CustomiseHomeDialog({
  layout, companies = [], onSave, onClose,
  amountMode, onAmountModeChange, chartMode, onChartModeChange,
}) {
  const [draft, setDraft] = useState(() => normalizeHomeLayout({
    ...layout,
    homeCompany: effectiveHomeCompany(layout?.homeCompany, companies),
  }));
  const [status, setStatus] = useState(LAYOUT_NOTE);
  const [displayOpen, setDisplayOpen] = useState(false);
  const pendingMoveFocus = useRef(null);

  useEffect(() => {
    if (!pendingMoveFocus.current) return;
    const { id, direction } = pendingMoveFocus.current;
    pendingMoveFocus.current = null;
    const dialog = document.querySelector('dialog.hn-customise-dialog[open]');
    if (!dialog) return;
    const buttons = [...dialog.querySelectorAll(`button[data-move="${id}"]`)];
    const target = buttons.find((button) => Number(button.dataset.direction) === direction && !button.disabled)
      ?? buttons.find((button) => !button.disabled);
    target?.focus();
  }, [draft.order]);

  function move(id, direction) {
    const from = draft.order.indexOf(id);
    const to = from + direction;
    if (from === -1 || to < 0 || to >= draft.order.length) return;
    const order = moveRow(draft.order, id, direction);
    pendingMoveFocus.current = { id, direction };
    setDraft((current) => ({ ...current, order }));
    setStatus(`${ROW_LABELS[id]} is now position ${to + 1} of ${order.length}`);
  }

  function togglePart(id, shown) {
    setDraft((current) => ({ ...current, hidden: setPartHidden(current.hidden, id, !shown) }));
  }

  function restoreDefaults() {
    setDraft(defaultHomeLayout());
    setStatus(DEFAULT_LAYOUT_NOTE);
  }

  function save() {
    onSave?.(normalizeHomeLayout({
      ...draft,
      homeCompany: effectiveHomeCompany(draft.homeCompany, companies),
    }));
  }

  return (
    <>
      <JoDialog
        title="Customise Home"
        className="hn-customise-dialog"
        onClose={onClose}
        footer={(
          <>
            <button type="button" className="jo-btn" onClick={restoreDefaults}>Restore defaults</button>
            <span className="jo-dialog-buttons">
              <button type="button" className="jo-btn" onClick={onClose}>Cancel</button>
              <button type="button" className="jo-btn primary" onClick={save}>Save layout</button>
            </span>
          </>
        )}
      >
        <p className="jo-muted">
          Move a row up or down, or hide a part. Your scope, values and in-panel choices stay as they are; changes
          apply only after Save layout. The four figures always stay on top.
        </p>
        <ol className="jo-order-list" aria-label="Home rows">
          {draft.order.map((id, index) => (
            <li className="jo-order-row" key={id}>
              <span className="jo-order-name">
                <span className="jo-order-num" aria-hidden="true">{index + 1}</span>
                {ROW_LABELS[id]}
              </span>
              <span className="jo-order-actions">
                <button type="button" data-move={id} data-direction="-1"
                  aria-label={`Move ${ROW_LABELS[id]} up`} disabled={index === 0}
                  onClick={() => move(id, -1)}>
                  <span aria-hidden="true">{'\u2191'}</span>
                </button>
                <button type="button" data-move={id} data-direction="1"
                  aria-label={`Move ${ROW_LABELS[id]} down`} disabled={index === draft.order.length - 1}
                  onClick={() => move(id, 1)}>
                  <span aria-hidden="true">{'\u2193'}</span>
                </button>
              </span>
            </li>
          ))}
        </ol>
        <p className="jo-dialog-status" role="status" aria-live="polite">{status}</p>
        <fieldset className="hn-customise-group">
          <legend>Show on Home</legend>
          {SHOWN_PARTS.map((id) => (
            <label className="hn-check" key={id}>
              <input type="checkbox" checked={!draft.hidden.includes(id)}
                onChange={(event) => togglePart(id, event.target.checked)} />
              <span>{PART_LABELS[id]}</span>
            </label>
          ))}
        </fieldset>
        <label className="hn-customise-field">
          <span>My home company</span>
          <select aria-label="My home company" value={effectiveHomeCompany(draft.homeCompany, companies)}
            onChange={(event) => setDraft((current) => ({ ...current, homeCompany: event.target.value }))}>
            <option value="">None</option>
            {companies.map((company) => (
              <option key={company.code} value={company.code}>
                {company.name ? `${company.code} — ${company.name}` : company.code}
              </option>
            ))}
          </select>
        </label>
        <p className="jo-muted">None, or one of your companies. Your home company comes first in the company list.</p>
        <p className="hn-customise-display">
          <button type="button" className="hn-link" onClick={() => setDisplayOpen(true)}>Display settings</button>
        </p>
        <p className="jo-muted">Saved in this browser only.</p>
      </JoDialog>
      {displayOpen && (
        <DisplaySettingsDialog
          exact={amountMode === 'exact'}
          onExactChange={(exact) => onAmountModeChange?.(exact ? 'exact' : 'compact')}
          chartMode={chartMode}
          onChartModeChange={onChartModeChange}
          onClose={() => setDisplayOpen(false)}
        />
      )}
    </>
  );
}
