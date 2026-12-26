export default `
.fiscal-trend { min-width: 0; }
.fiscal-trend-version { flex: 0 0 auto; justify-self: start; padding: 6px 9px; border: 1px solid var(--line); border-radius: 999px; color: var(--text-muted-strong); font-size: 12px; font-weight: 700; }
.fiscal-trend-note, .fiscal-trend-row-note, .fiscal-trend-scope, .fiscal-trend-status, .fiscal-trend-export-note { margin: 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.65; }
.fiscal-trend-note { padding: 11px 13px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-soft); }
.fiscal-trend-scope { display: grid; gap: 4px; padding: 10px 12px; }
.fiscal-trend-scope p { margin: 0; }
.fiscal-trend-scope strong { color: var(--text-muted-strong); }
.fiscal-trend-filters { display: flex; flex-wrap: wrap; align-items: end; gap: 10px; }
.fiscal-trend-filters label { display: grid; gap: 5px; color: var(--text-muted-strong); font-size: 12px; font-weight: 700; }
.fiscal-trend-filters input, .fiscal-trend-filters select { min-height: 36px; min-width: 130px; padding: 0 9px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); font-size: 12px; }
.fiscal-trend-filters .button { min-height: 36px; }
.fiscal-trend-error { margin: 0; color: var(--error-text); font-size: 12px; line-height: 1.6; }
.fiscal-trend-error button { margin-left: 6px; border: 0; background: transparent; color: var(--accent-strong); cursor: pointer; font-weight: 700; text-decoration: underline; }
.fiscal-trend-row-note { margin-top: 2px; }
.fiscal-trend-chart { min-width: 0; }
.fiscal-trend-series-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr)); gap: 11px; }
.fiscal-trend-series { min-width: 0; padding: 14px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); }
.fiscal-trend-series h3 { margin: 0 0 12px; font-size: 12px; overflow-wrap: anywhere; }
.fiscal-trend-period-block { min-width: 0; }
.fiscal-trend-block-label { margin: 10px 0 6px; color: var(--text-muted-strong); font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; }
.fiscal-trend-columns { display: flex; align-items: stretch; gap: 8px; min-width: 0; overflow-x: auto; contain: paint; position: relative; padding: 4px 2px 8px; border-bottom: 1px solid var(--line); }
.fiscal-trend-column { display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 5px; flex: 1 0 38px; min-width: 38px; min-height: 132px; padding: 4px 2px; border-radius: 6px; color: var(--text-muted-strong); font-size: 12px; }
.fiscal-trend-column-plot { display: flex; align-items: flex-end; justify-content: center; width: 100%; height: 92px; border-bottom: 1px solid var(--line); }
.fiscal-trend-column-fill { display: block; width: 70%; max-width: 26px; min-height: 0; border-radius: 4px 4px 0 0; background: var(--accent); }
.fiscal-trend-column-fill.negative { background: var(--amber); }
.fiscal-trend-column-period { font-variant-numeric: tabular-nums; white-space: nowrap; }
.fiscal-trend-column-value { max-width: 78px; color: var(--text-muted-strong); font-size: 12px; line-height: 1.2; text-align: center; overflow-wrap: anywhere; }
.fiscal-trend-variant { margin: 2px 0 8px; color: var(--text-muted-strong); font-size: 12px; line-height: 1.4; }
.fiscal-trend-gap { background: repeating-linear-gradient(135deg, transparent 0 5px, color-mix(in srgb, var(--line) 55%, transparent) 5px 7px); }
.fiscal-trend-gap-mark { color: var(--text-muted-strong); font-size: 12px; font-style: italic; }
.fiscal-trend-gap-label { color: var(--text-muted-strong); font-size: 12px; font-style: italic; line-height: 1.25; text-align: center; overflow-wrap: anywhere; }
.fiscal-trend-empty { margin: 4px 0 8px; font-size: 12px; }
.fiscal-trend-group-note { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.5; }
.fiscal-trend-figure { min-width: 0; }
.fiscal-trend-figure .eyebrow { margin: 0 0 8px; }
.fiscal-trend-figure-big { margin: 0 0 6px; color: var(--text); font-size: clamp(1.7rem, 3vw, 2.35rem); font-weight: 700; letter-spacing: -.035em; line-height: 1.15; font-variant-numeric: tabular-nums; }
.fiscal-trend-figure p { margin-bottom: 6px; font-size: 12px; line-height: 1.5; }
.fiscal-trend .report-rows-table-wrap { max-width: 100%; min-width: 0; overflow-x: auto; contain: paint; position: relative; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); }
.fiscal-trend-table { width: 100%; border-collapse: collapse; white-space: nowrap; font-size: 12px; }
.fiscal-trend-table caption { padding: 10px; color: var(--text-muted-strong); text-align: left; white-space: normal; }
.fiscal-trend-table th, .fiscal-trend-table td { padding: 9px 10px; border-top: 1px solid var(--line); text-align: left; }
.fiscal-trend-table thead th { color: var(--text-muted-strong); font-size: 12px; font-weight: 700; }
.fiscal-trend-table tbody th { font-weight: 600; }
.fiscal-trend-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
@media (max-width: 560px) {
  .fiscal-trend-filters { align-items: stretch; }
  .fiscal-trend-filters label, .fiscal-trend-filters input, .fiscal-trend-filters select, .fiscal-trend-filters .button { width: 100%; }
  .fiscal-trend-series { padding: 11px; }
}
.eur-panel { min-width: 0; margin-bottom: 12px; padding: 16px; }
.eur-panel h2 { margin: 0 0 8px; }
`;
