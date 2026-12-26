export default `
.commitment-ageing { min-width: 0; }
.commitment-ageing-figure .commitment-ageing-eur-value { font-size: 26px; font-weight: 700; line-height: 1.15; }
.commitment-ageing-eur-value .eur-amount > span:first-child { font-size: 26px; }
.commitment-ageing-eur-value .eur-detail { font-weight: 400; }
.commitment-ageing-intro { max-width: 960px; margin: 0 0 20px; }
.commitment-ageing-intro .eyebrow { margin: 0 0 6px; color: var(--text-muted-strong); }
.commitment-ageing-intro p:not(.eyebrow) { margin: 7px 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.6; }
.commitment-ageing-intro .commitment-ageing-synthetic { color: var(--status-text); font-weight: 700; }
.commitment-ageing-intro strong { color: var(--text); }
.commitment-ageing-version { margin: 0 0 14px; color: var(--text-muted-strong); font-size: 12px; }
.commitment-ageing-section { margin: 20px 0 26px; }
.commitment-ageing-section-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 9px; }
.commitment-ageing-section-heading h2 { margin: 0; color: var(--text); font-size: 15px; }
.commitment-ageing-table-hint { margin: 0 0 7px; color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.commitment-ageing-table-wrap { max-width: 100%; min-width: 0; overflow-x: visible; }
.commitment-ageing-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.commitment-ageing-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 12px; }
.commitment-ageing-table th, .commitment-ageing-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; white-space: nowrap; }
.commitment-ageing-table thead th { color: var(--text-muted-strong); font-size: 12px; font-weight: 700; }
.commitment-ageing-table tbody th { font-weight: 600; }
.commitment-ageing-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.commitment-ageing-status, .commitment-ageing-error { color: var(--text-muted-strong); font-size: 12px; line-height: 1.55; }
.commitment-ageing-error { color: var(--error-text); }
.commitment-ageing-exports { display: flex; flex-wrap: wrap; gap: 18px; margin: 16px 0; }
.commitment-ageing-exports [role="group"] { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.commitment-ageing-exports [role="group"] > span { margin-right: 2px; color: var(--text-muted-strong); font-size: 12px; font-weight: 600; }
.commitment-ageing-exports button, .commitment-ageing-error button, .commitment-ageing-more { min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 12px; font-weight: 600; }
.commitment-ageing-exports button:hover, .commitment-ageing-error button:hover, .commitment-ageing-more:hover:not(:disabled) { border-color: var(--accent); }
.commitment-ageing-more:disabled { cursor: not-allowed; opacity: 0.7; }
.commitment-ageing-chart { min-width: 0; margin: 10px 0 14px; padding: 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-soft); color: var(--text); }
.commitment-ageing-chart h3 { margin: 0 0 6px; color: var(--text); font-size: 14px; }
.commitment-ageing-chart-note { margin: 5px 0 8px; color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.commitment-ageing-chart-series-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr)); gap: 9px; margin-top: 9px; }
.commitment-ageing-chart-series { min-width: 0; margin: 0; padding: 9px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); }
.commitment-ageing-chart-series figcaption { margin-bottom: 7px; color: var(--text); font-size: 12px; font-weight: 700; }
.commitment-ageing-chart-series ul { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.commitment-ageing-chart-row { display: grid; grid-template-columns: 46px minmax(0, 1fr); gap: 5px 8px; align-items: center; color: var(--text); font-size: 12px; }
.commitment-ageing-chart-bucket { font-weight: 650; }
.commitment-ageing-chart-amount { grid-column: 1 / -1; min-width: 0; text-align: left; font-variant-numeric: tabular-nums; white-space: normal; overflow-wrap: anywhere; }
.commitment-ageing-chart-track { display: grid; grid-template-columns: minmax(0, 1fr) 2px minmax(0, 1fr); height: 9px; overflow: hidden; border-radius: 5px; background: var(--line); }
.commitment-ageing-chart-slot { display: flex; min-width: 0; }
.commitment-ageing-chart-negative { justify-content: flex-end; }
.commitment-ageing-chart-positive { justify-content: flex-start; }
.commitment-ageing-chart-axis { z-index: 1; background: var(--text-muted-strong); }
.commitment-ageing-chart-bar { display: block; height: 100%; border-radius: 4px; background: var(--accent); }
.commitment-ageing-chart-negative .commitment-ageing-chart-bar { background: var(--amber); }
.commitment-ageing-chart:focus-within { outline: 2px solid color-mix(in srgb, var(--accent) 55%, transparent); outline-offset: 2px; }
.report-frame-headline { flex-wrap: wrap; align-items: flex-start; }
.commitment-ageing-chart-bar-button { display: block; width: 100%; min-width: 0; padding: 0; border: 0; background: none; font: inherit; color: inherit; cursor: pointer; text-align: left; }
.commitment-ageing-chart-bar-button:hover { text-decoration: underline; }
.commitment-ageing-slice-note { margin: 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
@media (max-width: 680px) {
  .commitment-ageing-intro p:not(.eyebrow) { font-size: 12px; }
  .commitment-ageing-chart-row { grid-template-columns: 46px minmax(0, 1fr); gap: 5px 8px; }
  .commitment-ageing-chart-amount { grid-column: 1 / -1; text-align: left; }
  .commitment-ageing-section-heading { align-items: flex-start; }
  .commitment-ageing-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; }
  .commitment-ageing-table { min-width: 900px; font-size: 12px; }
  .commitment-ageing-table th, .commitment-ageing-table td { padding: 7px; }
  .commitment-ageing-exports { gap: 12px; }
}
@media (max-width: 1100px) { .commitment-ageing-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; } }
/* Jones One report target additions */
.commitment-ageing-intro { display: grid; gap: 4px; max-width: none; margin: 0 0 14px; padding: 11px 14px; border: 1px solid color-mix(in srgb, var(--accent) 20%, var(--line)); border-radius: 14px; background: var(--surface-tint); }
.commitment-ageing-intro p:not(.eyebrow) { margin: 0; }
.commitment-ageing-intro .commitment-ageing-version { margin: 0; }
.report-frame-chart-pair > .commitment-ageing-chart { margin: 0; border-radius: 17px; background: var(--panel-solid); }
.commitment-ageing-header-basis { display: inline-flex; align-items: center; min-width: 0; }
.commitment-ageing-basis-segmented { flex-wrap: wrap; }
.commitment-ageing-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; min-width: 0; }
.commitment-ageing-filter { display: inline-flex; align-items: center; gap: 6px; color: var(--text-muted-strong); font-size: 12px; font-weight: 600; }
.commitment-ageing-filter select { min-height: 34px; max-width: 100%; padding: 0 8px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); font: inherit; }
.commitment-ageing-filter select:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.commitment-ageing-filter select:disabled { opacity: .6; cursor: not-allowed; }
.commitment-ageing-figure { display: grid; gap: 8px; margin: 0; min-width: 0; color: var(--text); font-size: 12px; line-height: 1.5; }
.commitment-ageing-figure > p { margin: 0; color: var(--text-muted-strong); }
.commitment-ageing-figure .commitment-ageing-figure-value { color: var(--text); font-size: 28px; font-weight: 700; line-height: 1.1; letter-spacing: -.03em; font-variant-numeric: tabular-nums; }
.commitment-ageing-figure-facts { display: grid; gap: 6px; margin: 4px 0 0; }
.commitment-ageing-figure-facts > div { display: flex; justify-content: space-between; gap: 10px; padding-top: 6px; border-top: 1px solid var(--line); }
.commitment-ageing-figure-facts dt { color: var(--text-muted-strong); }
.commitment-ageing-figure-facts dd { margin: 0; font-weight: 650; text-align: right; overflow-wrap: anywhere; }
.commitment-ageing-export-menu { position: relative; }
.commitment-ageing-export-menu > summary { list-style: none; cursor: pointer; }
.commitment-ageing-export-menu > summary::-webkit-details-marker { display: none; }
.commitment-ageing-export-menu > summary::after { content: ' ▾'; font-size: 12px; }
.commitment-ageing-export-menu[open] > summary::after { content: ' ▴'; }
.commitment-ageing-export-menu-body { position: absolute; right: 0; z-index: 6; display: grid; gap: 8px; width: min(420px, 86vw); max-height: min(420px, 70vh); overflow: auto; margin-top: 6px; padding: 12px; text-align: left; }
.report-frame-results-head .report-frame-result-count { min-width: 0; overflow-wrap: anywhere; font-size: 12px; line-height: 1.5; }
.report-frame-controls .report-frame-period { min-width: 0; white-space: normal; overflow-wrap: anywhere; }

/* ReportNumber visually-hidden text is positioned; keep it clipped by the scroll wrapper. */
.commitment-ageing .report-rows-table-wrap, .commitment-ageing .people-table-wrap, .commitment-ageing .po-overview-table-wrap { position: relative; }
.commitment-ageing { min-width: 0; max-width: 100%; }
`;
