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
.filter-choice:focus-visible, .hn-link:focus-visible, .hn-amount:focus-visible, .hn-info:focus-visible, .hn-column:focus-visible, .hn-company:focus-visible, .hn-sort select:focus-visible { outline: 2px solid var(--jo-blue); outline-offset: 2px; }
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
.hn-column { padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: right; cursor: pointer; }
.hn-column:hover { text-decoration: underline; }
.hn-company { display: block; max-width: 100%; padding: 0; border: 0; background: none; color: var(--jo-ink); font: inherit; text-align: left; cursor: pointer; }
.hn-company b { display: block; color: var(--jo-blue); overflow-wrap: break-word; }
.hn-company small { color: var(--jo-sub); font-weight: 400; }
.hn-muted { color: var(--jo-sub); font-size: .86rem; }
.hn-table .hn-wait { margin-left: auto; }
.hn-companies .hn-text { margin-top: 10px; }
@media (pointer: coarse) { .hn-column, .hn-company, .hn-sort select { min-height: 44px; } }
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
}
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
@media (pointer: coarse) { .hn-info { width: 44px; height: 44px; } .hn-link { min-height: 44px; } }
`;
