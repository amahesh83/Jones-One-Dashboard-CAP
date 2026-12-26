export default `
.report-frame-headline { flex-wrap: wrap; align-items: flex-start; overflow-wrap: anywhere; }
.report-frame-headline .txt { min-width: 0; overflow-wrap: anywhere; }
.dpcl-intro { max-width: 960px; margin: 0 0 20px; padding: 12px 18px; }
.dpcl-intro p { margin: 7px 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.6; }
.dpcl-intro .dpcl-synthetic { color: var(--status-text); font-weight: 700; }
.dpcl-intro strong { color: var(--text); }
.dpcl-group-note { color: var(--muted); font-size: 12px; }
.dpcl-figure { min-width: 0; }
.dpcl-figure .eyebrow { margin: 0 0 8px; }
.dpcl-figure-big { margin: 0 0 8px; color: var(--text); font-size: clamp(1.7rem, 3vw, 2.35rem); font-weight: 700; letter-spacing: -.035em; line-height: 1.15; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.dpcl-figure p { margin-bottom: 6px; font-size: 12px; line-height: 1.5; }
.dpcl-chart-bars { display: grid; gap: 2px; }
.dpcl-chart-group { display: grid; gap: 2px; }
.dpcl-chart-group h3 { margin: 8px 0 2px; color: var(--text); font-size: 13px; }
.dpcl-version { margin: 0 0 6px; color: var(--text-muted-strong); font-size: 12px; }
.dpcl-count { margin: 0 0 14px; color: var(--text-muted-strong); font-size: 12px; }
.dpcl-table-hint { margin: 0 0 8px; color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.dpcl-warning { max-width: 960px; margin: 0 0 12px; color: var(--status-text); font-size: 12px; line-height: 1.55; }
.dpcl-table-wrap { max-width: 100%; min-width: 0; overflow-x: visible; contain: paint; position: relative; }
.dpcl-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.dpcl-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 12px; }
.dpcl-table th, .dpcl-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; white-space: nowrap; }
.dpcl-table thead th { color: var(--text-muted-strong); font-size: 12px; font-weight: 700; }
.dpcl-table tbody th { font-weight: 600; }
.dpcl-table .dpcl-number { text-align: right; font-variant-numeric: tabular-nums; }
.dpcl-table .dpcl-running-head, .dpcl-table .dpcl-running-cell { border-left: 2px solid var(--line-strong, var(--line)); }
.dpcl-missing { color: var(--text-muted-strong, var(--muted)); font-weight: 500; }
.dpcl-table thead th:first-child { position: sticky; left: 0; z-index: 3; background: var(--panel-solid, var(--panel)); }
.dpcl-table tbody th:first-child { position: sticky; left: 0; z-index: 1; background: var(--panel-solid, var(--panel)); }
.dpcl-table details summary { color: var(--accent); cursor: pointer; }
.dpcl-table details code { display: block; max-width: 360px; white-space: normal; overflow-wrap: anywhere; }
.dpcl-status, .dpcl-error { color: var(--text-muted-strong); font-size: 12px; line-height: 1.55; }
.dpcl-error { color: var(--error-text); }
.dpcl-unpublished { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.dpcl-unpublished button { min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 12px; font-weight: 600; }
.dpcl-unpublished button:hover { border-color: var(--accent); }
.dpcl-more, .dpcl-error button { min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 12px; font-weight: 600; }
.dpcl-more { margin: 14px 0; }
.dpcl-more:hover:not(:disabled), .dpcl-error button:hover { border-color: var(--accent); }
.dpcl-more:disabled { cursor: not-allowed; opacity: 0.7; }
.dpcl-exports { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 16px 0; }
.dpcl-exports > span { margin-right: 2px; color: var(--text-muted-strong); font-size: 12px; font-weight: 600; }
.dpcl-exports button { min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 12px; font-weight: 600; }
.dpcl-exports button:hover { border-color: var(--accent); }
.dpcl-hint { margin: 0 0 8px; color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.dpcl-chart { margin: 0 0 20px; min-width: 0; }
.dpcl-chart h2 { margin: 0 0 6px; color: var(--text); font-size: 15px; }
.dpcl-chart-bar { display: flex; align-items: center; gap: 8px; width: 100%; max-width: 100%; min-width: 0; min-height: 34px; padding: 4px 0; border: 0; background: none; color: var(--text); cursor: pointer; font: inherit; font-size: 12px; text-align: left; }
.dpcl-chart-bar > span:first-child { min-width: 0; overflow-wrap: anywhere; }
.dpcl-chart-bar:hover > span:first-child, .dpcl-chart-bar[aria-pressed="true"] > span:first-child { color: var(--accent2); font-weight: 700; }
.dpcl-chart-track { flex: 1 1 auto; min-width: 24px; height: 10px; border-radius: 5px; background: var(--line); overflow: hidden; }
.dpcl-chart-fill { display: block; height: 100%; background: var(--accent); }
.dpcl-chart-fill.negative { background: var(--error-text); }
.dpcl-chart-value { font-variant-numeric: tabular-nums; white-space: nowrap; }
@media (max-width: 680px) {
  .dpcl-intro p { font-size: 12px; }
  .dpcl-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; }
  .dpcl-table { min-width: 1500px; font-size: 12px; }
  .dpcl-table th, .dpcl-table td { padding: 7px; }
  .dpcl-exports { gap: 12px; }
}
@media (max-width: 1100px) { .dpcl-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; } }
.dpcl-table-wrap.report-frame-table-scroll-x { contain: paint; position: relative; overflow-x: auto; overscroll-behavior-inline: contain; }
.eur-panel { min-width: 0; margin-bottom: 12px; padding: 16px; }
.eur-panel h2 { margin: 0 0 8px; }
`;
