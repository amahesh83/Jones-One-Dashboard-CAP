export default `
.invoiced-applied-scope { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 18px; margin: 0 0 14px; padding: 9px 13px; border: 1px solid color-mix(in srgb, var(--accent) 22%, var(--line)); border-radius: 10px; background: var(--accent-soft); }
.invoiced-applied-scope p { margin: 0; color: var(--text); font-size: 11px; line-height: 1.5; }
.invoiced-applied-scope strong { font-weight: 700; }
.invoiced-applied-scope .invoiced-scope-basis { color: var(--text-muted-strong); }
.invoiced-applied-scope .invoiced-scope-group { color: var(--text-muted-strong); }
@media (max-width: 520px) { .invoiced-applied-scope { align-items: flex-start; flex-direction: column; gap: 3px; padding: 9px 11px; } }
.report-frame-headline { flex-wrap: wrap; align-items: flex-start; }
.invoiced-figure { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.invoiced-figure .eyebrow { margin: 0; color: var(--muted); font-size: 10px; font-weight: 750; letter-spacing: .08em; text-transform: uppercase; }
.invoiced-figure .invoiced-figure-big { margin: 0; font-size: 26px; font-weight: 700; line-height: 1.15; letter-spacing: -.025em; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.invoiced-figure .invoiced-figure-big span { color: var(--muted); font-size: 12px; font-weight: 600; letter-spacing: 0; }
.invoiced-figure p { margin: 0; font-size: 11px; line-height: 1.5; }
.invoiced-headline-note { font-size: 11px; color: var(--muted); max-width: 220px; }
.invoiced-headline-figure.active { outline: 2px solid var(--accent); outline-offset: 4px; border-radius: 4px; }
.invoiced-chart-legend { margin: 0 0 10px; }
.invoiced-chart-legend div:nth-child(1) .dot { background: var(--accent); }
.invoiced-chart-legend div:nth-child(2) .dot { background: var(--teal); }
.invoiced-chart-legend div:nth-child(3) .dot { background: var(--amber); }
button.invoiced-bar { background: none; border: 0; padding: 0; width: 100%; font: inherit; color: inherit; text-align: left; }
button.invoiced-bar:hover { text-decoration: underline; }
.invoiced-rows-table tbody tr[data-drillable="true"] { cursor: pointer; }
.invoiced-rows-table tbody tr { cursor: pointer; }
.invoiced-rows-foot, .invoiced-slice-note, .invoiced-exports-note, .invoiced-drawer-note { color: var(--text-muted-strong); font-size: 10px; line-height: 1.5; }
.invoiced-slice-note { margin: 0; }
.invoiced-month-chip { display: inline-flex; align-items: center; gap: 8px; }
.invoiced-month-chip button { color: var(--accent2); }
.report-frame-period { white-space: normal; }
.report-frame .report-frame-chart-pair > * { min-width: 0; }
.report-frame .report-chart-bars { min-width: 0; }
.report-frame .report-chart-bar { min-width: 0; }
@media (max-width: 520px) {
  .report-frame .report-chart-bar { grid-template-columns: minmax(0, 1fr) minmax(36px, .7fr) minmax(0, auto); }
  .report-frame .report-chart-bar b { overflow-wrap: anywhere; }
`;