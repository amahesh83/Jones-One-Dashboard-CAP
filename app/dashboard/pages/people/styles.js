export default `
.people { min-width: 0; }
.people-intro { max-width: 960px; margin: 0 0 20px; }
.people-intro .eyebrow { margin: 0 0 6px; color: var(--text-muted-strong); }
.people-intro p:not(.eyebrow) { margin: 7px 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.6; }
.people-intro .people-synthetic { color: var(--status-text); font-weight: 700; }
.people-intro strong { color: var(--text); }
.people-version { margin: 0 0 14px; color: var(--text-muted-strong); font-size: 11px; }
.people-section { margin: 20px 0 26px; }
.people-section h2 { margin: 0 0 9px; color: var(--text); font-size: 15px; }
.people-legend { max-width: 960px; margin: 0 0 9px; color: var(--text-muted-strong); font-size: 11px; line-height: 1.55; }
.people-warning { max-width: 960px; margin: 9px 0 0; color: var(--status-text); font-size: 11px; line-height: 1.55; }
.people-table-hint { margin: 0 0 7px; color: var(--text-muted-strong); font-size: 10px; line-height: 1.5; }
.people-table-wrap { max-width: 100%; min-width: 0; overflow-x: auto; overscroll-behavior-inline: contain; }
.people-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.people-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 11px; }
.people-table th, .people-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; white-space: nowrap; }
.people-table thead th { color: var(--text-muted-strong); font-size: 10px; font-weight: 700; }
.people-table tbody th { font-weight: 600; }
.people-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.people-status, .people-error { color: var(--text-muted-strong); font-size: 11px; line-height: 1.55; }
.people-error { color: var(--error-text); }
.people-error button { min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 11px; font-weight: 600; }
.people-error button:hover { border-color: var(--accent); }
@media (max-width: 680px) {
  .people-intro p:not(.eyebrow) { font-size: 11px; }
  .people-table { min-width: 900px; font-size: 10px; }
  .people-table th, .people-table td { padding: 7px; }
}
`;
