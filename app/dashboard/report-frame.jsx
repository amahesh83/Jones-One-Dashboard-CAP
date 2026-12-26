// Shared report shell for every registered report page (Jones One target,
// section 7 "Shared report design").
//
// The frame renders slots only: it fetches nothing and does no money maths.
// Each report keeps its own data code (version pinning, paging, exports, slice
// queries) and passes the rendered pieces in. This module publishes the shared
// interface report builders work against:
//
// Existing props (kept unchanged for every current page):
//   ariaLabel, eyebrow, title, definition, backLabel, backHref, onBack,
//   scopeBar, headline, tab, onTabChange, defaultTab, slice, onSliceChange,
//   sliceLabel, filterBar, overview, rows, exports, drawer, onCloseDrawer,
//   drawerLabel, calculation, footNote.
//
// Target additions (all optional; old pages behave exactly as before):
//   reportTitle / pinned / onTogglePin       star (favourite) control
//   definitionDetails / availableFilters     Definition dialog content
//   dateSemantics / asOf / from / to / fiscalYear
//                                            real date semantics line
//   serviceState / serviceMessage / dataVersion / lastGoodVersion / lastGoodAt
//                                            service state line (never invented)
//   companySelector / companyLabel / onOpenCompanyPicker
//   periodControl / periodLabel
//   basis / onBasisChange / currencyModes    segmented Company/Document basis
//   question / explanation / coverage        question, explanation, n/N
//                                            reporting and Report coverage dialog
//   chips / sliceChips / search / onClearFilters
//                                            removable chips, loaded-row search
//   chart / figure / resultCount / exportAction
//                                            chart + explanatory figure side by
//                                            side, result count and Export right
//   explore                                  Continue exploring links/buttons
//                                            (an item with no safe #/ or / href
//                                            and no handler renders as plain
//                                            non-interactive text)
//   drawerFooter / onOpenFullPage / drawerFullPageLabel
//                                            drawer actions and full-page detail
//   fullPageDetail                           { ariaLabel, title, meta, backLabel,
//                                            backHref, onBack, content } renders a
//                                            supported full-page detail and
//                                            restores scroll and trigger focus
//                                            on Back
//   numberPreferences                        optional typed-number preferences
//                                            (validated by number-format.js);
//                                            defaults NUMBER_FORMAT_DEFAULTS and
//                                            is provided to nested ReportRows and
//                                            ReportNumber through context
//   tabs                                     optional allowlisted subset of
//                                            REPORT_TABS ([{ id, label }], [id,
//                                            label] or id strings). Default:
//                                            Overview, Rows, Exports. An included
//                                            tab with no supplied panel renders an
//                                            honest Unsupported ReportStatePanel,
//                                            never a blank/false view; a tab left
//                                            out is not shown. Unsupported ids are
//                                            ignored.
//
// Export helpers: REPORT_TABS, ReportFrame, ReportSegmented, ReportChart.
//
// Route-ready for the hash router: `tab`/`onTabChange` control the active tab
// when supplied (uncontrolled otherwise), and `slice`/`onSliceChange` carry the
// drill-down slice so the router binds them to `#/report/<id>/rows?slice=...`.
// The frame clears a slice by calling `onSliceChange(null)`; re-querying is the
// report's job. Never adds Group EUR: currency stays per company/document.
//
// Deep-link interface request (outside this lane: main.jsx/router.js/pages):
// main.jsx already passes routeTab, routeSlice and onRouteState to every page
// and router.js parses /rows, /exports and ?slice=. ReportFrame cannot read
// the router itself; a page binds by passing controlled `tab` from
// routeTabFromValue(routeTab), `defaultTab`, `slice`, and in onTabChange /
// onSliceChange calling onRouteState({ tab: routeTabToHashPart(nextTab),
// slice: serializeSlice(next) || null }) (helpers in report-slice.js). Pages
// that do not pass those route props keep local tab/slice state unchanged.
//
// `title`, when passed, is rendered as the page's single <h1>, with the
// one-line definition below it. Reports mounted under the shell pass no title
// by design: the shell renders the report title as its <h1> and the shared
// definition sentence under it (ReportTitleLineContext), so the frame omits a
// second copy of that same paragraph. The eyebrow and definition are never
// headings. A report passes `title` here only when it owns the page heading.
import { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import { resolveTabTarget } from './focus-trap.js';
import {
  GROUP_EUR_NOTE,
  barWidthPercent,
  basisControl,
  dateSemanticsFor,
  serviceStateFor,
  shareWidthPercent,
} from './report-notes.js';
import { CoverageList, ReportStatePanel } from './report-status.jsx';
import { captureDetailReturn, planDetailRestore, safeReportHref } from './report-slice.js';
import { REPORT_NUMBER_STYLES, ReportNumberProvider } from './report-values.jsx';
import { datedText } from './date-format.js';

// The shared shell renders each report's one-line definition under its <h1>.
// The frame reads that line so it does not print the same definition a second
// time when the page is mounted under the shell. A page-specific override
// (for example the group currency EUR wording) differs from the shell line and
// still renders below the frame heading.
export const ReportTitleLineContext = createContext(null);

export const REPORT_TABS = [
  ['overview', 'Overview'],
  ['rows', 'Rows'],
  ['exports', 'Exports'],
];

const SHARE_COLORS = ['#3669ee', '#00ac94', '#9665e5', '#e48537', '#357bb0'];

const FRAME_STYLES = `
.report-frame .report-frame-head { display: flex; flex-direction: column; align-items: stretch; gap: var(--s3, 12px); margin-bottom: var(--s4); }
.report-frame-head-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.report-frame-head-actions { display: flex; align-items: center; gap: 8px; margin-left: auto; flex-wrap: wrap; }
.report-frame-back { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; }
.report-frame-title-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; flex-wrap: wrap; }
.report-frame-title-row > div:first-child { min-width: 0; }
.report-frame-title-definition { max-width: 80ch; overflow-wrap: anywhere; }
.report-frame-meta { display: flex; flex-wrap: wrap; gap: 4px 10px; margin: 5px 0 0; font-size: 12px; line-height: 1.5; color: var(--sub, var(--muted)); }
.report-frame-controls { display: flex; align-items: center; justify-content: flex-end; gap: 9px; flex-wrap: wrap; min-width: 0; }
.report-frame-star { color: inherit; }
.report-frame-star[aria-pressed="true"], .report-frame-star.starred { color: var(--warning, #b35210); }
.report-frame-star svg { display: block; width: 18px; height: 18px; }
.report-frame-info-mark { display: inline-grid; place-items: center; width: 15px; height: 15px; border: 1px solid currentColor; border-radius: 50%; font-size: 12px; font-weight: 700; line-height: 1; }
.report-frame-intro { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: var(--s4, 14px); padding: 18px 20px; min-width: 0; }
.report-frame-intro-copy { max-width: 72ch; min-width: 0; }
.report-frame-intro h2 { margin: 0; font-size: 1.14rem; line-height: 1.35; letter-spacing: -.025em; }
.report-frame-intro p { margin: 6px 0 0; }
.report-frame-tabs { margin-bottom: var(--s4); }
.report-frame-chips { align-items: center; }
.report-frame-slice-chip { display: inline-flex; align-items: center; gap: 8px; }
.report-frame-slice-chip button { color: var(--accent2); }
.report-frame-filter-chip { display: inline-flex; align-items: center; gap: 6px; }
.report-frame-filter-chip button { color: var(--accent2); }
.report-frame-search { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.report-frame-search label { font-size: 12px; font-weight: 700; color: var(--muted); }
.report-frame-search input { min-width: 150px; min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--panel-solid); color: var(--text); font: inherit; font-size: 13px; }
.report-segmented { display: inline-flex; flex-wrap: wrap; gap: 3px; max-width: 100%; padding: 4px; border-radius: 10px; background: var(--surface-soft); }
.report-segmented button { min-height: 30px; padding: 4px 12px; border: 1px solid transparent; border-radius: 7px; background: transparent; color: var(--muted); cursor: pointer; font: inherit; font-size: 12px; font-weight: 600; }
.report-segmented button:hover { color: var(--text); }
.report-segmented button.active { border-color: var(--blue); background: var(--panel-solid); color: var(--blue); font-weight: 750; box-shadow: 0 1px 4px color-mix(in srgb, var(--text) 18%, transparent); }
@media (forced-colors: active) { .report-segmented button.active { outline: 2px solid Highlight; } }
.report-chart.panel { padding: 16px 20px; }
.report-frame-analytics { display: flex; flex-direction: column; gap: 14px; margin-bottom: var(--s5, 16px); }
.report-frame-chart-pair { display: grid; grid-template-columns: minmax(0, 1.64fr) minmax(280px, 1fr); gap: 15px; align-items: start; }
.report-frame-figure { padding: 18px 20px; min-width: 0; }
.report-frame-results-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.report-frame-export { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin-left: auto; flex-wrap: wrap; }
.report-frame-explore { margin-top: var(--s5, 16px); padding: 18px 20px; min-width: 0; }
.report-frame-explore h2 { margin: 0 0 10px; }
.report-frame-explore-links { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-start; }
.report-frame-explore-item { display: inline-flex; flex-direction: column; align-items: flex-start; gap: 2px; max-width: 100%; height: auto; padding-block: 6px; text-align: left; white-space: normal; }
.report-frame-explore-item small { color: var(--sub, var(--muted)); font-size: 12px; font-weight: 400; }
.report-frame-drawer .drawer-body h3 { font-size: 12px; text-transform: uppercase; letter-spacing: .1em; color: var(--muted); margin: var(--s5) 0 var(--s3); }
.report-frame-drawer .drawer-body h3:first-child { margin-top: 0; }
.report-frame-drawer .facts span { color: var(--muted); }
.report-frame-drawer-foot { display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 12px 20px; border-top: 1px solid var(--border); flex: 0 0 auto; flex-wrap: wrap; }
.report-frame-dialog { position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%); z-index: 41; width: min(520px, 94vw); max-height: 92dvh; display: flex; flex-direction: column; overflow: hidden; background: var(--panel-solid); color: var(--text, inherit); border: 1px solid var(--border); border-radius: 20px; box-shadow: 0 25px 90px rgba(8, 31, 76, .27); }
.report-frame-dialog:focus { outline: none; }
.report-frame-dialog .drawer-head { flex: 0 0 auto; }
.report-frame-dialog .drawer-body { min-height: 0; }
.report-frame-dialog-foot { display: flex; align-items: center; justify-content: flex-end; gap: 10px; padding: 14px 20px; border-top: 1px solid var(--border); flex: 0 0 auto; flex-wrap: wrap; }
.report-frame-definition-text { margin: 0 0 12px; line-height: 1.55; }
.report-frame-definition-facts { display: grid; gap: 10px; }
.report-frame-definition-facts > div { display: flex; flex-direction: column; gap: 2px; padding: 0; border: 0; background: none; }
.report-frame-definition-facts span { color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: .08em; }
.report-frame-definition-facts b { font-weight: 600; overflow-wrap: anywhere; }
.report-frame-definition-facts small { color: var(--sub, var(--muted)); font-size: 12px; line-height: 1.5; }
.report-frame-detail-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: var(--s4, 14px); }
.report-frame-detail-head h1 { margin: 0; }
.report-frame-detail-body { min-width: 0; }
.report-coverage-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.report-coverage-list li { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 0; border-bottom: 1px solid var(--border); font-size: 12px; }
.report-coverage-list li:last-child { border-bottom: 0; }
.report-coverage-list small { display: block; color: var(--muted); font-size: 12px; margin-top: 2px; }
.report-chart-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.report-chart-head h2 { margin: 0; }
.report-chart-head p { margin: 4px 0 0; }
.report-chart-bars { display: grid; gap: 8px; margin-top: 14px; }
.report-chart-bar { display: grid; grid-template-columns: minmax(85px, 1fr) minmax(55px, 1.6fr) minmax(72px, auto); gap: 9px; align-items: center; width: 100%; padding: 8px 6px; border-radius: 8px; text-align: left; color: inherit; background: none; border: 0; font: inherit; }
.report-chart-bar > span:first-child { text-align: left; overflow-wrap: anywhere; }
.report-chart-bar b { text-align: right; font-variant-numeric: tabular-nums; }
.report-chart-bar-track { display: block; height: 10px; border-radius: 5px; background: var(--mist, var(--panel2)); overflow: hidden; }
.report-chart-bar-track i { display: block; height: 100%; background: #3669ee; border-radius: 5px; }
button.report-chart-bar:hover, button.report-chart-bar.active { background: var(--mist, var(--panel2)); }
button.report-chart-bar.active { outline: 1px solid var(--blue, var(--accent)); }
.report-chart-columns { display: flex; align-items: flex-end; gap: 6px; height: 190px; margin-top: 14px; overflow-x: auto; }
.report-chart-column { display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 6px; flex: 1 1 0; min-width: 26px; height: 100%; border: 0; background: none; color: var(--sub, var(--muted)); font: inherit; font-size: 12px; padding: 4px 2px; border-radius: 6px; }
.report-chart-column i { display: block; width: 100%; max-width: 34px; background: var(--blue, #3669ee); border-radius: 5px 5px 0 0; }
button.report-chart-column:hover, button.report-chart-column.active { background: var(--mist, var(--panel2)); }
.report-chart-share { display: flex; height: 14px; border-radius: 6px; overflow: hidden; margin-top: 14px; background: var(--mist, var(--panel2)); }
.report-chart-share i { display: block; height: 100%; }
.report-chart-legend { list-style: none; margin: 12px 0 0; padding: 0; display: grid; gap: 6px; }
.report-chart-legend li { display: flex; align-items: center; gap: 8px; font-size: 12px; }
.report-chart-dot { width: 9px; height: 9px; border-radius: 50%; flex: none; }
.report-chart-legend-item { display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%; padding: 4px 6px; border: 0; background: none; color: inherit; font: inherit; border-radius: 6px; text-align: left; }
.report-chart-legend-item:hover, .report-chart-legend-item.active { background: var(--mist, var(--panel2)); }
.report-chart-legend-item b { font-variant-numeric: tabular-nums; }
.report-chart-empty { padding: 18px 0; margin: 0; }
.report-frame[hidden] { display: none; }
.report-frame-calculation { margin-top: var(--s6); }
.report-frame-calculation summary { cursor: pointer; font-weight: 650; }
.report-frame-calculation dl { display: grid; gap: var(--s2); margin: var(--s3) 0 0; }
.report-frame-calculation dt { font-size: 12px; text-transform: uppercase; letter-spacing: .1em; color: var(--muted); }
.report-frame-calculation dd { margin: 2px 0 0; }
.report-frame-foot { margin-top: var(--s6); }
/* Column headers stay with the page's one vertical scroll inside the table
   region. Table wrappers are desktop-visible so vertical sticky works; a
   wrapper that genuinely overflows (at any width) gets horizontal scrolling. */
.report-frame { min-width: 0; max-width: 100%; container-type: inline-size; container-name: report-frame; }
.report-frame table thead th { position: sticky; top: var(--topbar-height, 64px); z-index: 2; background: var(--panel-solid); }
.report-frame [class*="-table-wrap"].report-frame-table-scroll-x { overflow-x: auto; overflow-y: visible; overscroll-behavior-inline: contain; }
/* A box that scrolls sideways is its own sticky context, so a top-bar offset
   would push the header down over the first rows. */
.report-frame .report-frame-table-boxed thead th { top: auto; }
${REPORT_NUMBER_STYLES}
@media (max-width: 825px) {
  .report-frame-chart-pair { grid-template-columns: 1fr; }
  .report-frame-intro { flex-direction: column; align-items: stretch; }
  .report-frame-title-row { flex-direction: column; }
  .report-frame-controls { justify-content: flex-start; }
}
@media (max-width: 630px) {
  .report-frame-chart-pair { grid-template-columns: 1fr; }
  .report-frame-intro { padding: 14px; }
}
@container report-frame (max-width: 1120px) {
  .report-frame-chart-pair { gap: 12px; }
  .report-frame-figure { padding: 16px; }
}
@container report-frame (max-width: 850px) {
  .report-frame-chart-pair { grid-template-columns: 1fr; }
  .report-frame-intro { flex-direction: column; align-items: stretch; padding: 14px; }
  .report-frame-title-row { flex-direction: column; }
  .report-frame-controls { justify-content: flex-start; }
  .report-frame-chart-bar { grid-template-columns: minmax(0, 1fr) minmax(44px, 1.4fr) minmax(64px, auto); }
}
@container report-frame (max-width: 590px) {
  .report-frame-head-top { flex-wrap: wrap; }
  .report-frame-title-row h1, .report-frame-detail-head h1 { font-size: 26px; line-height: 1.2; overflow-wrap: anywhere; }
  .report-frame-controls { width: 100%; justify-content: flex-start; }
  .report-frame-controls > * { max-width: 100%; }
  .report-frame-tabs { flex-wrap: wrap; }
  .report-frame-results-head { align-items: flex-start; }
  .report-frame-export { margin-left: 0; justify-content: flex-start; }
  .report-frame-explore-links { flex-direction: column; align-items: stretch; }
  .report-frame-explore-item { width: 100%; }
  .report-frame-drawer-foot, .report-frame-dialog-foot { justify-content: flex-start; }
  .report-frame-dialog { width: min(520px, 96vw); max-height: 94dvh; }
  .report-frame-chips { align-items: flex-start; }
  .report-frame-search, .report-frame-search input { max-width: 100%; }
}
@container report-frame (max-width: 380px) {
  .report-frame-intro, .report-frame-explore, .report-frame-figure { padding: 12px; }
  .report-frame-chart-bar { grid-template-columns: minmax(0, 1fr) minmax(32px, 1fr) minmax(56px, auto); }
}
@media (prefers-reduced-motion: reduce) {
  .report-frame, .report-frame *, .report-frame *::before, .report-frame *::after {
    transition: none !important;
    animation: none !important;
    scroll-behavior: auto !important;
  }
}
`;

// Shared modal focus management: moves focus into the dialog on open, keeps
// Tab inside it (including when the container itself holds initial focus),
// closes on Escape, and returns focus to the opener on close. The close
// callback is read through a ref so inline callbacks do not retrigger the
// effect or steal focus on every render.
function useModalFocus(open, dialogRef, onCloseRef) {
  const wasOpen = useRef(false);
  const openerRef = useRef(null);
  useEffect(() => {
    if (open && !wasOpen.current) {
      openerRef.current = document.activeElement;
      dialogRef.current?.focus();
    } else if (!open && wasOpen.current) {
      if (openerRef.current?.isConnected !== false) openerRef.current?.focus?.();
      openerRef.current = null;
    }
    wasOpen.current = open;
  }, [open, dialogRef]);
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current?.();
        return;
      }
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const action = resolveTabTarget(dialog, document.activeElement, event.shiftKey);
      if (!action?.preventDefault) return;
      event.preventDefault();
      if (action.target && action.target !== document.activeElement) {
        action.target.focus?.();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, dialogRef, onCloseRef]);
}

