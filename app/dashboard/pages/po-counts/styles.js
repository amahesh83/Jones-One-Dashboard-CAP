export default `
.po-counts-applied-scope { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 22px; margin: 0 0 14px; padding: 11px 14px; }
.po-counts-applied-scope p { margin: 0; color: var(--text); font-size: 12px; line-height: 1.5; }
.po-counts-applied-scope strong { font-weight: 700; }
.po-counts-applied-scope .po-counts-synthetic { color: var(--status-text); font-weight: 700; }
@media (max-width: 520px) { .po-counts-applied-scope { align-items: flex-start; flex-direction: column; gap: 4px; padding: 10px 12px; } }
.report-frame-headline { flex-wrap: wrap; align-items: flex-start; }
.po-counts-headline-note { font-size: 11px; color: var(--muted); max-width: 220px; }
.po-counts-headline-figure.active { outline: 2px solid var(--accent); outline-offset: 4px; border-radius: 4px; }
.po-counts-slice-note, .po-counts-exports-note { color: var(--text-muted-strong); font-size: 10px; line-height: 1.5; }
.po-counts-slice-note { margin: 0; }
.po-counts-overview-actions { margin-top: 10px; }
.po-counts-overview-actions button { min-height: 32px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 10px; font-weight: 600; }
.po-counts-overview-actions button:hover { border-color: var(--accent); }
.po-counts-chart { margin: 12px 0 16px; padding: 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-soft); color: var(--text); }
.po-counts-chart figcaption { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: baseline; font-size: 13px; }
.po-counts-chart figcaption span, .po-counts-chart-hint { color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.po-counts-chart-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.po-counts-chart-measure { min-width: 0; }
.po-counts-chart-measure-title { margin: 8px 0; color: var(--text); font-family: inherit; font-size: 13px; letter-spacing: normal; }
.po-counts-chart-measure ol { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.po-counts-chart-measure li { display: grid; grid-template-columns: minmax(48px, auto) auto; gap: 3px 8px; align-items: center; font-size: 12px; }
.po-counts-chart-company { font-weight: 650; }
.po-counts-chart-value { color: var(--text-muted-strong); text-align: right; font-variant-numeric: tabular-nums; }
.po-counts-chart-track { grid-column: 1 / -1; display: block; height: 8px; overflow: hidden; border-radius: 5px; background: var(--line); }
.po-counts-chart-track span { display: block; height: 100%; border-radius: inherit; background: var(--accent); }
button.po-counts-chart-slice { display: grid; grid-template-columns: minmax(48px, auto) auto; gap: 3px 8px; align-items: center; grid-column: 1 / -1; background: none; border: 0; padding: 0; width: 100%; font: inherit; color: inherit; text-align: left; cursor: pointer; }
button.po-counts-chart-slice:hover { text-decoration: underline; }
button.po-counts-chart-slice:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 3px; border-radius: 4px; }
.po-counts-chart-status { color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
@media (max-width: 480px) { .po-counts-chart-grid { grid-template-columns: 1fr; } }

/* ReportNumber visually-hidden text is positioned; keep it clipped by the scroll wrapper. */
.po-counts-page .report-rows-table-wrap, .po-counts-page .people-table-wrap, .po-counts-page .po-overview-table-wrap { position: relative; }
.po-counts-page { min-width: 0; max-width: 100%; }
`;
