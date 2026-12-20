// Needs-you / Action centre styles: shared theme tokens only, so both themes follow styles.css.
export default `
.needs-you { min-width: 0; }
.needs-head { display: flex; min-width: 0; align-items: flex-start; justify-content: space-between; gap: 14px; flex-wrap: wrap; margin: 0 0 18px; }
.needs-head > div { min-width: 0; max-width: 960px; }
.needs-head .eyebrow { margin: 0 0 6px; }
.needs-head h1 { margin: 0 0 8px; color: var(--text); font-size: clamp(1.75rem, 2.5vw, 2.15rem); font-weight: 695; line-height: 1.2; letter-spacing: -.045em; }
.needs-sub { margin: 7px 0; color: var(--muted); font-size: 13px; line-height: 1.55; }
.needs-category-count { flex: 0 0 auto; padding: 5px 10px; border: 1px solid color-mix(in srgb, var(--amber) 32%, var(--border)); border-radius: 999px; background: color-mix(in srgb, var(--amber) 10%, var(--panel-solid)); color: color-mix(in srgb, var(--amber) 70%, var(--text)); font-size: 12px; font-weight: 650; white-space: nowrap; }
.needs-card { max-width: 960px; margin: 0 0 var(--s4); }
.needs-card h2 { margin: 8px 0 6px; color: var(--text); font-size: 17px; }
.needs-card p { margin: 7px 0; color: var(--muted); font-size: 12px; line-height: 1.55; }
/* Checked word: --good alone fails AA as 11px text on the light card, so darken it with --text
   (the --status-text color-mix pattern); the aria-hidden dot keeps var(--good) via .dot.good. */
.needs-you .sem.good { color: color-mix(in srgb, var(--good) 55%, var(--text)); }
.needs-you .sem.good .dot.good { color: var(--good); }
.needs-status { max-width: 960px; color: var(--muted); font-size: 12px; line-height: 1.55; }
.needs-error { max-width: 960px; margin: 0 0 var(--s4); color: var(--text); font-size: 12px; line-height: 1.55; }
.needs-error p { margin: 6px 0; }
.needs-error .btn { margin-top: 6px; }
.needs-version { margin: 0 0 14px; color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.needs-version strong { color: var(--text); }
.needs-summary-line { display: flex; align-items: center; flex-wrap: wrap; gap: var(--s4); margin: 0 0 var(--s4); color: var(--text); font-size: 16px; font-weight: 700; }

.needs-centre-grid { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: 15px; align-items: start; margin: 0 0 var(--s4); }
.needs-panel { min-width: 0; padding: 21px 23px; }
.needs-panel-head { margin-bottom: 8px; }
.needs-panel-head h2 { margin: 0 0 4px; color: var(--text); font-size: 18px; font-weight: 650; line-height: 1.35; letter-spacing: -.025em; }
.needs-panel-head p { margin: 0; }
.needs-empty-issues, .needs-panel-empty { margin: 10px 0 0; color: var(--muted); font-size: 12px; line-height: 1.55; }
.needs-ico { width: 19px; height: 19px; flex: none; stroke: currentColor; stroke-width: 1.75; fill: none; stroke-linecap: round; stroke-linejoin: round; }

.needs-task-list { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; }
.needs-task { --task-tone: var(--chart-1); border-bottom: 1px solid var(--border); padding: 4px 0; }
.needs-task:last-child { border-bottom: 0; }
.needs-task-tone-1 { --task-tone: var(--chart-1); }
.needs-task-tone-2 { --task-tone: var(--chart-2); }
.needs-task-tone-3 { --task-tone: var(--chart-3); }
.needs-task-tone-4 { --task-tone: var(--chart-4); }
.needs-task-tone-5 { --task-tone: var(--chart-5); }
.needs-task-main { display: flex; min-width: 0; align-items: center; gap: 10px; }
.needs-task-badge { display: grid; width: 36px; height: 36px; flex: 0 0 36px; place-items: center; border-radius: 12px; background: color-mix(in srgb, var(--task-tone) 13%, var(--panel-solid)); color: color-mix(in srgb, var(--task-tone) 78%, var(--text)); }
.needs-task-open { display: flex; min-width: 0; flex: 1 1 auto; align-items: center; padding: 9px 4px; border: 0; border-radius: 10px; background: transparent; color: var(--text); cursor: pointer; font: inherit; text-align: left; }
.needs-task-open:hover { background: var(--surface-soft); }
.needs-task-static { display: flex; min-width: 0; flex: 1 1 auto; align-items: center; padding: 9px 4px; color: var(--text); }
.needs-task-destination { margin: 4px 0 6px 46px; padding: 8px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-soft); color: var(--muted); font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
.needs-task-open:focus-visible, .needs-task-detail summary:focus-visible, .needs-overdue-row:focus-visible { outline: 3px solid color-mix(in srgb, var(--focus, var(--accent)) 55%, transparent); outline-offset: 2px; border-radius: 8px; }
.needs-task-copy { display: grid; min-width: 0; gap: 3px; }
.needs-task-copy strong { color: var(--text); font-size: 14px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
.needs-task-copy small { color: var(--muted); font-size: 12px; line-height: 1.45; overflow-wrap: anywhere; }
.needs-task-count { margin-left: auto; flex: 0 0 auto; padding-left: 8px; color: var(--text); font-size: 16px; font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
.needs-task-count small { display: block; color: var(--muted); font-size: 10px; font-weight: 500; text-align: right; }
.needs-task-detail { margin: 0 0 6px 46px; }
.needs-task-detail summary { cursor: pointer; color: var(--muted); font-size: 12px; font-weight: 650; }
.needs-task-detail p { margin: 8px 0 0; color: var(--muted); font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
.needs-task-detail p strong { color: var(--text); }
.needs-origin-note { margin: 12px 0 0; padding: 11px 13px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface-soft); color: var(--text); font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
.needs-unavailable { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--border); }
.needs-unavailable h3 { margin: 0 0 6px; color: var(--muted); font-size: 11px; font-weight: 750; letter-spacing: .08em; text-transform: uppercase; }
.needs-unavailable-list { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.needs-unavailable-item { display: flex; min-width: 0; align-items: flex-start; gap: 10px; }
.needs-unavailable-item .needs-task-badge { width: 30px; height: 30px; flex-basis: 30px; border-radius: 10px; }
.needs-unavailable-copy { display: grid; min-width: 0; flex: 1 1 auto; gap: 2px; }
.needs-unavailable-copy strong { color: var(--text); font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
.needs-unavailable-copy small { color: var(--muted); font-size: 12px; line-height: 1.45; overflow-wrap: anywhere; }
.needs-awaiting-tag { flex: 0 0 auto; padding: 3px 7px; border: 1px solid var(--border2); border-radius: 6px; background: var(--surface-soft); color: var(--muted); font-size: 10px; font-weight: 600; white-space: nowrap; }

.needs-overdue-list { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; }
.needs-overdue-list li { border-bottom: 1px solid var(--border); }
.needs-overdue-list li:last-child { border-bottom: 0; }
.needs-overdue-row { display: flex; width: 100%; min-width: 0; align-items: center; gap: 10px; padding: 11px 4px; border: 0; border-radius: 10px; background: transparent; color: var(--text); cursor: pointer; font: inherit; text-align: left; }
.needs-overdue-row:hover { background: var(--surface-soft); }
.needs-overdue-static { cursor: default; flex-wrap: wrap; }
.needs-overdue-static:hover { background: transparent; }
.needs-overdue-note { flex: 1 1 100%; color: var(--muted); font-size: 11px; line-height: 1.45; }
.needs-overdue-copy { display: grid; min-width: 0; flex: 1 1 auto; gap: 2px; }
.needs-overdue-copy strong { font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
.needs-overdue-copy small { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
.needs-overdue-row .needs-ico { width: 16px; height: 16px; color: var(--muted); }

.needs-table-wrap { max-width: 100%; min-width: 0; overflow-x: auto; border: 1px solid var(--border); border-radius: var(--r-card); background: var(--panel-solid); }
.needs-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.needs-table { width: 100%; min-width: 760px; border-collapse: collapse; font-size: 12px; }
.needs-table th, .needs-table td { padding: 10px var(--s3); border-bottom: 1px solid var(--border); text-align: left; vertical-align: top; white-space: nowrap; color: var(--text); }
.needs-table thead th { position: sticky; top: var(--topbar-height, 64px); z-index: 2; background: var(--panel-solid); color: var(--muted); font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: .07em; }
.needs-table tbody th { font-weight: 650; }
.needs-table tbody tr:last-child th, .needs-table tbody tr:last-child td { border-bottom: 0; }
.needs-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.needs-coverage { margin: 10px 0 0; color: var(--muted); font-size: 11px; line-height: 1.55; overflow-wrap: anywhere; }
.needs-note { max-width: 960px; margin: 10px 0 0; color: var(--muted); font-size: 11px; line-height: 1.55; }
.needs-actions { margin-top: var(--s4); }
/* Compact spacing preference (jod-density / data-density). Colours are unchanged, so
   settled light and dark contrast is unaffected. */
.needs-dense .needs-head { margin-bottom: 12px; }
.needs-dense .needs-centre-grid { gap: 11px; margin-bottom: 12px; }
.needs-dense .needs-panel { padding: 15px; }
.needs-dense .needs-task-open, .needs-dense .needs-task-static, .needs-dense .needs-overdue-row { padding-top: 6px; padding-bottom: 6px; }
.needs-dense .needs-table th, .needs-dense .needs-table td { padding-top: 8px; padding-bottom: 8px; }
.needs-dense .needs-task-detail { margin-bottom: 2px; }
@media (max-width: 900px) {
  .needs-centre-grid { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 680px) {
  .needs-head h1 { font-size: 1.85rem; }
  .needs-sub { font-size: 12px; }
  .needs-panel { padding: 16px; }
  .needs-table { min-width: 720px; font-size: 11px; }
  .needs-table th, .needs-table td { padding: 8px; }
  .needs-summary-line { font-size: 14px; }
  .needs-task-detail, .needs-task-destination { margin-left: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .needs-you * { transition: none !important; }
}
`;