// Accessible segmented control (role=group with pressed buttons). Used for the
// Company / Document currency basis and available to report pages for their
// own view switches. Supports arrow/Home/End keys within the group.
export function ReportSegmented({
  options = [],
  value,
  onChange,
  ariaLabel = 'Options',
  className = '',
}) {
  const list = (Array.isArray(options) ? options : [])
    .map((option) => (Array.isArray(option)
      ? { value: option[0], label: option[1] }
      : option))
    .filter((option) => option && option.value !== undefined);
  function onKeyDown(event) {
    const index = list.findIndex((option) => option.value === value);
    if (index < 0) return;
    let nextIndex = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (index + 1) % list.length;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (index - 1 + list.length) % list.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = list.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    onChange?.(list[nextIndex].value);
  }
  return (
    <div
      className={`seg report-segmented${className ? ` ${className}` : ''}`}
      role="group"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
    >
      {list.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          className={option.value === value ? 'active' : ''}
          aria-pressed={option.value === value}
          onClick={() => onChange?.(option.value)}
        >
          {option.label ?? option.value}
        </button>
      ))}
    </div>
  );
}

/**
 * Shared report chart with the target's three default forms:
 *   kind="bars"     categorical horizontal bars
 *   kind="columns"  chronological columns
 *   kind="share"    labelled share bar for a composition
 *
 * Items are supplied by the page with exact display strings:
 *   { key, label, display, magnitude?, count?, share?, selected?, onSelect?,
 *     ariaLabel?, color? }
 * `magnitude` / `count` / `share` only size geometry (0–100%); every number a
 * reader sees is `display` exactly as supplied. Nothing is totalled, converted
 * or averaged here.
 */
