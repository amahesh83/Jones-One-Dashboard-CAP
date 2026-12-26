// The new Home. Scoped to .home-next; the colours and dialog styles come from home-styles.js.
import { eurPartStyles } from '../eur-parts.jsx';

export default `
${eurPartStyles}
.home-next { container-type: inline-size; display: flex; flex-direction: column; gap: 16px; }
.hn-head { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 14px 20px; }
.hn-head h1 { margin: 0; overflow-wrap: break-word; }
.hn-head p { margin: 6px 0 0; color: var(--jo-sub); }
.filter-choices { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px; }
.filter-choice { min-height: 44px; max-width: 100%; padding: 0 13px; border: 1px solid var(--jo-line); border-radius: 11px; background: var(--jo-paper); color: var(--jo-ink); font: inherit; font-weight: 600; cursor: pointer; }
.filter-choice:hover { border-color: var(--jo-blue); }
.filter-choice:focus-visible, .hn-link:focus-visible, .hn-amount:focus-visible, .hn-info:focus-visible, .hn-column:focus-visible, .hn-company:focus-visible, .hn-sort select:focus-visible, .hn-customise-field select:focus-visible, .hn-check input:focus-visible { outline: 2px solid var(--jo-blue); outline-offset: 2px; }
.hn-panel { border: 1px solid var(--jo-line); border-radius: 16px; background: var(--jo-paper); padding: 20px; }
.hn-panel h2 { margin: 0 0 6px; font-size: 1.05rem; }
.hn-figures { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0; padding: 0; margin: 0; list-style: none; }
.hn-figure { min-width: 0; min-height: 188px; padding: 18px 20px; border-left: 1px solid var(--jo-line); display: flex; flex-direction: column; align-items: flex-start; gap: 6px; }
.hn-figure:first-child { border-left: 0; }
.hn-figure-head { display: flex; align-items: center; gap: 6px; color: var(--jo-sub); font-weight: 600; }
.hn-figure-head h2 { margin: 0; font-size: .95rem; font-weight: 600; }
.hn-info { display: inline-grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: 50%; background: none; color: inherit; cursor: pointer; }
.hn-amount { display: block; max-width: 100%; padding: 0; border: 0; background: none; color: var(--jo-ink); font: inherit; text-align: left; cursor: pointer; font-variant-numeric: tabular-nums; }
.hn-big { display: block; font-size: 1.9rem; font-weight: 700; line-height: 1.15; overflow-wrap: anywhere; }
.hn-code { margin-right: 6px; font-size: .9rem; font-weight: 600; color: var(--jo-sub); }
.hn-exact { display: block; margin-top: 2px; font-size: .85rem; color: var(--jo-sub); overflow-wrap: anywhere; }
.hn-word { margin: 0; font-size: 1.25rem; font-weight: 700; }
.hn-text { margin: 0; color: var(--jo-sub); font-size: .86rem; }
.hn-rows { display: grid; grid-template-columns: auto 1fr; gap: 3px 12px; width: 100%; margin: 0; font-variant-numeric: tabular-nums; }
.hn-rows dt { color: var(--jo-sub); font-weight: 600; }
.hn-rows dd { margin: 0; text-align: right; overflow-wrap: anywhere; font-weight: 600; }
.hn-when { margin: auto 0 0; color: var(--jo-sub); font-size: .8rem; }
.hn-short { margin: 0; color: var(--status-text, var(--jo-amber)); font-weight: 700; font-size: .9rem; }
.hn-plot .hn-dot.short, .hn-plot .hn-bar.short { opacity: .4; }
.hn-figure .eur-label { margin: 0; color: var(--jo-sub); font-size: .8rem; }
.hn-link { min-height: 28px; padding: 0; border: 0; background: none; color: var(--jo-blue); font: inherit; font-size: .84rem; font-weight: 600; text-align: left; text-decoration: underline; cursor: pointer; }
.hn-link.warn { color: var(--status-text, var(--jo-amber)); }
.hn-wait { display: block; width: 70%; height: 34px; border-radius: 8px; background: var(--jo-mist); }
.hn-wait.small { width: 45%; height: 14px; }
.hn-foot { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; color: var(--jo-sub); font-size: .8rem; }
.hn-facts { display: grid; grid-template-columns: auto 1fr; gap: 6px 14px; margin: 14px 0 0; }
.hn-facts dt { color: var(--jo-sub); }
.hn-facts dd { margin: 0; }
.hn-panel-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; }
.hn-panel-head h2 { margin: 0; }
.hn-sort { display: inline-flex; align-items: center; gap: 8px; color: var(--jo-sub); font-weight: 600; }
.hn-sort select { min-height: 36px; padding: 4px 8px; border: 1px solid var(--jo-line); border-radius: 9px; background: var(--jo-paper); color: var(--jo-ink); font: inherit; }
.hn-table { width: 100%; margin: 12px 0 0; border-collapse: collapse; table-layout: fixed; font-variant-numeric: tabular-nums; }
.hn-table :is(th, td) { padding: 10px 8px; border-bottom: 1px solid var(--jo-line); text-align: right; vertical-align: top; overflow-wrap: break-word; }
.hn-table :is(th, td):first-child { width: 30%; text-align: left; }
.hn-table thead th { font-weight: 600; }
.hn-table thead small { display: block; color: var(--jo-sub); font-weight: 400; font-size: .76rem; }
.hn-table tbody tr { height: 60px; }
.hn-table tfoot :is(th, td) { border-top: 2px solid var(--jo-line); border-bottom: 0; font-weight: 700; }
.hn-share-col { width: 13%; }
.hn-share-wrap { display: inline-flex; align-items: center; justify-content: flex-end; gap: 6px; max-width: 100%; white-space: nowrap; }
.hn-share-track { display: inline-block; width: 42px; height: 6px; border-radius: 3px; background: var(--jo-mist); overflow: hidden; }
.hn-share-track i { display: block; height: 100%; border-radius: 0 3px 3px 0; background: var(--jo-blue); }
.hn-share-value { font-variant-numeric: tabular-nums; }
.hn-column { padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: right; cursor: pointer; }
.hn-column:hover { text-decoration: underline; }
.hn-company { display: block; max-width: 100%; padding: 0; border: 0; background: none; color: var(--jo-ink); font: inherit; text-align: left; cursor: pointer; }
.hn-company b { display: block; color: var(--jo-blue); overflow-wrap: break-word; }
.hn-company small { color: var(--jo-sub); font-weight: 400; }
.hn-home-tag { display: inline-block; margin-left: 7px; padding: 0 7px; border-radius: 6px; background: var(--jo-shade); color: var(--jo-blue); font-size: .8rem; font-weight: 600; }
.hn-muted { color: var(--jo-sub); font-size: .86rem; }
.hn-table .hn-wait { margin-left: auto; }
.hn-companies .hn-text { margin-top: 10px; }
@media (pointer: coarse) { .hn-column, .hn-company, .hn-sort select { min-height: 44px; } }
/* A tablet table has no room for the share column; on a phone the share stays out of the cards too. */
@container (max-width: 1000px) { .hn-table .hn-share-col { display: none; } }
/* A phone shows one card for each company; the Sort list is then the only way to sort. */
@container (max-width: 700px) {
  .hn-table, .hn-table tbody, .hn-table tbody tr, .hn-table tbody :is(th, td) { display: block; width: auto; }
  /* Removed, not only moved out of sight: a heading nobody can see must not take the keyboard. The figures above keep
     "Try again" for a failed measure, and each card names its own values. */
  .hn-table thead { display: none; }
  .hn-table tbody tr { height: auto; margin-bottom: 10px; padding: 8px 12px; border: 1px solid var(--jo-line); border-radius: 12px; }
  .hn-table tbody :is(th, td):first-child { width: auto; }
  .hn-table tbody td { display: flex; justify-content: space-between; gap: 12px; padding: 4px 0; border: 0; }
  .hn-table tbody td::before { content: attr(data-label); color: var(--jo-sub); }
  .hn-table tbody th { padding: 2px 0 6px; border: 0; }
  .hn-table tfoot { display: block; margin-top: 10px; padding: 10px 12px; border: 1px solid var(--jo-line); border-radius: 12px; background: var(--jo-mist); }
  .hn-table tfoot tr { display: block; }
  .hn-table tfoot th { display: block; width: auto; padding: 0 0 6px; border: 0; text-align: left; }
  .hn-table tfoot td { display: flex; justify-content: space-between; gap: 12px; width: auto; padding: 4px 0; border: 0; text-align: right; }
  .hn-table tfoot td::before { content: attr(data-label); color: var(--jo-sub); font-weight: 400; }
}
.hn-currencies { display: inline-flex; flex-wrap: wrap; gap: 6px; }
.hn-currencies button { min-height: 32px; padding: 2px 10px; border: 1px solid var(--jo-line); border-radius: 9px; background: var(--jo-paper); color: var(--jo-ink); font: inherit; cursor: pointer; }
.hn-currencies button[aria-pressed="true"] { border-color: var(--jo-blue); color: var(--jo-blue); font-weight: 600; }
.hn-trend-message { padding: 48px 0; text-align: center; }
.hn-wait.hn-plot-wait { display: block; width: 100%; height: 218px; margin-top: 14px; }
.hn-plot { position: relative; height: 218px; margin: 14px 0 36px 76px; }
.hn-grid { position: absolute; left: 0; right: 0; height: 1px; background: var(--jo-line); }
.hn-grid > span { position: absolute; right: 100%; top: -10px; margin-right: 8px; color: var(--jo-sub); font-size: .76rem; white-space: nowrap; }
.hn-plot svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.hn-plot polyline { fill: none; stroke: var(--jo-blue); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.hn-dot { position: absolute; width: 8px; height: 8px; margin: 0 0 -4px -4px; border-radius: 50%; background: var(--jo-blue); }
.hn-bar { position: absolute; border-radius: 4px 4px 0 0; background: var(--jo-blue); }
.hn-month { position: absolute; top: 0; bottom: -30px; padding: 0; border: 0; background: none; color: var(--jo-sub); font: inherit; font-size: .76rem; cursor: pointer; }
.hn-month > span { position: absolute; left: 0; right: 0; bottom: 4px; overflow: hidden; }
.hn-month:hover, .hn-month:focus-visible { background: color-mix(in srgb, var(--jo-blue) 8%, transparent); }
.hn-tip { position: absolute; top: -8px; z-index: 5; max-width: 80%; padding: 8px 12px; border: 1px solid var(--jo-line); border-radius: 10px; background: var(--jo-paper); font-size: .82rem; pointer-events: none; }
.hn-months { margin: 0; padding: 0; list-style: none; font-variant-numeric: tabular-nums; }
.hn-months li { display: grid; grid-template-columns: 1fr auto 6em; gap: 12px; align-items: center; min-height: 36px; border-bottom: 1px solid var(--jo-line); }
.hn-months small { color: var(--jo-sub); text-align: right; }
@media (pointer: coarse) { .hn-currencies button, .hn-months li { min-height: 44px; } }
/* Twelve month names do not fit a phone: every second one is written; each month can still be chosen. */
@container (max-width: 520px) {
  .hn-plot { margin-left: 64px; }
  .hn-month:nth-of-type(even) > span { visibility: hidden; }
}
.hn-month-table { width: 100%; margin-top: 12px; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.hn-month-table :is(th, td) { padding: 8px; border-bottom: 1px solid var(--jo-line); text-align: right; overflow-wrap: break-word; }
.hn-month-table :is(th, td):first-child { text-align: left; font-weight: 400; }
.hn-month-table thead th, .hn-month-table tfoot :is(th, td) { font-weight: 600; }
.hn-month-table a { color: var(--jo-blue); }
@media (pointer: coarse) { .hn-month-table a { display: inline-block; min-height: 44px; line-height: 44px; } }
.hn-row { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 16px; align-items: start; }
.hn-row.single { grid-template-columns: minmax(0, 1fr); }
.hn-row > .hn-panel { min-width: 0; }
.hn-order-block { display: contents; }
.hn-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: 16px; align-items: start; }
.hn-age-bands { display: grid; gap: 2px; margin: 12px 0 4px; }
.hn-age-band { display: grid; grid-template-columns: 84px minmax(0, 1fr) minmax(0, auto); gap: 10px; align-items: center; padding: 5px 0; font-size: .86rem; font-variant-numeric: tabular-nums; }
.hn-age-band > span:first-child { color: var(--jo-sub); }
.hn-age-track { height: 12px; border-radius: 0 4px 4px 0; background: var(--jo-mist); overflow: hidden; }
.hn-age-track i { display: block; height: 100%; border-radius: 0 4px 4px 0; background: var(--jo-blue); }
.hn-age-band b { min-width: 0; font-weight: 600; text-align: right; overflow-wrap: anywhere; }
.hn-age-total { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 12px; margin-top: 8px; padding-top: 10px; border-top: 1px solid var(--jo-line); font-variant-numeric: tabular-nums; }
.hn-age-total > span { color: var(--jo-sub); font-weight: 600; }
.hn-age-total b { min-width: 0; overflow-wrap: anywhere; }
.hn-age-total-value { min-width: 0; max-width: 100%; text-align: right; }
.hn-age-total .hn-text { display: block; flex-basis: 100%; text-align: left; }
.hn-age .hn-text { margin-top: 8px; }
.hn-attention ul, .hn-top, .hn-pins { margin: 8px 0; padding: 0; list-style: none; }
.hn-attention li > :is(a, button), .hn-pins button { display: block; width: 100%; min-height: 44px; padding: 8px 0; border: 0; border-bottom: 1px solid var(--jo-line); background: none; color: var(--jo-ink); font: inherit; text-align: left; text-decoration: none; cursor: pointer; }
.hn-attention li > :is(a, button):hover b, .hn-pins button:hover { text-decoration: underline; }
.hn-attention li span { display: block; color: var(--jo-sub); font-size: .86rem; overflow-wrap: anywhere; }
.hn-why h3 { margin: 12px 0 4px; font-size: .95rem; }
.hn-why section:first-child h3 { margin-top: 0; }
.hn-why ul { margin: 4px 0; padding-left: 20px; font-variant-numeric: tabular-nums; }
.hn-why li, .hn-why p { font-size: .9rem; }
.hn-share { display: flex; height: 10px; margin: 12px 0; overflow: hidden; border-radius: 6px; background: var(--jo-line); }
.hn-share i:first-child { background: var(--jo-blue); }
.hn-share i:last-child { background: color-mix(in srgb, var(--jo-blue) 45%, var(--jo-paper)); }
.hn-rows { display: block; margin: 0; font-variant-numeric: tabular-nums; }
.hn-rows > div, .hn-top li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 12px; padding: 4px 0; }
.hn-rows dd { margin: 0; color: var(--jo-sub); }
.hn-rows dd b { color: var(--jo-ink); }
.hn-top li { flex-wrap: nowrap; }
.hn-top a { min-width: 0; color: var(--jo-blue); overflow-wrap: anywhere; }
.hn-plot polyline.paid { stroke: var(--jo-teal); stroke-dasharray: 6 4; }
.hn-plot polyline.committed { stroke: var(--jo-blue); }
.hn-dot.paid, .hn-bar.paid, .hn-swatch.paid { background: var(--jo-teal); }
.hn-key { display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 8px 0 0; color: var(--jo-sub); }
.hn-swatch { display: inline-block; width: 14px; height: 4px; margin-right: 6px; vertical-align: middle; border-radius: 2px; background: var(--jo-blue); }
.hn-month-scroll { overflow-x: auto; }
.hn-customise-group { margin: 12px 0; padding: 10px 12px; border: 1px solid var(--jo-line); border-radius: 10px; display: grid; gap: 6px; }
.hn-customise-group legend { padding: 0 4px; font-size: .9rem; font-weight: 600; }
.hn-check { display: flex; align-items: center; gap: 8px; min-height: 36px; font-size: .9rem; cursor: pointer; }
.hn-check input { width: 18px; height: 18px; accent-color: var(--jo-blue); }
.hn-customise-field { display: flex; flex-direction: column; gap: 4px; margin: 12px 0 6px; font-size: .9rem; font-weight: 600; }
.hn-customise-field select { min-height: 40px; max-width: 100%; padding: 4px 8px; border: 1px solid var(--jo-line); border-radius: 9px; background: var(--jo-paper); color: var(--jo-ink); font: inherit; font-weight: 400; }
.hn-customise-display { margin: 12px 0 6px; }
@media (pointer: coarse) { .hn-check { min-height: 44px; } .hn-customise-field select { min-height: 44px; } }
@container (max-width: 900px) { .hn-row { grid-template-columns: minmax(0, 1fr); } }
@container (max-width: 900px) {
  .hn-figures { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .hn-figure:nth-child(odd) { border-left: 0; }
  .hn-figure:nth-child(n+3) { border-top: 1px solid var(--jo-line); }
}
@container (max-width: 520px) {
  .hn-figures { grid-template-columns: minmax(0, 1fr); }
  .hn-figure { min-height: 0; border-left: 0; }
  .hn-figure:nth-child(n+2) { border-top: 1px solid var(--jo-line); }
  .filter-choices, .filter-choices .eur-choice, .filter-choices .eur-switch { width: 100%; }
  .filter-choice { flex: 1 1 140px; }
  .filter-choices .eur-switch button { flex: 1; }
}
@container (max-width: 520px) {
  .hn-month-table { font-size: .8rem; }
  .hn-month-table :is(th, td) { padding-inline: 5px; }
}
@media (pointer: coarse) { .hn-info { width: 44px; height: 44px; } .hn-link { min-height: 44px; } }
`;
