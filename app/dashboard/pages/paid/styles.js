export default `
.paid-intro { max-width: 920px; margin: 0 0 14px; }
.paid-intro p { margin: 5px 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.55; }
.paid-intro .paid-synthetic { color: var(--status-text); font-weight: 700; }
.paid-intro strong { color: var(--text); }
.paid-applied-scope { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 18px; margin: 0 0 14px; padding: 9px 13px; border: 1px solid color-mix(in srgb, var(--accent) 22%, var(--line)); border-radius: 10px; background: var(--accent-soft); }
.paid-applied-scope p { margin: 0; color: var(--text); font-size: 12px; line-height: 1.5; }
.paid-applied-scope strong { font-weight: 700; }
.paid-applied-scope .paid-scope-basis, .paid-applied-scope .paid-scope-group { color: var(--text-muted-strong); }
.paid-figure { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.paid-figure .eyebrow { margin: 0; color: var(--muted); font-size: 12px; font-weight: 750; letter-spacing: .08em; text-transform: uppercase; }
.paid-figure .paid-figure-big { margin: 0; font-size: 26px; font-weight: 700; line-height: 1.15; letter-spacing: -.025em; font-variant-numeric: tabular-nums; }
.paid-figure p { margin: 0; font-size: 12px; line-height: 1.5; }
.paid-figure-totals { display: grid; gap: 4px; max-height: 260px; margin: 0; padding: 0; overflow-y: auto; list-style: none; }
.paid-figure-totals li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 12px; font-size: 12px; }
.paid-figure-totals b { font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.paid-figure-totals.one li { display: block; }
.paid-figure-totals.one b { display: block; font-size: 26px; font-weight: 700; line-height: 1.15; letter-spacing: -.025em; }
.report-frame-headline { flex-wrap: wrap; align-items: flex-start; }
.paid-headline-note { max-width: 420px; }
.paid-rows-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 12px; }
.paid-rows-table th, .paid-rows-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; white-space: nowrap; }
.paid-rows-table thead th { color: var(--text-muted-strong); font-size: 12px; font-weight: 700; }
.paid-rows-table tbody tr { cursor: pointer; }
.paid-rows-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.paid-status, .paid-error, .paid-export-note { color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.paid-error { color: var(--error-text); }
.paid-slice-note, .paid-drawer-note { color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.paid-slice-note { margin: 0; }
.report-rows .report-rows-filters legend { color: var(--muted); }
.paid-exports { display: flex; flex-wrap: wrap; gap: 8px; margin: 16px 0; }
.paid-exports button, .paid-error button { min-height: 32px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 12px; font-weight: 600; }
.paid-exports button:hover, .paid-error button:hover { border-color: var(--accent); }
@media (max-width: 520px) { .paid-applied-scope { align-items: flex-start; flex-direction: column; gap: 3px; padding: 9px 11px; } }
@media (max-width: 680px) {
  .paid-intro p { font-size: 12px; }
  .paid-rows-table { font-size: 12px; }
  .paid-rows-table th, .paid-rows-table td { padding: 7px; }
}
.report-frame .report-frame-chart-pair > * { min-width: 0; }
.report-frame .report-chart-bars { min-width: 0; }
.report-frame .report-chart-bar { min-width: 0; }
@media (max-width: 520px) {
  .report-frame .report-chart-bar { grid-template-columns: minmax(0, 1fr) minmax(36px, .7fr) minmax(0, auto); }
  .report-frame .report-chart-bar b { overflow-wrap: anywhere; }
}
.report-frame .report-number { position: relative; }
.eur-panel { min-width: 0; margin-bottom: 12px; padding: 16px; }
.eur-panel h2 { margin: 0 0 8px; }
`;