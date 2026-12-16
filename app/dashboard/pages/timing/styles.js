export default `
.invoice-timing { min-width: 0; }
.invoice-timing-intro { max-width: 960px; margin: 0 0 20px; }
.invoice-timing-intro .eyebrow { margin: 0 0 6px; color: var(--text-muted-strong); }
.invoice-timing-intro p:not(.eyebrow) { margin: 7px 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.6; }
.invoice-timing-intro .invoice-timing-synthetic { color: var(--status-text); font-weight: 700; }
.invoice-timing-intro strong { color: var(--text); }
.invoice-timing-applied-scope { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 22px; margin: 0 0 14px; padding: 11px 14px; }
.invoice-timing-applied-scope p { margin: 0; color: var(--text); font-size: 12px; line-height: 1.5; }
.invoice-timing-applied-scope strong { font-weight: 700; }
.invoice-timing-applied-scope .invoice-timing-scope-basis { color: var(--text-muted-strong); }
.report-frame-headline { flex-wrap: wrap; align-items: flex-start; }
.invoice-timing-headline-note { font-size: 11px; color: var(--muted); max-width: 220px; }
.invoice-timing-headline-figure.active { outline: 2px solid var(--accent); outline-offset: 4px; border-radius: 4px; }
.invoice-timing-version { margin: 0 0 14px; color: var(--text-muted-strong); font-size: 11px; }
.invoice-timing-section { margin: 20px 0 26px; }
.invoice-timing-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 9px; }
.invoice-timing-heading h2 { margin: 0; color: var(--text); font-size: 15px; }
.invoice-timing-hint { margin: 0 0 7px; color: var(--text-muted-strong); font-size: 10px; line-height: 1.5; }
.invoice-timing-table-wrap { max-width: 100%; min-width: 0; overflow-x: auto; overscroll-behavior-inline: contain; }
.invoice-timing-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.invoice-timing-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 11px; }
.invoice-timing-table th, .invoice-timing-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; white-space: nowrap; }
.invoice-timing-table thead th { color: var(--text-muted-strong); font-size: 10px; font-weight: 700; }
.invoice-timing-table tbody th { font-weight: 600; }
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
@media (max-width: 520px) { .invoice-timing-applied-scope { align-items: flex-start; flex-direction: column; gap: 4px; padding: 10px 12px; } }
@media (max-width: 680px) {
  .invoice-timing-intro p:not(.eyebrow) { font-size: 11px; }
  .invoice-timing-heading { align-items: flex-start; }
  .invoice-timing-table { min-width: 1100px; font-size: 10px; }
  .invoice-timing-table th, .invoice-timing-table td { padding: 7px; }
  .invoice-timing-exports { gap: 12px; }
}
`;
