export default `
.fiscal-trend { min-width: 0; }
.fiscal-trend-version { flex: 0 0 auto; justify-self: start; padding: 6px 9px; border: 1px solid var(--line); border-radius: 999px; color: var(--text-muted-strong); font-size: 10px; font-weight: 700; }
.fiscal-trend-note, .fiscal-trend-row-note, .fiscal-trend-scope, .fiscal-trend-status, .fiscal-trend-export-note { margin: 0; color: var(--text-muted-strong); font-size: 11px; line-height: 1.65; }
.fiscal-trend-note { padding: 11px 13px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-soft); }
.fiscal-trend-scope { display: grid; gap: 4px; padding: 10px 12px; }
.fiscal-trend-scope p { margin: 0; }
.fiscal-trend-scope strong { color: var(--text-muted-strong); }
.fiscal-trend-filters { display: flex; flex-wrap: wrap; align-items: end; gap: 10px; }
.fiscal-trend-filters label { display: grid; gap: 5px; color: var(--text-muted-strong); font-size: 10px; font-weight: 700; }
.fiscal-trend-filters input, .fiscal-trend-filters select { min-height: 36px; min-width: 130px; padding: 0 9px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); font-size: 11px; }
.fiscal-trend-filters .button { min-height: 36px; }
.fiscal-trend-error { margin: 0; color: var(--error-text); font-size: 11px; line-height: 1.6; }
.fiscal-trend-error button { margin-left: 6px; border: 0; background: transparent; color: var(--accent-strong); cursor: pointer; font-weight: 700; text-decoration: underline; }
.fiscal-trend-row-note { margin-top: 2px; }
.fiscal-trend-series-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 400px), 1fr)); gap: 11px; }
.fiscal-trend-series { min-width: 0; padding: 14px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); }
.fiscal-trend-series h3 { margin: 0 0 12px; font-size: 12px; }
.fiscal-trend-bars { display: grid; gap: 9px; }
.fiscal-trend-bar-row { display: grid; grid-template-columns: 74px minmax(70px, 1fr) minmax(100px, auto); align-items: center; gap: 9px; min-height: 23px; font-size: 10px; }
.fiscal-trend-bar-row > span:first-child { color: var(--text-muted-strong); font-variant-numeric: tabular-nums; }
.fiscal-trend-track { position: relative; display: block; height: 13px; overflow: hidden; border-radius: 999px; background: color-mix(in srgb, var(--line) 72%, transparent); }
.fiscal-trend-track::after { position: absolute; top: 0; bottom: 0; left: 50%; width: 1px; background: var(--text-muted-strong); content: ''; opacity: .7; }
.fiscal-trend-fill { position: absolute; top: 2px; left: 50%; height: 9px; border-radius: 0 999px 999px 0; background: var(--accent); }
.fiscal-trend-fill.negative { right: 50%; left: auto; border-radius: 999px 0 0 999px; background: var(--amber); }
.fiscal-trend-amount { overflow-wrap: anywhere; color: var(--text); font-variant-numeric: tabular-nums; text-align: right; }
.fiscal-trend-gap-label { grid-column: 2 / -1; color: var(--text-muted-strong); font-size: 9px; font-style: italic; }
.fiscal-trend-table-wrap { max-width: 100%; min-width: 0; overflow-x: visible; overflow-y: visible; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); }
.fiscal-trend-table { width: 100%; border-collapse: collapse; white-space: nowrap; font-size: 10px; }
.fiscal-trend-table caption { padding: 10px; color: var(--text-muted-strong); text-align: left; white-space: normal; }
.fiscal-trend-table th, .fiscal-trend-table td { padding: 9px 10px; border-top: 1px solid var(--line); text-align: left; }
.fiscal-trend-table thead th { color: var(--text-muted-strong); font-size: 9px; font-weight: 700; }
.fiscal-trend-table tbody th { font-weight: 600; }
.fiscal-trend-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.fiscal-trend-more { justify-self: start; }
@media (max-width: 560px) {
  .fiscal-trend-filters { align-items: stretch; }
  .fiscal-trend-filters label, .fiscal-trend-filters input, .fiscal-trend-filters select, .fiscal-trend-filters .button { width: 100%; }
  .fiscal-trend-series { padding: 11px; }
  .fiscal-trend-bar-row { grid-template-columns: 66px minmax(42px, 1fr); gap: 6px; }
  .fiscal-trend-amount { grid-column: 2; text-align: left; }
  .fiscal-trend-gap-label { grid-column: 2; }
}
@media (max-width: 680px) {
  .fiscal-trend-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; }
}
@media (max-width: 1100px) { .fiscal-trend-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; } }
`;
