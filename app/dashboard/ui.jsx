// Shared Jones One visual components: the approved rail brand, bridge artwork,
// stroke icons and modal shell. Pure presentation (no data, no fabricated
// records); the shell and later lanes reuse these exports.
import { useEffect, useId, useRef } from 'react';
import { resolveTabTarget } from './focus-trap.js';

// Stroke icons from the approved reference (24px grid, stroke 1.75, round caps).
export const ICON_PATHS = {
  home: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  orders: 'M5 3h14v19l-4-2-3 2-3-2-4 2zM9 8h6M9 12h6M9 16h3',
  invoice: 'M4 2h11l5 5v15H4zM14 2v6h6M8 12h8M8 16h6',
  chart: 'M4 20V9h3v11zM11 20V3h3v17zM18 20V12h3v8z',
  alert: 'M12 3 2 20h20L12 3zM12 9v4M12 16v.5',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  moon: 'M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2',
  down: 'm6 9 6 6 6-6',
  right: 'm9 6 6 6-6 6',
  close: 'M6 6l12 12M18 6 6 18',
  bank: 'M3 21h18M5 21V4h9v17m0-13h5v13M8 8h2M8 12h2M8 16h2',
  date: 'M4 5h16v16H4zM4 10h16M8 3v4m8-4v4M8 14h2m4 0h2M8 17h2',
  menu: 'M3 6h18M3 12h18M3 18h18',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2',
  check: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.5',
  layers: 'm3 7 9-5 9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5',
  folder: 'M3 5h7l3 3h8v12H3zM3 11h18',
  tune: 'M3 7h6m4 0h8M3 17h11m4 0h3M9 5h4v4H9zM14 15h4v4h-4z',
  tick: 'M5 12l5 5L20 6',
  export: 'M12 3v12m-5-5 5 5 5-5M4 15v6h16v-6',
  shield: 'M12 2 3 6v5q0 7 9 11 9-4 9-11V6zM8 12l3 3 5-6',
  star: 'm12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-1q0-6 8-6t8 6v1',
  users: 'M11 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M1 21v-2q0-5 6-5t6 5v2M15 5a4 4 0 0 1 0 7M16 15q6 0 6 6',
};

export function Icon({ name, className = 'ico' }) {
  const path = ICON_PATHS[name];
  if (!path) return null;
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={path} />
    </svg>
  );
}

// Business-area display labels from the approved contract; ids stay the
// registered route ids (payables, projects).
export const AREA_LABELS = {
  payables: 'Finance & Payables',
  projects: 'Projects & Margins',
};

export const AREA_ICONS = {
  procurement: 'orders',
  payables: 'invoice',
  projects: 'layers',
  suppliers: 'bank',
  'group-finance': 'chart',
};

export function areaLabel(area) {
  if (!area) return '';
  return AREA_LABELS[area.id] ?? area.name ?? '';
}

export function areaIcon(area) {
  if (!area) return 'folder';
  return AREA_ICONS[area.id] ?? 'folder';
}

// The 39px Jones One J mark (cyan-to-blue gradient, white J, dark period).
export function BrandMark() {
  return (
    <svg width="39" height="39" viewBox="0 0 42 42" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="jod-brand-j" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#67ebde" />
          <stop offset="1" stopColor="#3972ff" />
        </linearGradient>
      </defs>
      <rect width="42" height="42" rx="13" fill="url(#jod-brand-j)" />
      <path d="M11 26Q21 38 26 25V10H18" stroke="white" strokeWidth="5.5" strokeLinejoin="round" fill="none" />
      <path d="M31 10h3v4h-3z" fill="#0c3265" />
    </svg>
  );
}

const range = (n) => Array.from({ length: n }, (_, i) => i);

// Restrained bridge line drawing at the rail foot (decorative, aria-hidden).
export function BridgeArtwork() {
  return (
    <svg className="sketch" viewBox="0 0 225 168" fill="none" stroke="#75a8ff" strokeWidth=".75" aria-hidden="true" focusable="false">
      <g opacity=".32">
        {range(16).map((i) => (
          <path key={`b${i}`} d={`M${i * 16 - 20} 135v-${12 + (i * 19) % 52}l8 -4 7 4v64`} />
        ))}
      </g>
      <g opacity=".62">
        <path d="M-5 109L230 136M-5 113L230 140M-5 115L230 142M53 150l7-78h3l6 80M140 160l11-143h5l9 144M151 17l4-15 1 15" stroke="#9bd9ff" />
        {range(14).map((i) => (
          <path
            key={`c${i}`}
            d={`M${64 + i * 6.4} ${117 + i * 0.74}L153 ${23 + i * 5.8} ${231 - i * 5.3} ${136 - i * 0.61}M${-5 + i * 4.3} ${109 + i * 0.5}L61 ${75 + i * 2} ${112 - i * 3.5} ${122 - i * 0.4}`}
          />
        ))}
      </g>
      <g stroke="#50d7cf" opacity=".36">
        {range(7).map((i) => (
          <path key={`w${i}`} d={`M-5 ${143 + i * 4}q50 -9 112 1t135 2`} />
        ))}
      </g>
    </svg>
  );
}

// Nav pair: one wrapper owns the selected background; both child controls are
// transparent. The label navigates, the toggle only expands/collapses.
export function NavPair({
  icon, label, selected, current = false, expanded, subnavId, onNavigate, onToggle, toggleName,
}) {
  return (
    <div className={`navpair${selected ? ' selectedNav' : ''}`}>
      <button
        type="button"
        className="navlabel"
        aria-current={current ? 'page' : undefined}
        title={label}
        onClick={onNavigate}
      >
        <Icon name={icon} />
        <span>{label}</span>
      </button>
      <button
        type="button"
        className="navtoggle"
        aria-label={toggleName}
        aria-expanded={expanded}
        // The controlled region is rendered only while expanded, so the
        // reference is omitted when collapsed instead of pointing at a missing id.
        aria-controls={expanded ? subnavId : undefined}
        title={label}
        onClick={onToggle}
      >
        <Icon name={expanded ? 'down' : 'right'} />
      </button>
    </div>
  );
}

// Shared modal shell matching the approved dialog geometry: max width
// min(520px, 94vw), max height 92dvh, scrollable body and a footer that stays
// put. Native <dialog> supplies Escape handling, inert background and focus
// return; the shared focus-trap helpers harden Tab/Shift+Tab at the dialog
// boundaries (Chromium leaves a native modal for document.body on Shift+Tab
// from the first control). The html class stops background scrolling.
export function Modal({ title, onClose, children, footer, className = '', returnFocusRef }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return undefined;
    const opener = document.activeElement;
    if (!dialog.open) dialog.showModal();
    document.documentElement.classList.add('modal-open');
    const onKeyDown = (event) => {
      if (event.defaultPrevented) return;
      if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return;
      const action = resolveTabTarget(dialog, document.activeElement, event.shiftKey);
      if (!action?.preventDefault) return;
      event.preventDefault();
      if (action.target && action.target !== document.activeElement) {
        action.target.focus?.();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.documentElement.classList.remove('modal-open');
      if (dialog.open) dialog.close();
      const target = returnFocusRef?.current ?? opener;
      if (target instanceof HTMLElement && target.isConnected) target.focus();
    };
  }, [returnFocusRef]);
  return (
    <dialog
      ref={ref}
      className={`modal${className ? ` ${className}` : ''}`}
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="dh">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="icbtn" aria-label="Close" title="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="db">{children}</div>
      {footer && <div className="df">{footer}</div>}
    </dialog>
  );
}
