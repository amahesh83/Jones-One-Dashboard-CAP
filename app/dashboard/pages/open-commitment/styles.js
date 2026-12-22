export default `
.report-frame-headline { flex-wrap: wrap; align-items: flex-start; }
.open-commitment-chart { min-width: 0; margin: 10px 0 14px; padding: 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-soft); color: var(--text); }
.open-commitment-chart-title { margin: 0 0 6px; color: var(--text); font-family: inherit; font-size: 14px; letter-spacing: normal; }
.open-commitment-chart-note { margin: 5px 0 8px; color: var(--text-muted-strong); font-size: 11px; line-height: 1.5; }
.open-commitment-chart-legend { margin: 0 0 10px; }
.open-commitment-chart-legend div:nth-child(1) .dot { background: var(--accent); }
.open-commitment-chart-legend div:nth-child(2) .dot { background: var(--amber); }
.open-commitment-chart-series-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr)); gap: 9px; margin-top: 9px; }
.open-commitment-chart-series { min-width: 0; margin: 0; padding: 9px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); }
.open-commitment-chart-series figcaption { margin-bottom: 7px; color: var(--text); font-size: 12px; font-weight: 700; }
.open-commitment-chart-series ul { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.open-commitment-chart-row { display: grid; grid-template-columns: 64px minmax(0, 1fr); gap: 5px 8px; align-items: center; color: var(--text); font-size: 11px; }
.open-commitment-chart-category { font-weight: 650; }
.open-commitment-chart-amount { grid-column: 1 / -1; min-width: 0; text-align: left; font-variant-numeric: tabular-nums; white-space: normal; overflow-wrap: anywhere; }
.open-commitment-chart-bar-button { display: block; width: 100%; min-width: 0; padding: 0; border: 0; background: none; font: inherit; color: inherit; cursor: pointer; }
.open-commitment-chart-bar-button:hover { text-decoration: underline; }
.open-commitment-chart-track { display: block; height: 9px; overflow: hidden; border-radius: 5px; background: var(--line); }
.open-commitment-chart-bar { display: block; height: 100%; border-radius: 4px; background: var(--accent); }
.open-commitment-chart-bar.negative { background: var(--amber); }
.open-commitment-slice-note { margin: 0; color: var(--text-muted-strong); font-size: 10px; line-height: 1.5; }
/* The shared rows component's fieldset legend uses --sub, which is below AA
   for small text; keep the legend readable with the page's muted token. */
.report-rows .report-rows-filters fieldset legend { color: var(--text-muted-strong); }
@media (max-width: 680px) {
  .open-commitment-chart-row { grid-template-columns: 64px minmax(0, 1fr); gap: 5px 8px; }
  .open-commitment-chart-amount { grid-column: 1 / -1; text-align: left; }
}

/* ReportNumber visually-hidden text is positioned; keep it clipped by the scroll wrapper. */
.open-commitment-page .report-rows-table-wrap, .open-commitment-page .people-table-wrap, .open-commitment-page .po-overview-table-wrap { position: relative; }
.open-commitment-page { min-width: 0; max-width: 100%; }
`;
