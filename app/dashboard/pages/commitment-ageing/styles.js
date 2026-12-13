export default `
.commitment-ageing { min-width: 0; }
.commitment-ageing-intro { max-width: 960px; margin: 0 0 20px; }
.commitment-ageing-intro .eyebrow { margin: 0 0 6px; color: var(--text-muted-strong); }
.commitment-ageing-intro p:not(.eyebrow) { margin: 7px 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.6; }
.commitment-ageing-intro .commitment-ageing-synthetic { color: var(--status-text); font-weight: 700; }
.commitment-ageing-intro strong { color: var(--text); }
.commitment-ageing-details { margin: 7px 0; color: var(--text-muted-strong); font-size: 11px; line-height: 1.5; }
.commitment-ageing-details summary { width: fit-content; color: var(--text); cursor: pointer; font-weight: 600; }
.commitment-ageing-details p { margin: 6px 0 0; }
.commitment-ageing-version { margin: 0 0 14px; color: var(--text-muted-strong); font-size: 11px; }
.commitment-ageing-section { margin: 20px 0 26px; }
.commitment-ageing-section-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 9px; }
.commitment-ageing-section-heading h2 { margin: 0; color: var(--text); font-size: 15px; }
.commitment-ageing-table-hint { margin: 0 0 7px; color: var(--text-muted-strong); font-size: 10px; line-height: 1.5; }
.commitment-ageing-table-wrap { max-width: 100%; min-width: 0; overflow-x: auto; overscroll-behavior-inline: contain; }
.commitment-ageing-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.commitment-ageing-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 11px; }
.commitment-ageing-table th, .commitment-ageing-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; white-space: nowrap; }
.commitment-ageing-table thead th { color: var(--text-muted-strong); font-size: 10px; font-weight: 700; }
.commitment-ageing-table tbody th { font-weight: 600; }
.commitment-ageing-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.commitment-ageing-status, .commitment-ageing-error { color: var(--text-muted-strong); font-size: 11px; line-height: 1.55; }
.commitment-ageing-error { color: var(--error-text); }
.commitment-ageing-exports { display: flex; flex-wrap: wrap; gap: 18px; margin: 16px 0; }
.commitment-ageing-exports [role="group"] { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.commitment-ageing-exports [role="group"] > span { margin-right: 2px; color: var(--text-muted-strong); font-size: 11px; font-weight: 600; }
.commitment-ageing-exports button, .commitment-ageing-error button, .commitment-ageing-more { min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 11px; font-weight: 600; }
.commitment-ageing-exports button:hover, .commitment-ageing-error button:hover, .commitment-ageing-more:hover:not(:disabled) { border-color: var(--accent); }
.commitment-ageing-more:disabled { cursor: not-allowed; opacity: 0.7; }
@media (max-width: 680px) {
  .commitment-ageing-intro p:not(.eyebrow) { font-size: 11px; }
  .commitment-ageing-section-heading { align-items: flex-start; }
  .commitment-ageing-table { min-width: 900px; font-size: 10px; }
  .commitment-ageing-table th, .commitment-ageing-table td { padding: 7px; }
  .commitment-ageing-exports { gap: 12px; }
}
`;
