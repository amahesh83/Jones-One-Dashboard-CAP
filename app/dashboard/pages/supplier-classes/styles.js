export default `
.supplier-classes { min-width: 0; }
.supplier-classes .report-frame { min-width: 0; }
.supplier-classes-synthetic { margin: 0 0 6px; color: var(--status-text); font-size: 12px; font-weight: 700; line-height: 1.6; }
.supplier-classes-group-note { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.5; }
.supplier-classes-figure { min-width: 0; }
.supplier-classes-figure .eyebrow { margin: 0 0 8px; }
.supplier-classes-figure-big { margin: 0 0 8px; color: var(--text); font-size: clamp(1.7rem, 3vw, 2.35rem); font-weight: 700; letter-spacing: -.035em; line-height: 1.15; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.supplier-classes-figure p { margin-bottom: 6px; font-size: 12px; line-height: 1.5; }
.supplier-classes-scope { margin: 0 0 12px; padding: 10px 14px; border: 1px solid var(--border); border-radius: var(--r-card); background: var(--panel); font-size: 12px; line-height: 1.6; }
.supplier-classes-scope p { margin: 0 0 4px; }
.supplier-classes-scope p:last-child { margin-bottom: 0; }
.supplier-classes-scope strong { color: var(--text); }
.supplier-classes-version { margin: 0; color: var(--muted); font-size: 12px; }
.supplier-classes-hint { margin: 0 0 10px; color: var(--muted); font-size: 12px; line-height: 1.5; }
.supplier-classes-status { color: var(--muted); font-size: 12px; line-height: 1.5; }
.supplier-classes-error { color: var(--error-text); font-size: 12px; line-height: 1.5; }
.supplier-classes-error .btn { margin-left: 6px; }
.supplier-spend-window { margin: 0 0 12px; }
.supplier-spend-window p { margin: 0 0 6px; color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.supplier-spend-window-narrowed { padding: 8px 10px; border: 1px solid color-mix(in srgb, var(--accent) 25%, var(--line)); border-radius: 9px; background: var(--accent-soft); }
.supplier-spend-window-narrowed p { color: var(--text); }
.supplier-spend-window-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; }
.supplier-spend-window .linkish { min-height: 30px; font-size: 12px; cursor: pointer; }
.supplier-spend-window-form { padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-soft); }
.supplier-spend-window-fields { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; margin: 6px 0 8px; }
.supplier-spend-window-fields label { color: var(--text); font-size: 12px; font-weight: 700; }
.supplier-spend-window-fields input { min-height: 30px; padding: 3px 7px; border: 1px solid var(--line-strong); border-radius: 7px; background: var(--surface); color: var(--text); font: inherit; font-size: 12px; }
.supplier-spend-window-fields input[aria-invalid='true'] { border-color: var(--error-text); }
.supplier-spend-window .supplier-spend-window-error { color: var(--error-text); font-size: 12px; line-height: 1.5; }
.supplier-classes-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: var(--s4); }
.supplier-classes-filters { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 4px 12px; min-width: 0; }
.supplier-classes-filters .sort-control { margin: 0 0 10px; }
.supplier-classes-filters .supplier-classes-chips { margin: 0 0 var(--s4); }
.supplier-classes .report-frame-headline { flex-wrap: wrap; align-items: flex-start; }
.supplier-classes-chart-card { min-width: 0; margin: 0 0 16px; padding: 15px; border: 1px solid var(--border); border-radius: var(--r-card); background: var(--panel); }
.supplier-classes-chart-card h2 { margin: 0 0 5px; font-size: 14px; }
.supplier-classes-chart { display: grid; gap: 7px; margin-top: 10px; }
.supplier-classes-bar-row { display: grid; grid-template-columns: minmax(110px, 1fr) minmax(100px, 2fr) minmax(80px, .7fr); align-items: center; gap: 10px; color: var(--text); font-size: 12px; }
.supplier-classes-track { position: relative; height: 12px; overflow: hidden; border-radius: 99px; background: var(--panel2); }
.supplier-classes-fill { position: absolute; top: 2px; bottom: 2px; left: 0; border-radius: 99px; background: var(--accent); }
.supplier-classes-fill.negative { background: var(--warn); }
.supplier-classes-bar-value { overflow-wrap: anywhere; text-align: right; font-variant-numeric: tabular-nums; }
.supplier-classes-legend { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 6px var(--s4); margin: 12px 0 0; padding: 12px 0 0; border-top: 1px solid var(--border); list-style: none; font-size: 12px; }
.supplier-classes-legend li { display: flex; align-items: center; gap: 6px; color: var(--muted); }
.supplier-classes-legend b { margin-left: auto; color: var(--text); font-variant-numeric: tabular-nums; }
.supplier-classes-table-hint { margin: 0 0 7px; color: var(--muted); font-size: 12px; line-height: 1.4; }
.supplier-classes-table-wrap { max-width: 100%; min-width: 0; overflow-x: visible; contain: paint; position: relative; border: 1px solid var(--border); border-radius: var(--r-card); background: var(--panel); }
.supplier-classes-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.supplier-classes-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 12px; }
.supplier-classes-table th, .supplier-classes-table td { padding: 8px 10px; border-bottom: 1px solid var(--border); text-align: left; white-space: nowrap; }
.supplier-classes-table thead th { color: var(--muted); font-size: 12px; font-weight: 700; }
.supplier-classes-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.supplier-classes-table thead th:first-child { position: sticky; left: 0; z-index: 3; background: var(--panel-solid, var(--panel)); }
.supplier-classes-table tbody td:first-child { position: sticky; left: 0; z-index: 1; background: var(--panel-solid, var(--panel)); }
.supplier-classes-row-group { min-width: 0; margin: 0 0 var(--s5); }
.supplier-classes-row-group h3 { margin: 0 0 5px; font-size: 13px; }
@media (max-width: 680px) {
  .supplier-classes-synthetic { font-size: 12px; }
  .supplier-classes-chart-card { padding: 12px 9px; }
  .supplier-classes-bar-row { grid-template-columns: minmax(84px, 1fr) minmax(58px, .9fr) minmax(65px, .8fr); gap: 6px; font-size: 12px; }
  .supplier-classes-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; }
  .supplier-classes-table { min-width: 620px; font-size: 12px; }
  .supplier-classes-table th, .supplier-classes-table td { padding: 7px; }
}
@media (max-width: 1100px) { .supplier-classes-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; } }
.supplier-classes-table-wrap.report-frame-table-scroll-x { contain: paint; position: relative; overflow-x: auto; overscroll-behavior-inline: contain; }
.eur-panel { min-width: 0; margin-bottom: 12px; padding: 16px; }
.eur-panel h2, .eur-panel h3 { margin: 0 0 8px; }
`;
