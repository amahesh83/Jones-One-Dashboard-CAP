// Needs-you styles: UI-1 tokens only, so both themes follow styles.css variables.
export default `
.needs-you { min-width: 0; }
.needs-head { max-width: 960px; margin: 0 0 var(--s5); }
.needs-head .eyebrow { margin: 0 0 6px; }
.needs-head h1 { margin: 0 0 8px; color: var(--text); font-size: 25px; line-height: 1.2; letter-spacing: -.02em; }
.needs-sub { margin: 7px 0; color: var(--muted); font-size: 13px; line-height: 1.55; }
.needs-card { max-width: 960px; margin: 0 0 var(--s5); }
.needs-card h2 { margin: 8px 0 6px; color: var(--text); font-size: 16px; }
.needs-card p { margin: 7px 0; color: var(--muted); font-size: 12px; line-height: 1.55; }
/* Checked word: --good alone fails AA as 11px text on the light card, so darken it with --text
   (the --status-text color-mix pattern); the aria-hidden dot keeps var(--good) via .dot.good. */
.needs-you .sem.good { color: color-mix(in srgb, var(--good) 55%, var(--text)); }
.needs-you .sem.good .dot.good { color: var(--good); }
.needs-status { max-width: 960px; color: var(--muted); font-size: 12px; line-height: 1.55; }
.needs-error { max-width: 960px; margin: 0 0 var(--s4); color: var(--text); font-size: 12px; line-height: 1.55; }
.needs-error p { margin: 6px 0; }
.needs-error .btn { margin-top: 6px; }
.needs-version { margin: 0 0 14px; color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.needs-version strong { color: var(--text); }
.needs-summary-line { display: flex; align-items: center; flex-wrap: wrap; gap: var(--s4); margin: 0 0 var(--s4); color: var(--text); font-size: 16px; font-weight: 700; }
.needs-table-wrap { max-width: 100%; min-width: 0; overflow-x: visible; border: 1px solid var(--border); border-radius: var(--r-card); background: var(--panel); }
.needs-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.needs-table { width: 100%; min-width: 760px; border-collapse: collapse; font-size: 12px; }
.needs-table th, .needs-table td { padding: 10px var(--s3); border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; white-space: nowrap; color: var(--text); }
.needs-table thead th { position: sticky; top: var(--topbar-height, 64px); z-index: 2; background: var(--panel-solid); color: var(--muted); font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: .07em; }
.needs-table tbody th { font-weight: 650; }
.needs-table tbody tr:last-child th, .needs-table tbody tr:last-child td { border-bottom: 0; }
.needs-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.needs-coverage { margin: 10px 0 0; color: var(--muted); font-size: 11px; line-height: 1.55; }
.needs-note { max-width: 960px; margin: 10px 0 0; color: var(--muted); font-size: 11px; line-height: 1.55; }
.needs-actions { margin-top: var(--s4); }
@media (max-width: 1100px) {
  .needs-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; }
}
@media (max-width: 680px) {
  .needs-head h1 { font-size: 21px; }
  .needs-sub { font-size: 12px; }
  .needs-table { min-width: 720px; font-size: 11px; }
  .needs-table th, .needs-table td { padding: 8px; }
  .needs-summary-line { font-size: 14px; }
}
`;
