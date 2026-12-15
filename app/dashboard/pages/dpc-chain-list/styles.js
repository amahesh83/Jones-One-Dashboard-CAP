export default `
.dpcl-page { min-width: 0; }
.dpcl-intro { max-width: 960px; margin: 0 0 20px; }
.dpcl-intro .eyebrow { margin: 0 0 6px; color: var(--text-muted-strong); }
.dpcl-intro p:not(.eyebrow) { margin: 7px 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.6; }
.dpcl-intro .dpcl-synthetic { color: var(--status-text); font-weight: 700; }
.dpcl-intro strong { color: var(--text); }
.dpcl-version { margin: 0 0 6px; color: var(--text-muted-strong); font-size: 11px; }
.dpcl-count { margin: 0 0 14px; color: var(--text-muted-strong); font-size: 11px; }
.dpcl-table-hint { margin: 0 0 8px; color: var(--text-muted-strong); font-size: 10px; line-height: 1.5; }
.dpcl-warning { max-width: 960px; margin: 0 0 12px; color: var(--status-text); font-size: 11px; line-height: 1.55; }
.dpcl-table-wrap { max-width: 100%; min-width: 0; overflow-x: auto; overscroll-behavior-inline: contain; }
.dpcl-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.dpcl-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 11px; }
.dpcl-table th, .dpcl-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; white-space: nowrap; }
.dpcl-table thead th { color: var(--text-muted-strong); font-size: 10px; font-weight: 700; }
.dpcl-table tbody th { font-weight: 600; }
.dpcl-table .dpcl-number { text-align: right; font-variant-numeric: tabular-nums; }
.dpcl-table details summary { color: var(--accent); cursor: pointer; }
.dpcl-table details code { display: block; max-width: 360px; white-space: normal; overflow-wrap: anywhere; }
.dpcl-status, .dpcl-error { color: var(--text-muted-strong); font-size: 11px; line-height: 1.55; }
.dpcl-error { color: var(--error-text); }
.dpcl-unpublished { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.dpcl-unpublished button { min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 11px; font-weight: 600; }
.dpcl-unpublished button:hover { border-color: var(--accent); }
.dpcl-more, .dpcl-error button { min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 11px; font-weight: 600; }
.dpcl-more { margin: 14px 0; }
.dpcl-more:hover:not(:disabled), .dpcl-error button:hover { border-color: var(--accent); }
.dpcl-more:disabled { cursor: not-allowed; opacity: 0.7; }
.dpcl-exports { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 16px 0; }
.dpcl-exports > span { margin-right: 2px; color: var(--text-muted-strong); font-size: 11px; font-weight: 600; }
.dpcl-exports button { min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 11px; font-weight: 600; }
.dpcl-exports button:hover { border-color: var(--accent); }
@media (max-width: 680px) {
  .dpcl-intro p:not(.eyebrow) { font-size: 11px; }
  .dpcl-table { min-width: 1500px; font-size: 10px; }
  .dpcl-table th, .dpcl-table td { padding: 7px; }
  .dpcl-exports { gap: 12px; }
}
`;
