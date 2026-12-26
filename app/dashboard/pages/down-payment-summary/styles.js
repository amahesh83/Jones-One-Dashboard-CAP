export default `
.dpc-intro { max-width: 960px; margin: 0 0 20px; padding: 12px 18px; }
.dpc-intro p { margin: 7px 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.6; }
.dpc-intro .dpc-synthetic { color: var(--status-text); font-weight: 700; }
.dpc-intro strong { color: var(--text); }
.dpc-group-note { color: var(--muted); font-size: 12px; }
.dpc-figure { min-width: 0; }
.dpc-figure .eyebrow { margin: 0 0 8px; }
.dpc-figure-big { margin: 0 0 8px; color: var(--text); font-size: clamp(1.7rem, 3vw, 2.35rem); font-weight: 700; letter-spacing: -.035em; line-height: 1.15; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.dpc-figure p { margin-bottom: 6px; font-size: 12px; line-height: 1.5; }
.dpc-chart-bars { display: grid; gap: 2px; }
.dpc-version { margin: 0 0 14px; color: var(--text-muted-strong); font-size: 12px; }
.dpc-table-hint { margin: 0 0 8px; color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.dpc-section { margin: 20px 0 26px; }
.dpc-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 9px; }
.dpc-heading h2 { margin: 0; color: var(--text); font-size: 15px; }
.dpc-subheading { margin: 14px 0 8px; color: var(--text); font-size: 12px; }
.dpc-hint { margin: 0 0 8px; color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.dpc-table-wrap { max-width: 100%; min-width: 0; overflow-x: visible; contain: paint; position: relative; }
.dpc-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.dpc-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 12px; }
.dpc-table th, .dpc-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; white-space: nowrap; }
.dpc-table thead th { color: var(--text-muted-strong); font-size: 12px; font-weight: 700; }
.dpc-table tbody th { font-weight: 600; }
.dpc-table .dpc-number { text-align: right; font-variant-numeric: tabular-nums; }
.dpc-table .dpc-running-head, .dpc-table .dpc-running-cell { border-left: 2px solid var(--line-strong, var(--line)); }
.dpc-missing { color: var(--text-muted-strong, var(--muted)); font-weight: 500; }
.dpc-table thead th:first-child { position: sticky; left: 0; z-index: 3; background: var(--panel-solid, var(--panel)); }
.dpc-table tbody th:first-child { position: sticky; left: 0; z-index: 1; background: var(--panel-solid, var(--panel)); }
.dpc-table details summary { color: var(--accent); cursor: pointer; }
.dpc-table details code { display: block; max-width: 360px; white-space: normal; overflow-wrap: anywhere; }
.dpc-status, .dpc-error { color: var(--text-muted-strong); font-size: 12px; line-height: 1.55; }
.dpc-error { color: var(--error-text); }
.dpc-exports { display: flex; flex-wrap: wrap; gap: 18px; margin: 16px 0; }
.dpc-exports [role="group"] { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.dpc-exports [role="group"] > span { margin-right: 2px; color: var(--text-muted-strong); font-size: 12px; font-weight: 600; }
.dpc-exports button, .dpc-error button, .dpc-more { min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 12px; font-weight: 600; }
.dpc-exports button:hover, .dpc-error button:hover, .dpc-more:hover:not(:disabled) { border-color: var(--accent); }
.dpc-more:disabled { cursor: not-allowed; opacity: 0.7; }
.report-frame-headline { flex-wrap: wrap; align-items: flex-start; overflow-wrap: anywhere; }
.report-frame-headline .txt { min-width: 0; overflow-wrap: anywhere; }
.dpc-headline-note { font-size: 12px; color: var(--muted); line-height: 1.5; max-width: 220px; overflow-wrap: anywhere; }
.dpc-headline-active .big { color: var(--accent2); }
.dpc-chart { margin: 0 0 20px; min-width: 0; }
.dpc-chart h2 { margin: 0 0 6px; color: var(--text); font-size: 15px; }
.dpc-chart-bar { display: flex; align-items: center; gap: 10px; width: 100%; max-width: 100%; min-width: 0; min-height: 34px; padding: 4px 0; border: 0; background: none; color: var(--text); cursor: pointer; font: inherit; font-size: 12px; text-align: left; }
.dpc-chart-bar > span:first-child { white-space: nowrap; }
.dpc-chart-bar:hover > span:first-child, .dpc-chart-bar[aria-pressed="true"] > span:first-child { color: var(--accent2); font-weight: 700; }
.dpc-chart-track { flex: 1 1 auto; min-width: 24px; height: 10px; border-radius: 5px; background: var(--line); overflow: hidden; }
.dpc-chart-fill { display: block; height: 100%; background: var(--accent); }
.dpc-chart-fill.negative { background: var(--error-text); }
.dpc-chart-value { font-variant-numeric: tabular-nums; white-space: nowrap; }
@media (max-width: 680px) {
  .dpc-intro p { font-size: 12px; }
  .dpc-heading { align-items: flex-start; }
  .dpc-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; }
  .dpc-table { min-width: 1100px; font-size: 12px; }
  .dpc-table th, .dpc-table td { padding: 7px; }
  .dpc-exports { gap: 12px; }
}
@media (max-width: 1100px) { .dpc-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; } }
.dpc-table-wrap.report-frame-table-scroll-x { contain: paint; position: relative; overflow-x: auto; overscroll-behavior-inline: contain; }
.eur-panel { min-width: 0; margin-bottom: 12px; padding: 16px; }
.eur-panel h2 { margin: 0 0 8px; }
`;
