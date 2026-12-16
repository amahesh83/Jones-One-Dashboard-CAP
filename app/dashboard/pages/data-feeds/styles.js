export default `
.data-feeds-page { min-width: 0; }
.data-feeds-tabpanel[hidden] { display: none; }
.data-feeds { min-width: 0; color: var(--text); padding: var(--s5); border: 1px solid var(--border); border-radius: var(--r-card); background: var(--panel); }
.data-feeds-intro { margin: 0 0 18px; max-width: 900px; }
.data-feeds-intro p, .data-feeds-status, .data-feeds-hint { color: var(--text-muted-strong); font-size: 13px; line-height: 1.55; }
.data-feeds-intro .data-feeds-eyebrow { margin-bottom: 5px; color: var(--accent); font-size: 11px; font-weight: 750; letter-spacing: .1em; }
.data-feeds-intro .data-feeds-synthetic { color: var(--text); font-weight: 650; }
.data-feeds-filters { display: flex; align-items: end; flex-wrap: wrap; gap: 12px; margin: 16px 0 8px; }
.data-feeds-filters label { display: grid; gap: 5px; color: var(--text); font-size: 12px; font-weight: 650; }
.data-feeds-filters input, .data-feeds-filters select { min-height: 38px; max-width: 100%; padding: 7px 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); font: inherit; }
.data-feeds-filters input { width: min(390px, 80vw); }
.data-feeds-filters input:focus-visible, .data-feeds-filters select:focus-visible, .data-feeds-table-wrap:focus-visible, .data-feeds-error button:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 3px; }
.data-feeds-table-wrap { max-width: 100%; min-width: 0; overflow-x: auto; overscroll-behavior-inline: contain; border: 1px solid var(--line); border-radius: 10px; }
.data-feeds-table { width: max-content; min-width: 100%; border-collapse: collapse; color: var(--text); font-size: 12px; }
.data-feeds-table th, .data-feeds-table td { padding: 9px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; white-space: nowrap; }
.data-feeds-table thead th { position: sticky; top: 0; background: var(--surface-soft); color: var(--text-muted-strong); font-size: 11px; }
.data-feeds-table tbody th { font-weight: 700; }
.data-feeds-table tbody tr:last-child th, .data-feeds-table tbody tr:last-child td { border-bottom: 0; }
.data-feeds-number { text-align: right !important; font-variant-numeric: tabular-nums; }
.data-feeds-status-tag { display: inline-block; padding: 3px 7px; border: 1px solid var(--line-strong); border-radius: 999px; font-size: 11px; font-weight: 650; }
.data-feeds-status-loaded { border-color: var(--teal); background: var(--surface-soft); color: var(--text); }
.data-feeds-status-synthetic { border-color: var(--amber); background: var(--warning-bg); color: var(--status-text); }
.data-feeds-status-not-loaded, .data-feeds-status-unknown { color: var(--text-muted-strong); }
.data-feeds-error { color: var(--error-text); font-size: 13px; line-height: 1.5; }
.data-feeds-error button { min-height: 36px; padding: 0 11px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font: inherit; font-weight: 650; }
@media (max-width: 520px) {
  .data-feeds-filters { align-items: stretch; flex-direction: column; }
  .data-feeds-filters input, .data-feeds-filters select { width: 100%; }
}
`;
