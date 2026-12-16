export default `
.paid-report { min-width: 0; }
.paid-intro { max-width: 920px; margin: 0 0 18px; }
.paid-intro .eyebrow { margin: 0 0 6px; color: var(--text-muted-strong); }
.paid-intro p:not(.eyebrow) { margin: 7px 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.6; }
.paid-intro .paid-synthetic { color: var(--status-text); font-weight: 700; }
.paid-intro strong { color: var(--text); }
.paid-applied-scope { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 22px; margin: 0 0 14px; padding: 11px 14px; }
.paid-applied-scope p { margin: 0; color: var(--text); font-size: 12px; line-height: 1.5; }
.paid-applied-scope strong { font-weight: 700; }
.paid-applied-scope .paid-scope-basis { color: var(--text-muted-strong); }
.report-frame-headline { flex-wrap: wrap; align-items: flex-start; }
.paid-headline-note { max-width: 420px; }
.paid-version { margin: 0 0 12px; color: var(--text-muted-strong); font-size: 11px; }
.paid-table-hint { margin: 0 0 7px; color: var(--text-muted-strong); font-size: 9px; line-height: 1.4; }
.paid-table-wrap { max-width: 100%; min-width: 0; overflow-x: auto; overscroll-behavior-inline: contain; }
.paid-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.paid-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 11px; }
.paid-table th, .paid-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; white-space: nowrap; }
.paid-table thead th { color: var(--text-muted-strong); font-size: 10px; font-weight: 700; }
.paid-table tbody th { font-weight: 600; }
.paid-table tbody tr { cursor: pointer; }
.paid-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.paid-status, .paid-error, .paid-export-note { color: var(--text-muted-strong); font-size: 11px; line-height: 1.5; }
.paid-error { color: var(--error-text); }
.paid-slice-note, .paid-rows-foot, .paid-drawer-note { color: var(--text-muted-strong); font-size: 10px; line-height: 1.5; }
.paid-slice-note { margin: 0; }
.paid-slice-options { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0 18px; }
.paid-slice-button { min-height: 32px; padding: 0 12px; border: 1px solid var(--border2); border-radius: 99px; background: var(--panel); color: var(--muted); cursor: pointer; font-size: 11px; font-weight: 650; }
.paid-slice-button:hover { border-color: var(--accent); color: var(--text); }
.paid-slice-button.active { border-color: var(--accent); color: var(--text); }
.paid-exports { display: flex; flex-wrap: wrap; gap: 8px; margin: 16px 0; }
.paid-exports button, .paid-error button, .paid-more { min-height: 32px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 10px; font-weight: 600; }
.paid-exports button:hover, .paid-error button:hover, .paid-more:hover { border-color: var(--accent); }
@media (max-width: 520px) { .paid-applied-scope { align-items: flex-start; flex-direction: column; gap: 4px; padding: 10px 12px; } }
@media (max-width: 680px) {
  .paid-intro p:not(.eyebrow) { font-size: 10px; }
  .paid-table { min-width: 1120px; font-size: 10px; }
  .paid-table th, .paid-table td { padding: 7px; }
}
`;
