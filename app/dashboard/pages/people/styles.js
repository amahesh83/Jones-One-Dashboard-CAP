export default `
.people { min-width: 0; }
.people-scope { display: grid; gap: 4px; padding: 10px 12px; }
.people-scope p { margin: 0; color: var(--text-muted-strong); font-size: 11px; line-height: 1.6; }
.people-scope strong { color: var(--text); }
.people-version { font-weight: 700; }
.people-note { max-width: 960px; margin: 0 0 16px; padding: 11px 13px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-soft); color: var(--text-muted-strong); font-size: 11px; line-height: 1.65; }
.people-note .people-synthetic { color: var(--status-text); font-weight: 700; }
.people-summary { max-width: 960px; margin: 0 0 14px; color: var(--text-muted-strong); font-size: 11px; line-height: 1.6; }
.people-section { margin: 20px 0 26px; }
.people-section h2 { margin: 0 0 9px; color: var(--text); font-size: 15px; }
.people-legend { max-width: 960px; margin: 0 0 9px; color: var(--text-muted-strong); font-size: 11px; line-height: 1.55; }
.people-count { margin: 0 0 9px; color: var(--text-muted-strong); font-size: 11px; line-height: 1.55; }
.people-warning { max-width: 960px; margin: 9px 0 0; color: var(--status-text); font-size: 11px; line-height: 1.55; }
.people-table-wrap { max-width: 100%; min-width: 0; overflow-x: visible; }
.people-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.people-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 11px; }
.people-table th, .people-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; white-space: nowrap; }
.people-table thead th { color: var(--text-muted-strong); font-size: 10px; font-weight: 700; }
.people-table tbody th { font-weight: 600; }
.people-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.people-status, .people-error { color: var(--text-muted-strong); font-size: 11px; line-height: 1.55; }
.people-coverage-rows .report-rows-sort { border: 0; background: none; padding: 0; font: inherit; color: inherit; text-transform: inherit; letter-spacing: inherit; cursor: pointer; }
.people-coverage-rows .report-rows-sort:hover { color: var(--text); }
.people-coverage-rows .report-rows-sort-mark { font-size: 9px; }
.people-coverage-rows .report-rows-sort-control { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0 0 8px; }
.people-coverage-rows .report-rows-sort-control label { font-size: 11px; font-weight: 700; color: var(--text-muted-strong); }
.people-coverage-rows .report-rows-sort-control select { font: inherit; max-width: 100%; }
.people-coverage-rows .report-rows-count { margin: 6px 0 0; color: var(--text-muted-strong); font-size: 11px; line-height: 1.5; }
.people-coverage-rows .report-rows-pager { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; font-size: 11px; }
.people-coverage-rows .report-rows-page-size { display: inline-flex; align-items: center; gap: 6px; color: var(--text-muted-strong); }
.people-coverage-rows .report-rows-page-size select { font: inherit; }
.people-coverage-rows .report-rows-error { color: var(--error-text); font-size: 11px; line-height: 1.55; }
.people-error { color: var(--error-text); }
.people-error button { min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 11px; font-weight: 600; }
.people-error button:hover { border-color: var(--accent); }
@media (max-width: 680px) {
  .people-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; }
  .people-table { min-width: 900px; font-size: 10px; }
  .people-table th, .people-table td { padding: 7px; }
}
@media (max-width: 1100px) { .people-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; } }

/* ReportNumber visually-hidden text is positioned; keep it clipped by the scroll wrapper. */
.people .report-rows-table-wrap, .people .people-table-wrap, .people .po-overview-table-wrap { position: relative; }
.people { min-width: 0; max-width: 100%; }
`;
