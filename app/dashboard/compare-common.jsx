// Shared presentational pieces for the Jones One Overview and Compare screens:
// stroke icons, native dialog shell, segmented control, company identity and
// the scope band. No data fetching and no fabricated values.
import { useEffect, useId, useRef } from 'react';
import { isUnpublishedError, isVersionError, summaryReadinessText } from './compare-model.js';
import { resolveTabTarget } from './focus-trap.js';
import { datedText } from './date-format.js';
import { noStop } from './sentence.js';

export const ICON_PATHS = {
  orders: 'M5 3h14v19l-4-2-3 2-3-2-4 2zM9 8h6M9 12h6M9 16h3',
  invoice: 'M4 2h11l5 5v15H4zM14 2v6h6M8 12h8M8 16h6',
  chart: 'M4 20V9h3v11zM11 20V3h3v17zM18 20V12h3v8z',
  alert: 'M12 3 2 20h20L12 3zM12 9v4M12 16v.5',
  bank: 'M3 21h18M5 21V4h9v17m0-13h5v13M8 8h2M8 12h2M8 16h2',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2',
  check: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.5',
  layers: 'm3 7 9-5 9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5',
  close: 'M6 6l12 12M18 6 6 18',
  right: 'm9 6 6 6-6 6',
  down: 'm6 9 6 6 6-6',
  tune: 'M3 7h6m4 0h8M3 17h11m4 0h3M9 5h4v4H9zM14 15h4v4h-4z',
  star: 'm12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
  folder: 'M3 5h7l3 3h8v12H3zM3 11h18',
  export: 'M12 3v12m-5-5 5 5 5-5M4 15v6h16v-6',
};

export function Icon({ name, className = 'jo-ico' }) {
  const path = ICON_PATHS[name];
  if (!path) return null;
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={path} />
    </svg>
  );
}

export function goHash(hash) {
  if (typeof hash === 'string' && hash.startsWith('#')) globalThis.location.hash = hash;
}

export function openScopeDialog(provided) {
  if (typeof provided === 'function') {
    provided();
    return;
  }
  if (typeof document !== 'undefined') {
    const button = document.querySelector('.filter-bar .filter-bar-toggle')
      ?? [...document.querySelectorAll('button')].find((node) => /edit filters/i.test(node.textContent ?? ''));
    if (button) {
      button.click();
      return;
    }
  }
  globalThis.dispatchEvent?.(new globalThis.CustomEvent('jod:open-scope'));
}

// Native dialog shell: modal focus trap, Escape and backdrop click close, and
// return focus to the opener. Drawer variant sits on the right at up to 620px.
export function JoDialog({
  title, onClose, children, footer, className = '', titleId: providedId,
}) {
  const ref = useRef(null);
  const fallbackId = useId();
  const titleId = providedId ?? fallbackId;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return undefined;
    const opener = document.activeElement;
    if (!dialog.open) dialog.showModal();
    const focusable = dialog.querySelector('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
    (focusable ?? dialog).focus?.();
    return () => {
      if (dialog.open) dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.key !== 'Tab') return;
      const dialog = ref.current;
      if (!dialog?.open) return;
      // A dialog opened from inside another one is the only one that traps Tab.
      const open = [...document.querySelectorAll('dialog[open]')];
      if (open.length > 1 && open[open.length - 1] !== dialog) return;
      const action = resolveTabTarget(dialog, document.activeElement, event.shiftKey);
      if (!action?.preventDefault) return;
      event.preventDefault();
      if (action.target && action.target !== document.activeElement) action.target.focus?.();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
  return (
    <dialog
      ref={ref}
      className={`jo-dialog${className ? ` ${className}` : ''}`}
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onCloseRef.current?.(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onCloseRef.current?.(); }}
    >
      <div className="jo-dialog-head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="jo-icbtn" aria-label="Close" title="Close" onClick={() => onCloseRef.current?.()}>
          <Icon name="close" />
        </button>
      </div>
      <div className="jo-dialog-body">{children}</div>
      {footer && <div className="jo-dialog-foot">{footer}</div>}
    </dialog>
  );
}