export function ReportChart({
  kind = 'bars',
  title,
  subtitle,
  items = [],
  emptyMessage = 'No published activity in this selection.',
  note,
  ariaLabel,
  maxMagnitude,
}) {
  const list = Array.isArray(items) ? items.filter((item) => item && typeof item === 'object') : [];
  const chartLabel = ariaLabel || title || 'Report chart';
  const heading = (
    <div className="report-chart-head between">
      <div>
        {title && <h2>{title}</h2>}
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
    </div>
  );
  if (list.length === 0) {
    return (
      <section className="report-chart panel" aria-label={chartLabel}>
        <style>{FRAME_STYLES}</style>
        {heading}
        <p className="report-chart-empty muted" role="status">{emptyMessage}</p>
        {note && <p className="report-chart-note muted">{note}</p>}
      </section>
    );
  }
  const suppliedMax = Number(maxMagnitude);
  const max = Number.isFinite(suppliedMax) && suppliedMax > 0
    ? suppliedMax
    : list.reduce((largest, item) => {
      const number = Number(item.magnitude ?? item.count ?? 0);
      return Number.isFinite(number) && number > largest ? number : largest;
    }, 0);
  const itemLabel = (item) => item.ariaLabel
    ?? `${item.label ?? item.key ?? ''}${item.display !== undefined && item.display !== null ? ` ${item.display}` : ''}`.trim();

  let body;
  if (kind === 'columns') {
    body = (
      <div className="report-chart-columns" role="group" aria-label={`${chartLabel} columns`}>
        {list.map((item, index) => {
          const width = barWidthPercent(item.magnitude ?? item.count ?? 0, max);
          const content = (
            <>
              <i style={{ height: width === 0 ? '0%' : `${Math.max(2, width)}%`, ...(item.color ? { background: item.color } : {}) }} aria-hidden="true" />
              <span>{item.label ?? item.key ?? ''}</span>
            </>
          );
          return item.onSelect ? (
            <button
              key={item.key ?? index}
              type="button"
              className={`report-chart-column${item.selected ? ' active' : ''}`}
              aria-pressed={Boolean(item.selected)}
              aria-label={itemLabel(item)}
              title={item.display}
              onClick={item.onSelect}
            >
              {content}
            </button>
          ) : (
            <div
              key={item.key ?? index}
              className={`report-chart-column${item.selected ? ' active' : ''}`}
              title={item.display}
              aria-label={itemLabel(item)}
              role="img"
            >
              {content}
            </div>
          );
        })}
      </div>
    );
  } else if (kind === 'share') {
    const colors = (index) => list[index]?.color ?? SHARE_COLORS[index % SHARE_COLORS.length];
    const shareLabel = `${chartLabel}: ${list.map((item) => itemLabel(item)).join('; ')}`;
    body = (
      <>
        <div className="report-chart-share" role="img" aria-label={shareLabel}>
          {list.map((item, index) => (
            <i
              key={item.key ?? index}
              style={{
                width: `${shareWidthPercent(item.share ?? item.fraction ?? 0)}%`,
                background: colors(index),
              }}
            />
          ))}
        </div>
        <ul className="report-chart-legend">
          {list.map((item, index) => (
            <li key={item.key ?? index}>
              <span className="report-chart-dot" style={{ background: colors(index) }} aria-hidden="true" />
              {item.onSelect ? (
                <button
                  type="button"
                  className={`report-chart-legend-item${item.selected ? ' active' : ''}`}
                  aria-pressed={Boolean(item.selected)}
                  aria-label={itemLabel(item)}
                  onClick={item.onSelect}
                >
                  <span>{item.label ?? item.key ?? ''}</span>
                  <b>{datedText(item.display)}</b>
                </button>
              ) : (
                <span className="report-chart-legend-item">
                  <span>{item.label ?? item.key ?? ''}</span>
                  <b>{datedText(item.display)}</b>
                </span>
              )}
            </li>
          ))}
        </ul>
      </>
    );
  } else {
    body = (
      <div className="report-chart-bars" role="group" aria-label={`${chartLabel} bars`}>
        {list.map((item, index) => {
          const width = barWidthPercent(item.magnitude ?? item.count ?? 0, max);
          const content = (
            <>
              <span className="report-chart-bar-label">{item.label ?? item.key ?? ''}</span>
              <span className="report-chart-bar-track" aria-hidden="true">
                <i style={{ width: `${width}%`, ...(item.color ? { background: item.color } : {}) }} />
              </span>
              <b>{datedText(item.display)}</b>
            </>
          );
          return item.onSelect ? (
            <button
              key={item.key ?? index}
              type="button"
              className={`rank insightBar report-chart-bar${item.selected ? ' active' : ''}`}
              aria-pressed={Boolean(item.selected)}
              aria-label={itemLabel(item)}
              title={item.display}
              onClick={item.onSelect}
            >
              {content}
            </button>
          ) : (
            <div
              key={item.key ?? index}
              className={`rank insightBar report-chart-bar${item.selected ? ' active' : ''}`}
              aria-label={itemLabel(item)}
              role="img"
            >
              {content}
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <section className="report-chart panel" aria-label={chartLabel}>
      <style>{FRAME_STYLES}</style>
      {heading}
      {body}
      {note && <p className="report-chart-note muted">{note}</p>}
    </section>
  );
}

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
  // Jones One report shell additions.
  reportTitle,
  pinned = false,
  onTogglePin,
  definitionDetails,
  availableFilters,
  dateSemantics,
  asOf,
  from,
  to,
  fiscalYear,
  serviceState,
  serviceMessage,
  dataVersion,
  lastGoodVersion,
  lastGoodAt,
  companySelector,
  companyLabel,
  onOpenCompanyPicker,
  periodControl,
  periodLabel,
  basis,
  onBasisChange,
  currencyModes,
  // For a report that has Group EUR: what its definition says about currency.
  basisNote,
  currencyStated,
  question,
  explanation,
  coverage,
  reporting,
  chips,
  sliceChips,
  search,
  onClearFilters,
  clearLabel = 'Clear',
  chart,
  figure,
  resultCount,
  exportAction,
  explore,
  drawerFooter,
  onOpenFullPage,
  drawerFullPageLabel = 'Open full page',
  fullPageDetail,
  numberPreferences,
  tabs,
}) {
  const base = useId().replace(/[^a-zA-Z0-9]/g, '');
  const shellTitleLine = useContext(ReportTitleLineContext);
  const [internalTab, setInternalTab] = useState(defaultTab);
  const tabProp = tab ?? internalTab;
  const requestedTabs = Array.isArray(tabs) && tabs.length > 0 ? tabs : REPORT_TABS;
  const tabList = [];
  const seenTabs = new Set();
  for (const entry of requestedTabs) {
    const rawId = Array.isArray(entry) ? entry[0] : (typeof entry === 'string' ? entry : entry?.id ?? entry?.key);
    const known = REPORT_TABS.find(([id]) => id === rawId);
    if (!known || seenTabs.has(known[0])) continue;
    const suppliedLabel = Array.isArray(entry)
      ? entry[1]
      : (entry && typeof entry === 'object' && typeof entry.label === 'string' ? entry.label : '');
    seenTabs.add(known[0]);
    tabList.push([known[0], suppliedLabel || known[1]]);
  }
  const availableTabs = tabList.length > 0 ? tabList : REPORT_TABS;
  const activeTab = availableTabs.some(([id]) => id === tabProp) ? tabProp : availableTabs[0][0];
  const panels = { overview, rows, exports };
  const titleForLabels = title || reportTitle || ariaLabel || 'Report';

  const [definitionOpen, setDefinitionOpen] = useState(false);
  const [coverageOpen, setCoverageOpen] = useState(false);
  const definitionRef = useRef(null);
  const coverageRef = useRef(null);
  const drawerRef = useRef(null);
  const detailRef = useRef(null);
  const frameRef = useRef(null);
  const closeDrawerRef = useRef(onCloseDrawer);
  closeDrawerRef.current = onCloseDrawer;
  const closeDefinitionRef = useRef(() => setDefinitionOpen(false));
  closeDefinitionRef.current = () => setDefinitionOpen(false);
  const closeCoverageRef = useRef(() => setCoverageOpen(false));
  closeCoverageRef.current = () => setCoverageOpen(false);

  function selectTab(next) {
    if (tab === undefined || tab === null) setInternalTab(next);
    onTabChange?.(next);
  }

  function onTabKeyDown(event) {
    const ids = availableTabs.map(([id]) => id);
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

  const detailOpen = Boolean(fullPageDetail && typeof fullPageDetail === 'object' && !Array.isArray(fullPageDetail));
  const drawerOpen = drawer !== null && drawer !== undefined;
  const drawerVisible = drawerOpen && !detailOpen;

  useModalFocus(drawerVisible, drawerRef, closeDrawerRef);
  useModalFocus(definitionOpen, definitionRef, closeDefinitionRef);
  useModalFocus(coverageOpen, coverageRef, closeCoverageRef);

  const modalOpen = drawerVisible || definitionOpen || coverageOpen;
  useEffect(() => {
    if (!modalOpen) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [modalOpen]);

  // Supported full-page detail: remember the opener and scroll position, focus
  // the detail page, and on Back restore both (J-06). The report list stays
  // mounted (hidden) so the filtered rows, tab, paging and trigger node survive
  // the detail page and are exactly restored on Back.
  const detailWasOpen = useRef(false);
  const detailReturn = useRef(null);
  const lastTriggerRef = useRef(null);
  const lastScrollRef = useRef(0);
  useEffect(() => {
    if (detailOpen) return undefined;
    const track = () => {
      lastScrollRef.current = typeof window !== 'undefined' ? window.scrollY : 0;
    };
    track();
    window.addEventListener('scroll', track, { passive: true });
    return () => window.removeEventListener('scroll', track);
  }, [detailOpen]);
  function rememberTrigger(event) {
    const target = event?.target;
    if (target && typeof target.closest === 'function') {
      const control = target.closest('button, a, [tabindex], tr, [role="button"]');
      if (control) lastTriggerRef.current = control;
    }
  }
  useEffect(() => {
    if (detailOpen && !detailWasOpen.current) {
      const remembered = lastTriggerRef.current;
      detailReturn.current = captureDetailReturn({
        trigger: remembered && document.contains(remembered) ? remembered : null,
        active: document.activeElement,
        scrollY: lastScrollRef.current,
      });
      detailRef.current?.focus?.();
    } else if (!detailOpen && detailWasOpen.current) {
      const saved = detailReturn.current;
      detailReturn.current = null;
      const restore = planDetailRestore(saved);
      if (restore) {
        if (typeof window !== 'undefined') window.scrollTo(0, restore.scrollY);
        restore.focus?.focus?.();
      }
    }
    detailWasOpen.current = detailOpen;
  }, [detailOpen]);

  // Table wrappers default to overflow-x: visible at desktop widths so their
  // sticky column headers can stick to the page scroll. Measure each table
  // inside the frame and add horizontal scrolling only when it genuinely
  // overflows its wrapper (data loads and resizes can change that).
  useEffect(() => {
    const root = frameRef.current;
    if (!root) return undefined;
    // Contains, not ends with: the class added below goes after the wrapper's own.
    const tableWraps = () => [...root.querySelectorAll('[class*="-table-wrap"]')]
      .filter((element) => !element.classList.contains('report-rows-table-wrap'));
    const measure = () => {
      for (const wrap of tableWraps()) {
        const table = wrap.querySelector('table');
        if (!table) continue;
        const overflowing = table.getBoundingClientRect().width > wrap.clientWidth + 1;
        wrap.classList.toggle('report-frame-table-scroll-x', overflowing);
        // Page stylesheets also box tables at narrower widths, overflowing or not.
        wrap.classList.toggle('report-frame-table-boxed', window.getComputedStyle(wrap).overflowX !== 'visible');
      }
    };
    const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    const observed = new Map();
    const sync = () => {
      const current = tableWraps();
      if (resizeObserver) {
        const currentSet = new Set(current);
        for (const [wrap, table] of observed) {
          if (currentSet.has(wrap)) continue;
          resizeObserver.unobserve(wrap);
          if (table) resizeObserver.unobserve(table);
          observed.delete(wrap);
        }
        for (const wrap of current) {
          const table = wrap.querySelector('table');
          if (observed.has(wrap) && observed.get(wrap) === table) continue;
          if (observed.has(wrap) && observed.get(wrap)) resizeObserver.unobserve(observed.get(wrap));
          resizeObserver.observe(wrap);
          if (table) resizeObserver.observe(table);
          observed.set(wrap, table);
        }
      }
      measure();
    };
    sync();
    const mutationObserver = new MutationObserver(sync);
    mutationObserver.observe(root, { childList: true, subtree: true });
    window.addEventListener('resize', measure);
    return () => {
      mutationObserver.disconnect();
      resizeObserver?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [detailOpen]);

  const calculationItems = (Array.isArray(calculation) ? calculation : [])
    .filter((line) => line
      && typeof line.label === 'string' && line.label.trim() !== ''
      && typeof line.text === 'string' && line.text.trim() !== '');

  const extraDefinitionItems = (Array.isArray(definitionDetails) ? definitionDetails : [])
    .filter((line) => line
      && typeof line.label === 'string' && line.label.trim() !== ''
      && typeof line.text === 'string' && line.text.trim() !== '');

  const filterNames = Array.isArray(availableFilters)
    ? availableFilters.filter((name) => typeof name === 'string' && name.trim() !== '')
    : (typeof availableFilters === 'string' && availableFilters.trim() !== '' ? [availableFilters.trim()] : []);

  const dateSummary = typeof dateSemantics === 'string' && dateSemantics !== ''
    ? dateSemanticsFor(dateSemantics, { from, to, asOf, fiscalYear })
    : null;
  const hasBasisProp = currencyModes !== undefined || currencyStated !== undefined
    || typeof onBasisChange === 'function' || typeof basis === 'string';
  const basisInfo = hasBasisProp
    ? basisControl({ currencyModes: currencyModes ?? (typeof onBasisChange === 'function' ? ['DOCUMENT', 'LOCAL'] : []), value: basis, stated: currencyStated })
    : null;
  const coverageInfo = coverage && typeof coverage === 'object' && !Array.isArray(coverage)
    ? coverage
    : (reporting && typeof reporting === 'object' && !Array.isArray(reporting) ? reporting : null);
  const stateInfo = typeof serviceState === 'string' && serviceState !== ''
    ? serviceStateFor(serviceState, {
      version: dataVersion,
      lastGoodVersion,
      lastGoodAt,
      reporting: coverageInfo?.reporting,
      total: coverageInfo?.total,
      message: serviceMessage,
    })
    : null;

  const metaParts = [];
  if (dateSummary) metaParts.push(dateSummary.text);
  if (stateInfo) metaParts.push(stateInfo.text);
  const ownsTitle = typeof title === 'string' && title.trim() !== '';
  const shellLine = typeof shellTitleLine === 'string' ? shellTitleLine.trim() : '';
  const showHeadDefinition = Boolean(definition)
    && !(!ownsTitle && shellLine !== '' && shellLine === String(definition).trim());

  const showDefinitionButton = Boolean(
    definition
    || calculationItems.length > 0
    || extraDefinitionItems.length > 0
    || dateSummary
    || filterNames.length > 0
    || basisInfo
    || definitionOpen,
  );
  const back = backLabel ? (
    backHref ? (
      // A hash link performs the navigation itself; onBack is only for the
      // button path so a link never fires the callback as well.
      <a className="btn ghost sm report-frame-back" href={backHref}>
        <span aria-hidden="true">‹</span> {backLabel}
      </a>
    ) : (
      <button type="button" className="btn ghost sm report-frame-back" onClick={onBack}>
        <span aria-hidden="true">‹</span> {backLabel}
      </button>
    )
  ) : null;

  const showHeadTop = Boolean(back || onTogglePin || showDefinitionButton);
  const showControls = Boolean(companySelector || companyLabel || periodControl || periodLabel || basisInfo);
  const showIntro = Boolean(question || explanation || coverageInfo);
  const coverageButtonText = coverageInfo
    ? (coverageInfo.reporting !== undefined && coverageInfo.total !== undefined
      ? `${coverageInfo.reporting} / ${coverageInfo.total} reporting`
      : (coverageInfo.total !== undefined ? `${coverageInfo.total} reporting` : 'Report coverage'))
    : null;

  const granularChips = Array.isArray(sliceChips)
    ? sliceChips.filter((chip) => chip && typeof chip === 'object')
    : null;
  const hasSliceChip = slice !== null && slice !== undefined;
  const filterChips = Array.isArray(chips)
    ? chips.filter((chip) => chip && typeof chip === 'object')
    : [];
  const chipText = (chip) => {
    if (typeof chip.text === 'string' && chip.text.trim() !== '') return chip.text;
    if (chip.label !== undefined && chip.value !== undefined) return `${chip.label}: ${chip.value}`;
    return String(chip.label ?? chip.value ?? '');
  };
  const showSearch = Boolean(search && typeof search === 'object');
  const showChipRow = Boolean(
    (hasSliceChip && !granularChips)
    || (granularChips && granularChips.length > 0)
    || filterChips.length > 0
    || filterBar
    || showSearch
    || onClearFilters,
  );
  const analytics = Boolean(chart || figure || resultCount || exportAction);
  const exploreItems = Array.isArray(explore) ? explore.filter((item) => item && typeof item === 'object') : null;
  const exploreNode = explore && !Array.isArray(explore) ? explore : null;

  const detail = detailOpen ? fullPageDetail : null;
  const detailBackControl = detail ? (detail.backHref ? (
    <a className="btn ghost sm report-frame-back" href={detail.backHref}>
      <span aria-hidden="true">‹</span> {detail.backLabel ?? 'Back'}
    </a>
  ) : (
    <button type="button" className="btn ghost sm report-frame-back" onClick={detail.onBack}>
      <span aria-hidden="true">‹</span> {detail.backLabel ?? 'Back'}
    </button>
  )) : null;

  return (
    <ReportNumberProvider preferences={numberPreferences}>
    <>
    <section
      ref={frameRef}
      className="report-frame"
      aria-label={ariaLabel ?? title}
      hidden={detailOpen || undefined}
      aria-hidden={detailOpen ? 'true' : undefined}
      onClickCapture={rememberTrigger}
      onKeyDownCapture={rememberTrigger}
    >
      <style>{FRAME_STYLES}</style>
      {scopeBar}
      <header className="page-head report-frame-head">
        {showHeadTop && (
          <div className="report-frame-head-top">
            {back ?? <span />}
            <div className="report-frame-head-actions">
              {onTogglePin && (
                <button
                  type="button"
                  className={`icbtn report-frame-star${pinned ? ' starred' : ''}`}
                  aria-pressed={Boolean(pinned)}
                  aria-label={`${pinned ? 'Unpin' : 'Pin'} ${titleForLabels}`}
                  title={`${pinned ? 'Unpin' : 'Pin'} ${titleForLabels}`}
                  onClick={onTogglePin}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                    <path
                      d="M12 3.2l2.7 5.5 6 .9-4.4 4.2 1 6-5.3-2.9-5.3 2.9 1-6L3.3 9.6l6-.9L12 3.2z"
                      fill={pinned ? 'currentColor' : 'none'}
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              )}
              {showDefinitionButton && (
                <button
                  type="button"
                  className="btn ghost sm report-frame-definition-button"
                  onClick={() => setDefinitionOpen(true)}
                >
                  <span aria-hidden="true" className="report-frame-info-mark">i</span> Definition
                </button>
              )}
            </div>
          </div>
        )}
        <div className="report-frame-title-row">
          <div>
            {eyebrow && <p className="eyebrow">{eyebrow}</p>}
            {title && <h1>{title}</h1>}
            {metaParts.length > 0 && (
              <p className="report-frame-meta muted">{datedText(metaParts.join(' · '))}</p>
            )}
            {showHeadDefinition && <p className="report-frame-title-definition">{definition}</p>}
          </div>
          {showControls && (
            <div className="report-frame-controls">
              {companySelector}
              {!companySelector && companyLabel && (
                onOpenCompanyPicker ? (
                  <button type="button" className="btn report-frame-company" onClick={onOpenCompanyPicker}>
                    {companyLabel}
                  </button>
                ) : (
                  <span className="tag report-frame-company">{companyLabel}</span>
                )
              )}
              {periodControl}
              {!periodControl && periodLabel && <span className="tag report-frame-period">{datedText(periodLabel)}</span>}
              {basisInfo?.kind === 'segmented' && (
                <ReportSegmented
                  ariaLabel="Currency basis"
                  options={basisInfo.options}
                  value={basisInfo.value}
                  onChange={(next) => onBasisChange?.(next)}
                />
              )}
              {basisInfo && basisInfo.kind !== 'segmented' && (
                <span className="tag report-frame-basis-tag">{basisInfo.label}</span>
              )}
            </div>
          )}
        </div>
      </header>
      {showIntro && (
        <section className="panel report-frame-intro" aria-label="Report question">
          <div className="report-frame-intro-copy">
            {question && <h2>{question}</h2>}
            {explanation && <p className="muted">{explanation}</p>}
          </div>
          {coverageInfo && (
            <button
              type="button"
              className="btn ghost sm report-frame-coverage-button"
              onClick={() => setCoverageOpen(true)}
            >
              {coverageButtonText}
            </button>
          )}
        </section>
      )}
      {headline && <div className="headline-band report-frame-headline">{headline}</div>}
      <div className="tabs report-frame-tabs" role="tablist" aria-label="Report views" onKeyDown={onTabKeyDown}>
        {availableTabs.map(([id, label]) => (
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
      {showChipRow && (
        <div className="chips report-frame-chips">
          {!granularChips && hasSliceChip && (
            <span className="chip active report-frame-slice-chip">
              {sliceLabel ?? 'Filtered slice'}
              {onSliceChange && (
                <button type="button" className="linkish" aria-label="Clear slice filter" onClick={() => onSliceChange(null)}>
                  Clear slice
                </button>
              )}
            </span>
          )}
          {granularChips && granularChips.map((chip, index) => (
            <span className="chip active report-frame-slice-chip" key={chip.key ?? index}>
              {chipText(chip)}
              {typeof chip.onRemove === 'function' && (
                <button
                  type="button"
                  className="linkish"
                  aria-label={chip.removeLabel ?? `Remove ${chip.label ?? 'filter'} filter`}
                  onClick={chip.onRemove}
                >
                  ×
                </button>
              )}
            </span>
          ))}
          {filterChips.map((chip, index) => (
            <span className="chip active report-frame-filter-chip" key={chip.key ?? index}>
              {chipText(chip)}
              {typeof chip.onClear === 'function' && (
                <button
                  type="button"
                  className="linkish"
                  aria-label={chip.clearLabel ?? `Remove ${chip.label ?? 'filter'}`}
                  onClick={chip.onClear}
                >
                  ×
                </button>
              )}
            </span>
          ))}
          {filterBar}
          {showSearch && (
            <span className="report-frame-search">
              <label htmlFor={`${base}-loaded-search`}>{search.label ?? 'Search loaded rows'}</label>
              <input
                id={`${base}-loaded-search`}
                type="search"
                value={search.value ?? ''}
                placeholder={search.placeholder ?? 'Search loaded rows'}
                onChange={(event) => search.onChange?.(event.target.value)}
                aria-describedby={search.hint ? `${base}-loaded-search-hint` : undefined}
              />
              {search.hint && <span id={`${base}-loaded-search-hint`} className="muted">{search.hint}</span>}
            </span>
          )}
          {onClearFilters && (
            <button type="button" className="linkish report-frame-clear" onClick={onClearFilters}>{clearLabel}</button>
          )}
        </div>
      )}
      {availableTabs.filter(([id]) => id === activeTab).map(([id]) => {
        const panel = panels[id];
        const panelSupplied = id === 'overview'
          ? Boolean(panel || analytics)
          : panel !== undefined && panel !== null && panel !== false;
        return (
          <div
            key={id}
            role="tabpanel"
            id={`${base}-panel-${id}`}
            aria-labelledby={`${base}-tab-${id}`}
          >
            {id === 'overview' && analytics && (
              <div className="report-frame-analytics">
                {(chart || figure) && (
                  <div className="report-frame-chart-pair">
                    {chart}
                    {figure && <div className="report-frame-figure panel">{figure}</div>}
                  </div>
                )}
                {(resultCount || exportAction) && (
                  <div className="report-frame-results-head">
                    <div className="report-frame-result-count">{resultCount}</div>
                    {exportAction && <div className="report-frame-export">{exportAction}</div>}
                  </div>
                )}
              </div>
            )}
            {panelSupplied
              ? panel
              : (
                <ReportStatePanel
                  state="unsupported"
                  title={`${REPORT_TABS.find(([tabId]) => tabId === id)?.[1] ?? id} not available`}
                  reason={`This report does not supply a ${String(id)} view.`}
                  alternative="Use another report from Continue exploring or the report library."
                />
              )}
          </div>
        );
      })}
      {exploreItems && exploreItems.length > 0 && (
        <section className="panel report-frame-explore" aria-label="Continue exploring">
          <h2>Continue exploring</h2>
          <div className="report-frame-explore-links">
            {exploreItems.map((item, index) => {
              const label = item.label ?? item.title ?? String(item.key ?? '');
              const description = item.description ?? item.note ?? null;
              const content = (
                <>
                  <span>{label}</span>
                  {description && <small>{description}</small>}
                </>
              );
              const safeHref = safeReportHref(item.href);
              const handler = typeof item.onSelect === 'function' ? item.onSelect : (typeof item.onClick === 'function' ? item.onClick : null);
              if (safeHref) {
                return (
                  <a className="btn report-frame-explore-item" key={item.key ?? index} href={safeHref} onClick={handler ?? undefined}>
                    {content}
                  </a>
                );
              }
              if (handler) {
                return (
                  <button type="button" className="btn report-frame-explore-item" key={item.key ?? index} onClick={handler}>
                    {content}
                  </button>
                );
              }
              // No destination and no handler: plain non-interactive text, never
              // a focusable control that does nothing.
              return (
                <span className="btn report-frame-explore-item" key={item.key ?? index}>
                  {content}
                </span>
              );
            })}
          </div>
        </section>
      )}
      {exploreNode && (
        <section className="panel report-frame-explore" aria-label="Continue exploring">
          <h2>Continue exploring</h2>
          {exploreNode}
        </section>
      )}
      {drawerVisible && (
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
            {(drawerFooter || onOpenFullPage) && (
              <div className="report-frame-drawer-foot">
                {drawerFooter}
                {onOpenFullPage && (
                  <button type="button" className="btn ghost sm report-frame-fullpage-button" onClick={onOpenFullPage}>
                    {drawerFullPageLabel}
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      )}
      {definitionOpen && (
        <>
          <div className="backdrop show" aria-hidden="true" onClick={() => setDefinitionOpen(false)} />
          <div
            ref={definitionRef}
            className="report-frame-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${base}-definition-title`}
            tabIndex={-1}
          >
            <div className="drawer-head">
              <div>
                <p className="drawer-kicker">Definition</p>
                <h2 id={`${base}-definition-title`}>{titleForLabels}</h2>
              </div>
              <button type="button" className="btn ghost sm" aria-label="Close definition" onClick={() => setDefinitionOpen(false)}>
                Close
              </button>
            </div>
            <div className="drawer-body">
              {definition && <p className="report-frame-definition-text">{definition}</p>}
              <div className="facts report-frame-definition-facts">
                {dateSummary && (
                  <div>
                    <span>Scope and date basis</span>
                    <b>{datedText(dateSummary.text)}</b>
                    {dateSummary.note && <small>{datedText(dateSummary.note)}</small>}
                  </div>
                )}
                {filterNames.length > 0 && (
                  <div>
                    <span>Available filters</span>
                    <b>{filterNames.join(', ').replaceAll('_', ' ')}</b>
                  </div>
                )}
                {basisInfo && (
                  <div>
                    <span>Currency</span>
                    <b>{basisInfo.kind === 'none' ? basisInfo.label : (basisInfo.kind === 'tag' ? basisInfo.label : (basisInfo.value === 'document' ? 'Document currency' : 'Company currency'))}</b>
                    <small>{basisNote || basisInfo.note || GROUP_EUR_NOTE}</small>
                  </div>
                )}
                {extraDefinitionItems.map((line, index) => (
                  <div key={`${line.label}-${index}`}>
                    <span>{line.label}</span>
                    <b>{datedText(line.text)}</b>
                  </div>
                ))}
                {calculationItems.map((line, index) => (
                  <div key={`${line.label}-${index}`}>
                    <span>{line.label}</span>
                    <b>{datedText(line.text)}</b>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
      {coverageOpen && coverageInfo && (
        <>
          <div className="backdrop show" aria-hidden="true" onClick={() => setCoverageOpen(false)} />
          <div
            ref={coverageRef}
            className="report-frame-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${base}-coverage-title`}
            tabIndex={-1}
          >
            <div className="drawer-head">
              <div>
                <p className="drawer-kicker">{titleForLabels}</p>
                <h2 id={`${base}-coverage-title`}>Report coverage</h2>
              </div>
              <button type="button" className="btn ghost sm" aria-label="Close report coverage" onClick={() => setCoverageOpen(false)}>
                Close
              </button>
            </div>
            <div className="drawer-body">
              {coverageInfo.note && <p className="muted">{coverageInfo.note}</p>}
              {Array.isArray(coverageInfo.items) && coverageInfo.items.length > 0 ? (
                <CoverageList items={coverageInfo.items} />
              ) : (
                <p className="muted">
                  {coverageInfo.reporting !== undefined && coverageInfo.total !== undefined
                    ? `Reporting ${coverageInfo.reporting} of ${coverageInfo.total}. Per-company coverage detail is not available for this report.`
                    : 'Per-company coverage detail is not available for this report.'}
                </p>
              )}
            </div>
            {onOpenCompanyPicker && (
              <div className="report-frame-dialog-foot">
                <button
                  type="button"
                  className="btn primary sm"
                  onClick={() => { setCoverageOpen(false); onOpenCompanyPicker(); }}
                >
                  Select companies
                </button>
              </div>
            )}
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
      {footNote && <footer className="foot-note report-frame-foot">{datedText(footNote)}</footer>}
    </section>
    {detail && (
      <section
        ref={detailRef}
        className="report-frame report-frame-detail"
        aria-label={detail.ariaLabel ?? `${titleForLabels} detail`}
        tabIndex={-1}
      >
        <style>{FRAME_STYLES}</style>
        <div className="report-frame-detail-head">
          {detailBackControl}
          {detail.title && <h1>{detail.title}</h1>}
        </div>
        {detail.meta && <p className="report-frame-meta muted">{datedText(detail.meta)}</p>}
        <div className="report-frame-detail-body">{detail.content}</div>
      </section>
    )}
    </>
    </ReportNumberProvider>
  );
}
