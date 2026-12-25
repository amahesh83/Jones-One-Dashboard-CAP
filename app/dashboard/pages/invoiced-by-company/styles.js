export default `
.invoiced-by-company { min-width: 0; }
.invoiced-by-company .report-frame { min-width: 0; }
.invoiced-by-company-scope { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 22px; margin: 0 0 14px; padding: 11px 14px; }
.invoiced-by-company-scope p { margin: 0; color: var(--text); font-size: 12px; line-height: 1.5; }
.invoiced-by-company-scope strong { font-weight: 700; }
.invoiced-by-company-scope-basis { color: var(--muted); }
.invoiced-by-company-meta, .invoiced-by-company-hint, .invoiced-by-company-partial,
.invoiced-by-company-status, .invoiced-by-company-eur-note, .invoiced-by-company-row-count,
.invoiced-by-company-exports-note { color: var(--muted); font-size: 12px; line-height: 1.5; }
.invoiced-by-company-error { color: var(--bad); font-size: 12px; line-height: 1.5; }
.invoiced-by-company-error button { min-height: 30px; padding: 0 9px; border: 1px solid var(--border2); border-radius: 7px; background: var(--panel2); color: var(--text); cursor: pointer; font-size: 12px; font-weight: 600; }
.invoiced-by-company-controls { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px 16px; margin-bottom: 10px; }
.invoiced-by-company-chips { margin-bottom: 0; }
.invoiced-by-company-bars { display: grid; gap: 2px; margin-bottom: 12px; }
.invoiced-by-company-bar { display: grid; grid-template-columns: minmax(120px, .7fr) minmax(140px, 2fr) minmax(110px, .8fr); align-items: center; gap: 10px; width: 100%; min-width: 0; padding: 8px 10px; border: 1px solid transparent; border-radius: var(--r-card); background: transparent; color: var(--text); font-size: 12px; text-align: left; }
.invoiced-by-company-bar:hover { background: var(--panel2); }
.invoiced-by-company-bar[aria-pressed='true'] { border-color: var(--accent); background: var(--accent-soft); }
.invoiced-by-company-bar-label { min-width: 0; overflow-wrap: anywhere; }
.invoiced-by-company-bar-track { position: relative; min-width: 0; height: 12px; overflow: hidden; border-radius: 999px; background: var(--panel2); }
.invoiced-by-company-bar-track::after { position: absolute; top: 0; bottom: 0; left: 50%; width: 1px; background: var(--border2); content: ''; }
.invoiced-by-company-bar-fill { position: absolute; top: 2px; left: 50%; height: 8px; border-radius: 0 999px 999px 0; background: var(--accent); }
.invoiced-by-company-bar[data-origin='NON_PO'] .invoiced-by-company-bar-fill { background: var(--good); }
.invoiced-by-company-bar .invoiced-by-company-bar-fill.negative { right: 50%; left: auto; border-radius: 999px 0 0 999px; background: var(--warn); }
.invoiced-by-company-bar-value { min-width: 0; overflow-wrap: anywhere; text-align: right; font-variant-numeric: tabular-nums; }
.invoiced-by-company-detail { margin: 0 0 12px; padding: 9px 12px; border: 1px solid var(--border); border-radius: var(--r-card); background: var(--panel2); color: var(--text); font-size: 12px; line-height: 1.5; }
.invoiced-by-company-table-hint { display: none; margin: 0 0 7px; color: var(--muted); font-size: 12px; line-height: 1.4; }
.invoiced-by-company-table-wrap { max-width: 100%; min-width: 0; overflow-x: visible; contain: paint; position: relative; }
.invoiced-by-company-table-wrap:focus-visible { outline: 3px solid var(--accent2); outline-offset: 2px; }
.invoiced-by-company-table { width: 100%; min-width: 620px; border-collapse: collapse; font-size: 12px; }
.invoiced-by-company-table th, .invoiced-by-company-table td { padding: 8px 10px; border-bottom: 1px solid var(--border); text-align: left; white-space: nowrap; }
.invoiced-by-company-table thead th { color: var(--muted); font-size: 12px; font-weight: 700; }
.invoiced-by-company-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.invoiced-by-company-table thead th:first-child { position: sticky; left: 0; z-index: 3; background: var(--panel-solid, var(--panel)); }
.invoiced-by-company-table tbody td:first-child { position: sticky; left: 0; z-index: 1; background: var(--panel-solid, var(--panel)); }
.invoiced-by-company-eur-note { margin-top: 12px; }
.invoiced-by-company-scope-group { color: var(--muted); }
.invoiced-by-company-chart { min-width: 0; padding: 16px 20px; }
.invoiced-by-company-chart h2 { margin: 0 0 10px; }
.invoiced-by-company-figure { min-width: 0; }
.invoiced-by-company-figure .eyebrow { margin: 0 0 8px; }
.invoiced-by-company-figure-title { margin: 0 0 8px; color: var(--text); font-size: clamp(1.5rem, 2.6vw, 2.05rem); font-weight: 700; letter-spacing: -.035em; line-height: 1.2; overflow-wrap: anywhere; }
.invoiced-by-company-figure p { margin-bottom: 6px; font-size: 12px; line-height: 1.5; }
.invoiced-by-company-detail a { color: var(--accent2); font-weight: 600; }
@media (max-width: 680px) {
  .invoiced-by-company-bar { grid-template-columns: minmax(80px, .8fr) minmax(60px, 1fr) minmax(74px, .8fr); gap: 6px; padding: 7px 6px; font-size: 12px; }
  .invoiced-by-company-table-hint { display: block; }
  .invoiced-by-company-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; }
  .invoiced-by-company-table { font-size: 12px; }
  .invoiced-by-company-scope { align-items: flex-start; flex-direction: column; gap: 4px; padding: 10px 12px; }
}
@media (max-width: 1100px) { .invoiced-by-company-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; } }
.invoiced-by-company-table-wrap.report-frame-table-scroll-x { contain: paint; position: relative; overflow-x: auto; overscroll-behavior-inline: contain; }
.invoiced-by-company-company-parent th { padding: 8px 10px; border-top: 1px solid var(--line); background: var(--surface-soft, var(--panel2)); color: var(--text); font-weight: 700; text-align: left; font-size: 12px; }
.invoiced-by-company-company-children-note { color: var(--text-muted-strong, var(--muted)); font-weight: 500; font-size: 12px; }
`;
