export default `
.home { min-width: 0; }
/* Page-local AA overrides: the shared --sub token on KPI cards, --accent2 on active chips, and
   --accent2 on the area-card open line all fall short of 4.5:1 as small text in the light theme
   (axe on the Home spec, both themes). Mixing toward --text darkens in light and lightens in
   dark, so the same declarations pass in both; the global tokens are untouched. */
.home .chip.active { color: color-mix(in srgb, var(--accent2) 60%, var(--text)); }
.home-scope-line { color: var(--muted); font-size: 12px; line-height: 1.6; max-width: 860px; }
.home-scope-line strong { color: var(--text); }
.home-status { color: var(--text-muted-strong); font-size: 11px; line-height: 1.5; }
.home-error { color: var(--error-text); font-size: 11px; line-height: 1.5; }
.home-error button, .home-refresh, .home-more { position: relative; z-index: 1; min-height: 30px; padding: 0 9px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 10px; font-weight: 600; }
.home-error button:hover, .home-refresh:hover, .home-more:hover { border-color: var(--accent); }
.home-panel { margin-bottom: var(--s4); }
.home-panel h2 { margin: 0 0 4px; font-size: 16px; }
.home-note { color: var(--text-muted-strong); font-size: 11px; line-height: 1.5; margin: 0 0 var(--s3); }
.home-meta { color: var(--muted); font-size: 10px; margin: 0 0 var(--s3); }
.home-kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--s3); margin-bottom: var(--s4); align-items: stretch; }
.home-kpi { position: relative; display: flex; flex-direction: column; gap: var(--s1); width: 100%; min-width: 0; padding: var(--s4); text-align: left; font: inherit; }
.home-kpi:focus-within { outline: 2px solid var(--accent2); outline-offset: 2px; }
.home-kpi-open { display: flex; align-items: center; justify-content: space-between; width: 100%; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; cursor: pointer; text-align: left; }
.home-kpi-open:focus-visible { outline: none; }
.home-kpi-open::after { content: ''; position: absolute; inset: 0; border-radius: inherit; }
.home-kpi-label { font-size: 11px; color: var(--muted); font-weight: 600; }
.home-kpi-arrow { color: var(--accent2); font-weight: 700; }
.home-kpi-value { display: block; font-size: 20px; font-weight: 750; letter-spacing: -.02em; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.home-kpi-headline { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px var(--s2); min-width: 0; }
.home-kpi-headline .home-kpi-value { min-width: 0; }
.home-kpi-rows { position: relative; z-index: 1; flex: 0 0 auto; min-height: 24px; padding: 0 8px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 10px; font-weight: 650; white-space: nowrap; }
.home-kpi-rows:hover { border-color: var(--accent); background: var(--accent-soft); }
.home-kpi-reason { display: block; font-size: 12px; font-weight: 650; line-height: 1.35; color: var(--text); }
.home-kpi-sub { display: block; color: var(--muted); font-size: 10px; line-height: 1.45; }
.home-kpi-basis { overflow-wrap: anywhere; }
.home-kpi-status { display: block; color: var(--status-text); font-size: 10px; font-weight: 650; line-height: 1.45; }
.home-kpi-details { position: relative; z-index: 1; margin-top: var(--s2); padding-top: var(--s2); border-top: 1px solid var(--border); font-size: 10px; }
.home-kpi-details summary { width: max-content; min-height: 24px; color: var(--muted); font-weight: 600; cursor: pointer; }
.home-kpi-details summary:hover { color: var(--text); }
.home-kpi-details-body { display: grid; gap: var(--s1); margin-top: var(--s1); }
.home-kpi-fig { display: block; padding-top: 6px; }
.home-kpi-fig + .home-kpi-fig { border-top: 1px solid var(--border); }
.home-kpi-exact { display: block; font-weight: 700; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.home-kpi-none { margin: 0; color: var(--muted); }
.home-kpi-meta { display: block; padding-top: 6px; color: color-mix(in srgb, var(--sub) 55%, var(--text)); font-size: 10px; line-height: 1.45; overflow-wrap: anywhere; }
.home .page-head { flex-wrap: wrap; align-items: flex-end; }
.home-customize-trigger { flex: 0 0 auto; cursor: pointer; white-space: nowrap; }
.home-chart-grid { display: grid; grid-template-columns: minmax(0, 1.75fr) minmax(0, 1fr); gap: var(--s4); align-items: start; margin-bottom: var(--s4); }
.home-chart-grid > .home-panel { margin-bottom: 0; }
.home-panel-head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s3); flex-wrap: wrap; }
.home-line-wrap { position: relative; height: 220px; margin: var(--s2) 0; border: 1px solid var(--line); border-radius: var(--r-card); background: var(--surface-soft); overflow: hidden; }
.home-line-svg { position: absolute; inset: 0; width: 100%; height: 100%; }
.home-trend-point { position: absolute; width: 14px; height: 14px; padding: 0; border-radius: 50%; border: 3px solid var(--accent); background: var(--panel-solid); transform: translate(-50%, -50%); cursor: pointer; }
.home-trend-point:hover { background: var(--accent-soft); }
.home-axis { display: flex; justify-content: space-between; gap: var(--s3); color: var(--muted); font-size: 10px; }
.home-series-legend { display: flex; flex-wrap: wrap; gap: 6px 14px; margin: 0 0 var(--s2); font-size: 10px; color: var(--muted); }
.home-series-legend span { display: inline-flex; align-items: center; gap: 6px; }
.home-dot { width: 9px; height: 9px; border-radius: 50%; display: inline-block; flex: 0 0 auto; }
.home-bars { display: grid; gap: 4px; margin: var(--s2) 0 var(--s3); }
.home-bar-row { display: grid; grid-template-columns: minmax(120px, .7fr) minmax(110px, 1.6fr) auto; gap: 10px; align-items: center; width: 100%; padding: 6px 8px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--text); font-size: 11px; text-align: left; }
button.home-bar-row { cursor: pointer; font: inherit; }
button.home-bar-row:hover { border-color: var(--accent); background: var(--panel2); }
.home-bar-label { overflow-wrap: anywhere; }
.home-bar-track { position: relative; height: 11px; overflow: hidden; border-radius: 999px; background: var(--panel2); }
.home-bar-track::after { position: absolute; top: 0; bottom: 0; left: 50%; width: 1px; background: var(--border2); content: ''; }
.home-bar-fill { position: absolute; top: 2px; left: 50%; height: 7px; border-radius: 0 999px 999px 0; background: var(--accent); }
.home-bar-fill.negative { left: auto; right: 50%; border-radius: 999px 0 0 999px; background: var(--amber); }
.home-bar-value { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.home-bar-gap { color: var(--muted); cursor: default; }
.home-series h3 { font-size: 12px; margin: 12px 0 6px; }
.home-trend-selectors { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 0 var(--s2); margin-bottom: var(--s2); }
.home-trend-selectors .chips { margin-bottom: 0; }
.home-trend-series-title { font-size: 12px; margin: 4px 0 4px; }
.home-trend-drill-note { margin: var(--s2) 0 0; }
.home-donut-wrap { display: grid; grid-template-columns: 190px minmax(0, 1fr); gap: var(--s4); align-items: start; }
.home-donut { width: 190px; height: 190px; }
.home-legend { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.home-legend button { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 8px; align-items: center; width: 100%; padding: 6px 8px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--text); font-size: 11px; text-align: left; cursor: pointer; font: inherit; }
.home-legend button:hover { border-color: var(--accent); background: var(--panel2); }
.home-legend .home-dot { width: 10px; height: 10px; }
.home-legend-amount { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.home-table-hint { margin: 8px 0 6px; color: var(--text-muted-strong); font-size: 9px; }
.home-table-wrap { max-width: 100%; min-width: 0; overflow-x: visible; margin-top: var(--s3); }
.home-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.home-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 11px; }
.home-table th, .home-table td { padding: 7px 10px; border-bottom: 1px solid var(--line); text-align: left; white-space: nowrap; }
.home-table thead th { position: sticky; top: var(--topbar-height, 64px); z-index: 2; color: var(--text-muted-strong); font-size: 10px; font-weight: 700; background: var(--panel-solid); }
.home .home-chart-table-wrap { overflow-x: visible; }
.home .home-chart-table thead th { position: sticky; top: var(--topbar-height, 64px); z-index: 2; background: var(--panel-solid); }
@media (max-width: 1100px) {
  .home-table-wrap, .home .home-chart-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; }
}
.home-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.home-areas { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: var(--s3); }
.home-area { display: block; width: 100%; text-align: left; cursor: pointer; font: inherit; }
.home-area-name { display: block; font-size: 14px; font-weight: 750; margin-bottom: 4px; }
.home-area-blurb { display: block; color: var(--muted); font-size: 11px; line-height: 1.5; }
.home-area-open { display: block; margin-top: 8px; color: color-mix(in srgb, var(--accent2) 65%, var(--text)); font-size: 11px; font-weight: 700; }
.home-needs-count { font-size: 22px; font-weight: 750; letter-spacing: -.02em; font-variant-numeric: tabular-nums; margin: 0 0 6px; }
.home-dialog { width: min(545px, calc(100vw - 24px)); max-height: 90dvh; padding: 18px; border: 1px solid var(--line-strong); border-radius: 16px; background: var(--surface); color: var(--text); box-shadow: 0 22px 60px rgba(7, 24, 46, .3); }
.home-dialog::backdrop { background: rgba(8, 23, 43, .45); }
.home-dialog-head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s3); }
.home-dialog-head h2 { margin: 0; font-size: 16px; }
.home-dialog-note { margin: 6px 0 0; color: var(--text-muted-strong); font-size: 11px; line-height: 1.5; }
.home-dialog-close { min-width: 44px; min-height: 34px; padding: 0 12px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 11px; font-weight: 650; }
.home-dialog-close:hover { border-color: var(--accent); }
.home-order-list { list-style: none; display: grid; gap: 6px; margin: var(--s3) 0; padding: 0; }
.home-order-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 10px; border: 1px solid var(--border); border-radius: 10px; background: var(--panel2); }
.home-order-name { display: inline-flex; align-items: center; gap: 10px; font-size: 12px; font-weight: 650; }
.home-order-num { display: inline-grid; place-items: center; width: 22px; height: 22px; flex: 0 0 22px; border-radius: 50%; background: var(--accent-soft); color: var(--accent-strong, var(--accent)); font-size: 11px; font-variant-numeric: tabular-nums; }
.home-order-actions { display: inline-flex; gap: 6px; }
.home-order-actions button { display: inline-grid; place-items: center; min-width: 44px; min-height: 40px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 14px; font-weight: 700; }
.home-order-actions button:hover:not(:disabled) { border-color: var(--accent); background: var(--accent-soft); }
.home-order-actions button:disabled { opacity: .45; cursor: not-allowed; }
.home-dialog-status { margin: 0 0 var(--s2); min-height: 1.5em; color: var(--text-muted-strong); font-size: 11px; line-height: 1.5; }
.home-dialog-foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: var(--s3); }
.home-dialog-buttons { display: inline-flex; gap: 8px; margin-left: auto; }
.home-dialog-foot .btn { min-height: 36px; cursor: pointer; }
@media (min-width: 1101px) {
  .home-chart-grid:not(.single) .home-donut-wrap { grid-template-columns: 150px minmax(0, 1fr); gap: var(--s3); }
  .home-chart-grid:not(.single) .home-donut { width: 150px; height: 150px; }
}
@media (max-width: 1100px) {
  .home-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .home-chart-grid { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 680px) {
  .home-kpis { grid-template-columns: 1fr; }
  .home-donut-wrap { grid-template-columns: 1fr; }
  .home-donut { margin: 0 auto; }
  .home-bar-row { grid-template-columns: minmax(52px, 1fr) minmax(36px, 1fr) auto; gap: 4px; padding: 6px 4px; font-size: 10px; }
  .home-line-wrap { height: 180px; }
  .home-areas { grid-template-columns: 1fr; }
}
/* Keep the unified filter bar (Home) within the one-screen overview budget
   without losing any figure, note or exact scope line. */
.home .page-head { margin-bottom: var(--s2); }
.home .page-head .eyebrow { margin-bottom: 4px; }
.home .page-head h1 { margin: 0; font-size: 23px; }
.home-scope-line { font-size: 11px; line-height: 1.4; }
.home .filter-bar { margin-bottom: var(--s2); }
.home-kpis { margin-bottom: var(--s2); }
.home-kpi { padding: var(--s3); }
.home-kpi-details { margin-top: var(--s1); padding-top: var(--s1); }
.home-meta { line-height: 1.35; margin-bottom: var(--s2); }
.home-trend-selectors { margin-bottom: var(--s1); }
/* The detailed date and version explanation sits below the overview panels,
   closed by default, so it stays in the DOM without taking prime space. */
.home-scope-details { margin: var(--s4) 0 var(--s2); padding-top: var(--s2); border-top: 1px solid var(--border); color: var(--muted); font-size: 11px; line-height: 1.5; }
.home-scope-details summary { width: max-content; max-width: 100%; min-height: 28px; color: var(--text-muted-strong); font-weight: 650; cursor: pointer; }
.home-scope-details summary:hover { color: var(--text); }
.home-scope-details p { max-width: 860px; margin: var(--s1) 0 0; overflow-wrap: anywhere; }
.home-scope-details strong { color: var(--text); }
`;
