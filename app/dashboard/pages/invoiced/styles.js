export default `
.invoiced-applied-scope { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 22px; margin: 0 0 14px; padding: 11px 14px; }
.invoiced-applied-scope p { margin: 0; color: var(--text); font-size: 12px; line-height: 1.5; }
.invoiced-applied-scope strong { font-weight: 700; }
.invoiced-applied-scope .invoiced-scope-basis { color: var(--text-muted-strong); }
@media (max-width: 520px) { .invoiced-applied-scope { align-items: flex-start; flex-direction: column; gap: 4px; padding: 10px 12px; } }
.report-frame-headline { flex-wrap: wrap; align-items: flex-start; }
.invoiced-headline-note { font-size: 11px; color: var(--muted); max-width: 220px; }
.invoiced-headline-figure.active { outline: 2px solid var(--accent); outline-offset: 4px; border-radius: 4px; }
.invoiced-chart-legend { margin: 0 0 10px; }
.invoiced-chart-legend div:nth-child(1) .dot { background: var(--accent); }
.invoiced-chart-legend div:nth-child(2) .dot { background: var(--teal); }
.invoiced-chart-legend div:nth-child(3) .dot { background: var(--amber); }
button.invoiced-bar { background: none; border: 0; padding: 0; width: 100%; font: inherit; color: inherit; text-align: left; }
button.invoiced-bar:hover { text-decoration: underline; }
.invoiced-rows-table tbody tr { cursor: pointer; }
.invoiced-rows-foot, .invoiced-slice-note, .invoiced-exports-note, .invoiced-drawer-note { color: var(--text-muted-strong); font-size: 10px; line-height: 1.5; }
.invoiced-slice-note { margin: 0; }
.invoiced-month-chip { display: inline-flex; align-items: center; gap: 8px; }
.invoiced-month-chip button { color: var(--accent2); }
`;
