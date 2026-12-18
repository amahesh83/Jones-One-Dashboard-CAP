// Shared report frame (docs/screens/ui-revamp-v2.md 4.4): scope bar, page head,
// headline band, Overview/Rows/Exports tabs, slice chip, tab panels, row drawer,
// optional calculation disclosure and foot note. The frame renders slots only:
// it fetches nothing and does no money maths. Each report keeps its own data
// code (version pinning, paging, exports) and passes the rendered pieces in.
//
// Route-ready for the hash router (UI-3): `tab`/`onTabChange` control the
// active tab when supplied (uncontrolled otherwise), and `slice`/
// `onSliceChange` carry the drill-down slice so the router can later bind them
// to `#/report/<id>/rows?slice=...`. The frame clears a slice by calling
// `onSliceChange(null)`; re-querying is the report's job.
//
// `title`, when passed, is rendered as the page's single <h1>. Reports
// mounted under the shell pass no title by design: the shell renders the
// report title as its <h1>, and the eyebrow and definition below are never
// headings. A report passes `title` here only when it owns the page heading
// itself (standalone use), so a page never gets two <h1> elements.
import { useEffect, useId, useRef, useState } from 'react';

export const REPORT_TABS = [
  ['overview', 'Overview'],
  ['rows', 'Rows'],
  ['exports', 'Exports'],
];

const FRAME_STYLES = `
.report-frame-head { margin-bottom: var(--s4); }
.report-frame-tabs { margin-bottom: var(--s4); }
.report-frame-chips { align-items: center; }
.report-frame-slice-chip { display: inline-flex; align-items: center; gap: 8px; }
.report-frame-slice-chip button { color: var(--accent2); }
.report-frame-drawer .drawer-body h3 { font-size: 10px; text-transform: uppercase; letter-spacing: .1em; color: var(--muted); margin: var(--s5) 0 var(--s3); }
.report-frame-drawer .drawer-body h3:first-child { margin-top: 0; }
.report-frame-drawer .facts span { color: var(--muted); }
.report-frame-calculation { margin-top: var(--s6); }
.report-frame-calculation summary { cursor: pointer; font-weight: 650; }
.report-frame-calculation dl { display: grid; gap: var(--s2); margin: var(--s3) 0 0; }
.report-frame-calculation dt { font-size: 10px; text-transform: uppercase; letter-spacing: .1em; color: var(--muted); }
.report-frame-calculation dd { margin: 2px 0 0; }
.report-frame-foot { margin-top: var(--s6); }
/* Column headers stay with the page's one vertical scroll inside the table
   region; wrappers that genuinely need horizontal scrolling keep only that. */
.report-frame table thead th { position: sticky; top: var(--topbar-height, 64px); z-index: 2; background: var(--panel-solid); }
`;