export function Segmented({ label, options, value, onChange, className = '' }) {
  return (
    <div className={`jo-seg${className ? ` ${className}` : ''}`} role="group" aria-label={label}>
      {options.map((option) => (
        <button
          type="button"
          key={option.value}
          className={option.value === value ? 'active' : ''}
          aria-pressed={option.value === value}
          onClick={() => onChange?.(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function CompanyIdentity({ company, compactBadge = false }) {
  if (!company) return null;
  const code = company.code ?? '';
  const name = company.name && String(company.name).trim() ? company.name : 'Name withheld for your role';
  const iso = company.currency || 'ISO unavailable';
  return (
    <span className={`jo-company${compactBadge ? ' compact' : ''}`}>
      <span className="jo-badge" aria-hidden="true">{code.slice(0, 2)}</span>
      <span className="jo-company-text">
        <span className="jo-company-name">{name}</span>
        <small>{code} · {iso}</small>
      </span>
    </span>
  );
}

export function IdentityButton({ company, onClick }) {
  return (
    <button type="button" className="jo-identity-btn" onClick={onClick}>
      <CompanyIdentity company={company} />
      <span className="visually-hidden"> Open company details.</span>
    </button>
  );
}

// Loading / unpublished / version changed / error block shared by panels. It
// never shows a figure or zero; each failure has a retry or refresh action.
export function PanelState({ label, state, onRefresh }) {
  if (!state) return null;
  if (state.loading) {
    return <p role="status" className="jo-state jo-loading">Loading {String(label).toLowerCase()}…</p>;
  }
  if (state.error) {
    const error = state.error;
    if (isUnpublishedError(error)) {
      return <p role="status" className="jo-state jo-unavailable"><span aria-hidden="true">— </span>Not published yet</p>;
    }
    if (isVersionError(error)) {
      return (
        <p role="alert" className="jo-state jo-error">
          The {label} data version changed. This section’s previous values are withheld.{' '}
          {onRefresh && <button type="button" className="jo-linkish" onClick={onRefresh}>Refresh</button>}
        </p>
      );
    }
    return (
      <p role="alert" className="jo-state jo-error">
        {label} could not be loaded: {noStop(error.message)}.{' '}
        {onRefresh && <button type="button" className="jo-linkish" onClick={onRefresh}>Refresh</button>}
      </p>
    );
  }
  return null;
}

export function readinessLabel(data) {
  return summaryReadinessText(data);
}

export function ScopeBand({ companies, groups, selectedCurrency, view, eur = false, onOpenHelp, onOpenCoverage }) {
  const count = Array.isArray(companies) ? companies.length : 0;
  const single = count === 1 ? companies[0] : null;
  let desc;
  if (eur) {
    desc = single ? `${single.code} · Group currency EUR` : `${count} companies · Group currency EUR · one scale`;
  } else if (single) desc = `${single.code} · ${single.currency || 'currency unavailable'}`;
  else if (groups.length === 1 && groups[0].currency !== 'UNSPECIFIED') desc = `${groups[0].currency} · same currency`;
  else if (groups.length > 1) desc = `${groups.length} currencies · amounts kept separate`;
  else desc = 'No company selected';
  const period = view?.from && view?.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'All dates';
  return (
    <div className="jo-scopeband scopeband" role="note" aria-label="Scope and currency">
      <div className="jo-scopeband-main">
        <button type="button" className="jo-scopeband-btn" onClick={onOpenHelp}
          aria-label={`Which currency am I seeing? ${desc}`}>
          <Icon name="bank" />
          <strong>{desc}</strong>
        </button>
        <span className="jo-scopeband-meta">{eur ? 'Group currency EUR' : 'Company code currency'} · Period {period}</span>
      </div>
      <div className="jo-scopeband-side">
        <span className="jo-scopeband-note">{eur
          ? 'Converted and totalled by the server at the administrator’s rate type. The browser never converts or adds amounts.'
          : 'Company code currencies stay separate; amounts are never converted or combined across currencies.'}</span>
        <button type="button" className="jo-scopeband-btn" onClick={onOpenHelp}>
          <Icon name="info" /> Currency help
        </button>
        {onOpenCoverage && (
          <button type="button" className="jo-scopeband-btn" onClick={onOpenCoverage}>
            Review company coverage
          </button>
        )}
      </div>
    </div>
  );
}

export function ThresholdsButton({ onClick }) {
  return (
    <button type="button" className="jo-textbtn" onClick={onClick}>
      How to read the indicators
    </button>
  );
}

export default JoDialog;
