export default `
.payables-ageing { min-width: 0; }
.payables-ageing-intro { max-width: none; margin: 0 0 14px; padding: 9px 13px; border: 1px solid color-mix(in srgb, var(--accent) 22%, var(--line)); border-radius: 10px; background: var(--accent-soft); }
.payables-ageing-intro .eyebrow { margin: 0 0 6px; color: var(--text-muted-strong); }
.payables-ageing-intro p:not(.eyebrow) { margin: 4px 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.55; }
.payables-ageing-intro .payables-ageing-synthetic { color: var(--status-text); font-weight: 700; }
.payables-ageing-intro strong { color: var(--text); }
.payables-ageing-version { margin: 0 0 6px; color: var(--text-muted-strong); font-size: 12px; }
.payables-ageing-section { margin: 20px 0 26px; }
.payables-ageing-section-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 9px; }
.payables-ageing-section-heading h2 { margin: 0; color: var(--text); font-size: 15px; }
.payables-ageing-section > h2 { margin: 0 0 9px; color: var(--text); font-size: 15px; }
.payables-ageing-table-hint { max-width: 960px; margin: 0 0 7px; color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.payables-ageing-table-wrap { max-width: 100%; min-width: 0; overflow-x: visible; }
.payables-ageing-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.payables-ageing-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 12px; }
.payables-ageing-table th, .payables-ageing-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; white-space: nowrap; }
.payables-ageing-table thead th { position: sticky; top: var(--topbar-height, 64px); z-index: 2; background: var(--panel-solid); color: var(--text-muted-strong); font-size: 12px; font-weight: 700; box-shadow: inset 0 -1px 0 var(--line); }
.payables-ageing-table tbody th { position: sticky; left: 0; z-index: 1; background: var(--panel-solid); font-weight: 600; }
.payables-ageing-table thead th:first-child { left: 0; z-index: 3; }
.payables-ageing-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.payables-ageing-status, .payables-ageing-error { color: var(--text-muted-strong); font-size: 12px; line-height: 1.55; }
.payables-ageing-error { color: var(--error-text); }
.payables-ageing-sort-note { margin: 0 0 7px; color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.payables-ageing-error button, .payables-ageing-more { min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 12px; font-weight: 600; }
.payables-ageing-error button:hover, .payables-ageing-more:hover:not(:disabled) { border-color: var(--accent); }
.payables-ageing-more:disabled { cursor: not-allowed; opacity: 0.7; }
.payables-ageing-more { margin-top: 9px; }
.payables-ageing-filters { margin: 4px 0 8px; min-width: 0; }
.payables-ageing-filters fieldset { border: 1px solid var(--border); border-radius: 8px; padding: 7px 10px; margin: 0 0 8px; }
.payables-ageing-filters legend { font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: var(--text-muted-strong); padding: 0 4px; }
.payables-ageing-filter { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 5px 0; }
.payables-ageing-filter-label { font-size: 12px; font-weight: 700; color: var(--muted); min-width: 64px; }
.payables-ageing-filter-empty, .payables-ageing-filter-hint { font-size: 12px; color: var(--muted); }
.payables-ageing-filter-hint { margin: 6px 0 0; line-height: 1.5; }
.payables-ageing-filter-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.payables-ageing-figure { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.payables-ageing-figure .eyebrow { margin: 0; color: var(--muted); font-size: 12px; font-weight: 750; letter-spacing: .08em; text-transform: uppercase; }
.payables-ageing-figure-value { margin: 0; font-size: 20px; font-weight: 700; line-height: 1.2; letter-spacing: -.02em; overflow-wrap: anywhere; }
.payables-ageing-figure p { margin: 0; font-size: 12px; line-height: 1.5; }
.payables-ageing-figure .payables-ageing-eur-value { font-size: 26px; font-weight: 700; line-height: 1.15; }
.payables-ageing-eur-value .eur-amount > span:first-child { font-size: 26px; }
.payables-ageing-eur-value .eur-detail { font-weight: 400; }
.payables-ageing .eur-panel { min-width: 0; margin-bottom: 12px; padding: 16px; }
.payables-ageing .eur-panel h2 { margin: 0 0 8px; }
.payables-ageing-chart-series { margin-top: 14px; }
.payables-ageing-chart-series-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; margin-bottom: 4px; }
.payables-ageing-chart-series-head h3 { margin: 0; color: var(--text); font-size: 12px; }
.payables-ageing-chart-series-head p { margin: 0; font-size: 12px; line-height: 1.45; }
.payables-ageing-chart-series .report-chart-bars { margin-top: 6px; }
.report-frame .payables-ageing-chart-series .report-chart-bar:disabled { cursor: not-allowed; opacity: .65; }
.report-frame-headline { flex-wrap: wrap; align-items: flex-start; }
@media (max-width: 680px) {
  .payables-ageing-intro p:not(.eyebrow) { font-size: 12px; }
  .payables-ageing-section-heading { align-items: flex-start; }
  .payables-ageing-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; }
  .payables-ageing-table { min-width: 900px; font-size: 12px; }
  .payables-ageing-table th, .payables-ageing-table td { padding: 7px; }
}
@media (max-width: 1100px) { .payables-ageing-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; } }
.report-frame .report-frame-chart-pair > * { min-width: 0; }
.report-frame .report-chart-bars { min-width: 0; }
.report-frame .report-chart-bar { min-width: 0; }
@media (max-width: 520px) {
  .report-frame .report-chart-bar { grid-template-columns: minmax(0, 1fr) minmax(36px, .7fr) minmax(0, auto); }
  .report-frame .report-chart-bar b { overflow-wrap: anywhere; }
}
.report-frame .report-number { position: relative; }
`;