export function ReportFrame({
  ariaLabel,
  eyebrow,
  title,
  definition,
  backLabel,
  backHref,
  onBack,
  scopeBar,
  headline,
  tab,
  onTabChange,
  defaultTab = 'overview',
  slice,
  onSliceChange,
  sliceLabel,
  filterBar,
  overview,
  rows,
  exports,
  drawer,
  onCloseDrawer,
  drawerLabel = 'Row details',
  calculation,
  footNote,
}) {
  const base = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [internalTab, setInternalTab] = useState(defaultTab);
  const activeTab = tab ?? internalTab;
  const panels = { overview, rows, exports };

  function selectTab(next) {
    if (tab === undefined || tab === null) setInternalTab(next);
    onTabChange?.(next);
  }

  function onTabKeyDown(event) {
    const ids = REPORT_TABS.map(([id]) => id);
    const index = ids.indexOf(activeTab);
    let nextIndex = null;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % ids.length;
    if (event.key === 'ArrowLeft') nextIndex = (index - 1 + ids.length) % ids.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = ids.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    selectTab(ids[nextIndex]);
    document.getElementById(`${base}-tab-${ids[nextIndex]}`)?.focus();
  }

  const drawerOpen = drawer !== null && drawer !== undefined;
  const drawerRef = useRef(null);
  const drawerWasOpen = useRef(false);
  const drawerReturnFocus = useRef(null);

  useEffect(() => {
    if (drawerOpen && !drawerWasOpen.current) {
      drawerReturnFocus.current = document.activeElement;
      drawerRef.current?.focus();
    } else if (!drawerOpen && drawerWasOpen.current) {
      drawerReturnFocus.current?.focus?.();
      drawerReturnFocus.current = null;
    }
    drawerWasOpen.current = drawerOpen;
  }, [drawerOpen]);

  useEffect(() => {
    if (!drawerOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseDrawer?.();
        return;
      }
      // The drawer is aria-modal: keep Tab inside it, cycling at the ends.
      // Same focusable pattern as the palette trap in main.jsx, scoped here.
      if (event.key !== 'Tab') return;
      const controls = [...(drawerRef.current?.querySelectorAll('input:not([disabled]), button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])') || [])];
      const first = controls[0];
      const last = controls.at(-1);
      if (!first || !last) {
        event.preventDefault();
        return;
      }
      if (!drawerRef.current?.contains(document.activeElement)
        || (event.shiftKey && document.activeElement === first)
        || (!event.shiftKey && document.activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen, onCloseDrawer]);

  const calculationItems = (Array.isArray(calculation) ? calculation : [])
    .filter((line) => line
      && typeof line.label === 'string' && line.label.trim() !== ''
      && typeof line.text === 'string' && line.text.trim() !== '');

  const back = backLabel ? (
    backHref ? (
      <a className="btn ghost sm" href={backHref}>{backLabel}</a>
    ) : (
      <button type="button" className="btn ghost sm" onClick={onBack}>{backLabel}</button>
    )
  ) : null;

  return (
    <section className="report-frame" aria-label={ariaLabel ?? title}>
      <style>{FRAME_STYLES}</style>
      {scopeBar}
      <header className="page-head report-frame-head">
        <div>
          {eyebrow && <p className="eyebrow">{eyebrow}</p>}
          {title && <h1>{title}</h1>}
          {definition && <p>{definition}</p>}
        </div>
        {back}
      </header>
      {headline && <div className="headline-band report-frame-headline">{headline}</div>}
      <div className="tabs report-frame-tabs" role="tablist" aria-label="Report views" onKeyDown={onTabKeyDown}>
        {REPORT_TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`${base}-tab-${id}`}
            aria-selected={activeTab === id}
            aria-controls={activeTab === id ? `${base}-panel-${id}` : undefined}
            tabIndex={activeTab === id ? 0 : -1}
            className={`tab${activeTab === id ? ' active' : ''}`}
            onClick={() => selectTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {(slice !== null && slice !== undefined) || filterBar ? (
        <div className="chips report-frame-chips">
          {slice !== null && slice !== undefined && (
            <span className="chip active report-frame-slice-chip">
              {sliceLabel ?? 'Filtered slice'}
              {onSliceChange && (
                <button type="button" className="linkish" aria-label="Clear slice filter" onClick={() => onSliceChange(null)}>
                  Clear slice
                </button>
              )}
            </span>
          )}
          {filterBar}
        </div>
      ) : null}
      {REPORT_TABS.filter(([id]) => id === activeTab).map(([id]) => (
        <div
          key={id}
          role="tabpanel"
          id={`${base}-panel-${id}`}
          aria-labelledby={`${base}-tab-${id}`}
        >
          {panels[id]}
        </div>
      ))}
      {drawerOpen && (
        <>
          <div className="backdrop show" aria-hidden="true" onClick={onCloseDrawer} />
          {/* A div, not an aside: aside's implicit complementary role does not allow dialog (axe aria-allowed-role). */}
          <div
            ref={drawerRef}
            className="drawer open report-frame-drawer"
            role="dialog"
            aria-modal="true"
            aria-label={drawerLabel}
            tabIndex={-1}
          >
            {drawer}
          </div>
        </>
      )}
      {calculationItems.length > 0 && (
        <details className="report-frame-calculation">
          <summary>How is this calculated?</summary>
          <dl>
            {calculationItems.map((line, index) => (
              <div key={`${line.label}-${index}`}>
                <dt>{line.label}</dt>
                <dd>{line.text}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {footNote && <footer className="foot-note report-frame-foot">{footNote}</footer>}
    </section>
  );
}
