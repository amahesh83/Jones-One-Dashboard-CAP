export default `
.committed-report { min-width: 0; }
.committed-intro { max-width: 960px; margin: 0 0 18px; }
.committed-intro .eyebrow { margin: 0 0 6px; color: var(--text-muted-strong); }
.committed-intro p:not(.eyebrow) { margin: 7px 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.6; }
.committed-intro .committed-synthetic { color: var(--status-text); font-weight: 700; }
.committed-intro strong { color: var(--text); }
.committed-version { margin: 0 0 12px; color: var(--text-muted-strong); font-size: 11px; }
.committed-table-wrap { max-width: 100%; min-width: 0; overflow-x: visible; }
.committed-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.committed-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 11px; }
.committed-table th, .committed-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; white-space: nowrap; }
.committed-table thead th { color: var(--text-muted-strong); font-size: 10px; font-weight: 700; }
.committed-table tbody th { font-weight: 600; }
.committed-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.committed-status, .committed-error, .committed-export-note { color: var(--text-muted-strong); font-size: 11px; line-height: 1.5; }
.committed-error { color: var(--error-text); }
.committed-exports { display: flex; flex-wrap: wrap; gap: 8px; margin: 16px 0; }
.committed-exports button, .committed-error button, .committed-more { min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 11px; font-weight: 600; }
.committed-exports button:hover, .committed-error button:hover, .committed-more:hover { border-color: var(--accent); }
.report-frame-headline { flex-wrap: wrap; align-items: flex-start; }
.committed-company-chips { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.committed-slice-note { color: var(--text-muted-strong); font-size: 10px; line-height: 1.5; }
@media (max-width: 680px) {
  .committed-intro p:not(.eyebrow) { font-size: 11px; }
  .committed-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; }
  .committed-table { min-width: 940px; font-size: 10px; }
  .committed-table th, .committed-table td { padding: 7px; }
}
@media (max-width: 1100px) { .committed-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; } }
`;
