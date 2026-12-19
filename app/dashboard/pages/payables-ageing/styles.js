export default `
.payables-ageing { min-width: 0; }
.payables-ageing-intro { max-width: 960px; margin: 0 0 20px; }
.payables-ageing-intro .eyebrow { margin: 0 0 6px; color: var(--text-muted-strong); }
.payables-ageing-intro p:not(.eyebrow) { margin: 7px 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.6; }
.payables-ageing-intro .payables-ageing-synthetic { color: var(--status-text); font-weight: 700; }
.payables-ageing-intro strong { color: var(--text); }
.payables-ageing-version { margin: 0 0 14px; color: var(--text-muted-strong); font-size: 11px; }
.payables-ageing-section { margin: 20px 0 26px; }
.payables-ageing-section-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 9px; }
.payables-ageing-section-heading h2 { margin: 0; color: var(--text); font-size: 15px; }
.payables-ageing-section > h2 { margin: 0 0 9px; color: var(--text); font-size: 15px; }
.payables-ageing-table-hint { max-width: 960px; margin: 0 0 7px; color: var(--text-muted-strong); font-size: 10px; line-height: 1.5; }
.payables-ageing-table-wrap { max-width: 100%; min-width: 0; overflow-x: visible; }
.payables-ageing-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.payables-ageing-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 11px; }
.payables-ageing-table th, .payables-ageing-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; white-space: nowrap; }
.payables-ageing-table thead th { color: var(--text-muted-strong); font-size: 10px; font-weight: 700; }
.payables-ageing-table tbody th { font-weight: 600; }
.payables-ageing-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.payables-ageing-status, .payables-ageing-error { color: var(--text-muted-strong); font-size: 11px; line-height: 1.55; }
.payables-ageing-error { color: var(--error-text); }
.payables-ageing-error button, .payables-ageing-more { min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 11px; font-weight: 600; }
.payables-ageing-error button:hover, .payables-ageing-more:hover:not(:disabled) { border-color: var(--accent); }
.payables-ageing-more:disabled { cursor: not-allowed; opacity: 0.7; }
.payables-ageing-more { margin-top: 9px; }
.report-frame-headline { flex-wrap: wrap; align-items: flex-start; }
@media (max-width: 680px) {
  .payables-ageing-intro p:not(.eyebrow) { font-size: 11px; }
  .payables-ageing-section-heading { align-items: flex-start; }
  .payables-ageing-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; }
  .payables-ageing-table { min-width: 900px; font-size: 10px; }
  .payables-ageing-table th, .payables-ageing-table td { padding: 7px; }
}
@media (max-width: 1100px) { .payables-ageing-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; } }
`;
