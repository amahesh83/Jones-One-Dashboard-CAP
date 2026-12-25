export default `
.supplier-po-counts { min-width: 0; }
.supplier-po-scope { margin: 0 0 14px; padding: 11px 14px; }
.supplier-po-scope p { margin: 4px 0; color: var(--muted); font-size: 12px; line-height: 1.6; }
.supplier-po-scope strong { color: var(--text); }
.supplier-po-scope .supplier-po-synthetic { color: var(--status-text); font-weight: 700; }
.supplier-po-scope .supplier-po-version { margin: 0; font-size: 12px; }
.supplier-po-row-count { margin: 0 0 10px; color: var(--muted); font-size: 12px; line-height: 1.5; }
.supplier-po-export-note { margin: 0 0 10px; color: var(--muted); font-size: 12px; line-height: 1.5; }
.supplier-po-status { color: var(--muted); font-size: 12px; line-height: 1.5; }
.supplier-po-error { color: var(--error-text); font-size: 12px; line-height: 1.5; }
.supplier-po-error .btn { margin-left: 6px; }
.supplier-po-hint { margin: 0 0 10px; color: var(--muted); font-size: 12px; line-height: 1.5; }
.supplier-po-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.supplier-po-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; min-width: 0; }
.supplier-po-filters .sort-control { margin: 0; }
.supplier-po-filters .supplier-po-chips { margin: 0 0 10px; }
.supplier-po-headline { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s5); width: 100%; }
.supplier-po-group-note { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.5; }
.supplier-po-figure { flex-direction: column; align-items: flex-start; gap: 8px; min-width: 0; }
.supplier-po-figure .eyebrow { margin: 0; }
.supplier-po-figure .txt { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.supplier-po-figure .big { color: var(--text); font-size: clamp(1.7rem, 3vw, 2.35rem); font-weight: 700; letter-spacing: -.035em; line-height: 1.15; overflow-wrap: anywhere; }
.supplier-po-figure .cap { color: var(--muted); font-size: 12px; line-height: 1.5; }
.supplier-po-figure p.muted { margin: 0; font-size: 12px; line-height: 1.5; }
.supplier-po-row-count-block { margin: 0 0 10px; }
.supplier-po-order-note { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.5; }
.supplier-po-pager { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 12px 0 4px; font-size: 12px; }
.supplier-po-pager-text { color: var(--muted); }
.supplier-po-table tbody th:first-child { position: sticky; left: 0; z-index: 1; background: var(--panel-solid, var(--panel)); }
.supplier-po-table thead th:first-child { position: sticky; left: 0; z-index: 3; background: var(--panel-solid, var(--panel)); }
.supplier-po-chart-card { min-width: 0; margin: 0 0 16px; padding: 15px; border: 1px solid var(--border); border-radius: var(--r-card); background: var(--panel); }
.supplier-po-chart-card h2 { margin: 0 0 5px; font-size: 14px; }
.supplier-po-chart { display: grid; gap: 7px; margin-top: 10px; }
.supplier-po-bar-row { display: grid; grid-template-columns: minmax(110px, 1fr) minmax(100px, 2fr) minmax(60px, .5fr); align-items: center; gap: 10px; color: var(--text); font-size: 12px; }
.supplier-po-track { position: relative; height: 12px; overflow: hidden; border-radius: 99px; background: var(--panel2); }
.supplier-po-fill { position: absolute; top: 2px; bottom: 2px; left: 0; border-radius: 99px; background: var(--accent); }
.supplier-po-bar-value { overflow-wrap: anywhere; text-align: right; font-variant-numeric: tabular-nums; }
.supplier-po-table-hint { margin: 0 0 7px; color: var(--muted); font-size: 12px; line-height: 1.4; }
.supplier-po-table-wrap { max-width: 100%; min-width: 0; overflow-x: visible; contain: paint; position: relative; border: 1px solid var(--border); border-radius: var(--r-card); background: var(--panel); }
.supplier-po-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.supplier-po-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 12px; }
.supplier-po-table th, .supplier-po-table td { padding: 8px 10px; border-bottom: 1px solid var(--border); text-align: left; white-space: nowrap; }
.supplier-po-table thead th { color: var(--muted); font-size: 12px; font-weight: 700; }
.supplier-po-table tbody th { font-weight: 600; }
.supplier-po-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.supplier-po-exports { display: grid; gap: 10px; margin: 16px 0; }
.supplier-po-exports fieldset { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0; padding: 0; border: 0; }
.supplier-po-exports legend { min-width: 110px; padding: 0; font-size: 12px; font-weight: 700; }
.supplier-po-exports > p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.5; }
@media (max-width: 680px) {
  .supplier-po-scope p { font-size: 12px; }
  .supplier-po-chart-card { padding: 12px 9px; }
  .supplier-po-bar-row { grid-template-columns: minmax(84px, 1fr) minmax(58px, .9fr) minmax(50px, .6fr); gap: 6px; font-size: 12px; }
  .supplier-po-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; }
  .supplier-po-table { min-width: 620px; font-size: 12px; }
  .supplier-po-table th, .supplier-po-table td { padding: 7px; }
  .supplier-po-exports fieldset { gap: 6px; }
  .supplier-po-exports legend { width: 100%; }
  .supplier-po-headline { gap: var(--s3); }
}
@media (max-width: 1100px) { .supplier-po-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; } }
.supplier-po-table-wrap.report-frame-table-scroll-x { contain: paint; position: relative; overflow-x: auto; overscroll-behavior-inline: contain; }
`;
