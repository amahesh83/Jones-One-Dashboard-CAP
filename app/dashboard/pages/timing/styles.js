export default `
.invoice-timing-intro { max-width: 960px; margin: 0 0 14px; }
.invoice-timing-intro p { margin: 5px 0; color: var(--text-muted-strong); font-size: 11px; line-height: 1.55; }
.invoice-timing-intro .invoice-timing-synthetic { color: var(--status-text); font-weight: 700; }
.invoice-timing-intro strong { color: var(--text); }
.invoice-timing-applied-scope { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 18px; max-width: 100%; min-width: 0; margin: 0 0 14px; padding: 9px 13px; border: 1px solid color-mix(in srgb, var(--accent) 22%, var(--line)); border-radius: 10px; background: var(--accent-soft); }
.invoice-timing-applied-scope p { margin: 0; max-width: 100%; overflow-wrap: anywhere; color: var(--text); font-size: 11px; line-height: 1.5; }
.invoice-timing-applied-scope strong { font-weight: 700; }
.invoice-timing-applied-scope .invoice-timing-scope-basis, .invoice-timing-applied-scope .invoice-timing-scope-group { color: var(--text-muted-strong); }
.invoice-timing-figure { display: flex; flex-direction: column; gap: 6px; min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
.invoice-timing-figure .eyebrow { margin: 0; color: var(--muted); font-size: 10px; font-weight: 750; letter-spacing: .08em; text-transform: uppercase; }
.invoice-timing-figure .invoice-timing-figure-big { margin: 0; font-size: 24px; font-weight: 700; line-height: 1.2; letter-spacing: -.025em; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.invoice-timing-figure .invoice-timing-figure-big span { color: var(--muted); font-size: 12px; font-weight: 600; letter-spacing: 0; }
.invoice-timing-figure p { margin: 0; font-size: 11px; line-height: 1.5; }
.report-frame-headline { flex-wrap: wrap; align-items: flex-start; }
.invoice-timing-headline-note { font-size: 11px; color: var(--muted); max-width: 220px; }
.invoice-timing-headline-figure.active { outline: 2px solid var(--accent); outline-offset: 4px; border-radius: 4px; }
.invoice-timing-section { margin: 20px 0 26px; }
.invoice-timing-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 9px; }
.invoice-timing-heading h2 { margin: 0; color: var(--text); font-size: 15px; }
.invoice-timing-hint { margin: 0 0 7px; color: var(--text-muted-strong); font-size: 10px; line-height: 1.5; }
.invoice-timing-table-wrap { max-width: 100%; min-width: 0; overflow-x: visible; }
.invoice-timing-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.invoice-timing-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 11px; }
.invoice-timing-table th, .invoice-timing-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; white-space: nowrap; }
.invoice-timing-table thead th { position: sticky; top: var(--topbar-height, 64px); z-index: 2; background: var(--panel-solid); color: var(--text-muted-strong); font-size: 10px; font-weight: 700; box-shadow: inset 0 -1px 0 var(--line); }
.invoice-timing-table tbody th { position: sticky; left: 0; z-index: 1; background: var(--panel-solid); font-weight: 600; }
.invoice-timing-table thead th:first-child { left: 0; z-index: 3; }
.invoice-timing-table .invoice-timing-number { text-align: right; font-variant-numeric: tabular-nums; }
.invoice-timing-table .invoice-timing-definition { max-width: 420px; white-space: normal; }
.invoice-timing-status, .invoice-timing-error { color: var(--text-muted-strong); font-size: 11px; line-height: 1.55; }
.invoice-timing-error { color: var(--error-text); }
.invoice-timing-slice-note, .invoice-timing-export-note, .invoice-timing-drawer-note { color: var(--text-muted-strong); font-size: 10px; line-height: 1.5; }
.invoice-timing-slice-note { margin: 0; }
.invoice-timing-slice-options { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0 18px; }
.invoice-timing-slice-button { min-height: 32px; padding: 0 12px; border: 1px solid var(--border2); border-radius: 99px; background: var(--panel); color: var(--muted); cursor: pointer; font-size: 11px; font-weight: 650; }
.invoice-timing-slice-button:hover { border-color: var(--accent); color: var(--text); }
.invoice-timing-slice-button.active { border-color: var(--accent); color: var(--text); }
.invoice-timing-exports { display: flex; flex-wrap: wrap; gap: 18px; margin: 16px 0; }
.invoice-timing-exports [role="group"] { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.invoice-timing-exports [role="group"] > span { margin-right: 2px; color: var(--text-muted-strong); font-size: 11px; font-weight: 600; }
.invoice-timing-exports button, .invoice-timing-error button, .invoice-timing-more { min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 11px; font-weight: 600; }
.invoice-timing-exports button:hover, .invoice-timing-error button:hover, .invoice-timing-more:hover:not(:disabled) { border-color: var(--accent); }
.invoice-timing-more:disabled { cursor: not-allowed; opacity: 0.7; }
@media (max-width: 520px) { .invoice-timing-applied-scope { align-items: stretch; flex-direction: column; gap: 3px; padding: 9px 11px; } }
@media (max-width: 680px) {
  .invoice-timing-intro p { font-size: 11px; }
  .invoice-timing-heading { align-items: flex-start; }
  .invoice-timing-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; }
  .invoice-timing-table { min-width: 1100px; font-size: 10px; }
  .invoice-timing-table th, .invoice-timing-table td { padding: 7px; }
  .invoice-timing-exports { gap: 12px; }
}
@media (max-width: 1100px) { .invoice-timing-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; } }
.report-frame .report-frame-chart-pair > * { min-width: 0; }
.report-frame .report-chart-bars { min-width: 0; }
.report-frame .report-chart-bar { min-width: 0; }
@media (max-width: 520px) {
  .report-frame .report-chart-bar { grid-template-columns: minmax(0, 1fr) minmax(36px, .7fr) minmax(0, auto); }
  .report-frame .report-chart-bar b { overflow-wrap: anywhere; }
}
.report-frame .report-number { position: relative; }
`;