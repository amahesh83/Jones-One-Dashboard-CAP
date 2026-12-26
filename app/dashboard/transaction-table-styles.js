// Scoped CSS for the shared TransactionTable component. Every colour comes
// from the existing light/dark design tokens in styles.css; no raw hex values
// and no vertical scroll container (the page owns the single vertical scroll;
// only a wide table scrolls horizontally inside its own box).
export const TRANSACTION_TABLE_STYLES = `
.transaction-table { margin: 8px 0 12px; color: var(--text); min-width: 0; }
.transaction-table h2 { margin: 0 0 6px; font-size: 1rem; color: var(--text); }
.txn-toolbar { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: flex-end; justify-content: space-between; margin: 6px 0; min-width: 0; }
.txn-search { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 0; flex: 1 1 320px; min-width: 0; }
.txn-search label { font-size: 12px; font-weight: 700; color: var(--muted); }
.txn-search input { flex: 1 1 180px; min-width: 120px; max-width: 360px; min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--panel-solid); color: var(--text); font: inherit; font-size: 13px; }
.txn-controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; min-width: 0; }
.txn-sort { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 700; color: var(--muted); max-width: 100%; }
.txn-sort select { max-width: 100%; min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--panel-solid); color: var(--text); font-size: 13px; }
.txn-column-picker { font-size: 12px; color: var(--text); min-width: 0; max-width: 100%; }
.txn-column-picker summary { cursor: pointer; min-height: 34px; display: inline-flex; align-items: center; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--panel-solid); color: var(--text); font-weight: 600; }
.txn-column-picker fieldset { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 4px 10px; margin: 6px 0; padding: 8px; border: 1px solid var(--border); border-radius: 8px; background: var(--panel-solid); }
.txn-column-picker legend { padding: 0 4px; color: var(--sub, var(--muted)); font-size: 12px; letter-spacing: .06em; text-transform: uppercase; }
.txn-column-option { display: flex; align-items: flex-start; gap: 6px; min-height: 28px; overflow-wrap: anywhere; }
.txn-column-option input { margin: 3px 0 0; accent-color: var(--accent); }
.txn-column-optional { color: var(--text-muted-strong); }
.txn-export-slot { display: inline-flex; flex-wrap: wrap; gap: 6px; align-items: center; min-width: 0; }
.txn-export-hint, .txn-search-note, .txn-sort-summary, .txn-count { margin: 4px 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.txn-filter-slot { margin: 6px 0; min-width: 0; }
.txn-state { margin: 10px 0; padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--panel-solid); color: var(--text); font-size: 13px; }
.txn-state p { margin: 0 0 4px; }
.txn-state p:last-child { margin-bottom: 0; }
.txn-state[data-state="unpublished"] { border-color: var(--held); background: var(--held-bg); }
.txn-state[data-state="error"] { border-color: var(--error); background: var(--error-bg); }
.txn-state-title { font-weight: 700; }
.txn-skeleton { display: grid; gap: 8px; margin: 8px 0; min-height: 96px; }
.txn-skeleton span { display: block; height: 26px; border-radius: 6px; background: var(--panel2, var(--mist)); }
.txn-table-wrap { max-width: 100%; max-height: none; overflow-x: visible; overflow-y: visible; border: 1px solid var(--border); border-radius: 10px; background: var(--panel-solid); }
.txn-table-wrap.txn-scroll-x { overflow-x: auto; overflow-y: visible; overscroll-behavior-inline: contain; }
.txn-table-wrap:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
.txn-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 13px; }
.txn-table caption { text-align: left; }
.txn-table thead th { position: sticky; top: var(--topbar-height, 64px); z-index: 2; padding: 8px 10px; border-bottom: 1px solid var(--border); background: var(--panel-solid); color: var(--text); font-size: 12px; font-weight: 700; text-align: left; white-space: nowrap; box-shadow: inset 0 -1px 0 var(--border); }
.txn-table-wrap.txn-scroll-x thead th { top: auto; }
.txn-table thead th.txn-amount { text-align: right; }
.txn-table tbody td { padding: 8px 10px; border-bottom: 1px solid var(--border); color: var(--text); vertical-align: top; overflow-wrap: anywhere; }
.txn-table tbody tr:last-child td { border-bottom: 0; }
.txn-table tbody tr:hover { background: var(--mist, var(--panel2)); }
.txn-table tbody tr[data-drillable="true"] { cursor: pointer; }
.txn-table td.txn-amount, .txn-table th.txn-amount { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums lining-nums; }
.txn-money { display: inline-flex; flex-direction: column; align-items: flex-end; gap: 1px; min-width: 0; }
.txn-money-display { white-space: nowrap; }
.txn-missing { color: var(--text-muted-strong); font-style: italic; }
.txn-sort-button { padding: 0; border: 0; background: none; color: inherit; font: inherit; text-transform: inherit; letter-spacing: inherit; cursor: pointer; }
.txn-sort-button:hover { color: var(--accent); }
.txn-sort-button:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
.txn-sort-mark { margin-left: 2px; font-size: 11px; }
.txn-drill-cell { text-align: right; white-space: nowrap; }
.txn-drill { white-space: nowrap; }
.txn-pager { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; font-size: 12px; }
.txn-page-number { font-weight: 600; color: var(--text); }
.txn-page-size { display: inline-flex; align-items: center; gap: 6px; color: var(--muted); }
.txn-page-size select { min-height: 32px; padding: 0 8px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--panel-solid); color: var(--text); font: inherit; }
@media (max-width: 680px) {
  .transaction-table .txn-table-wrap { overflow-x: auto; overflow-y: visible; overscroll-behavior-inline: contain; }
  .transaction-table .txn-table-wrap thead th { top: auto; }
  .txn-table.txn-stacked, .txn-stacked tbody, .txn-stacked tr { display: block; width: 100%; min-width: 0; }
  .txn-stacked thead { display: none; }
  .txn-stacked tbody tr { padding: 8px 0; border-bottom: 1px solid var(--border); }
  .transaction-table .txn-table-wrap table.txn-stacked tbody td { display: grid; grid-template-columns: minmax(0, 42%) minmax(0, 1fr); gap: 8px; position: static; width: 100%; min-width: 0; padding: 3px 10px; border: 0; text-align: left; white-space: normal; overflow-wrap: anywhere; }
  .transaction-table .txn-table-wrap table.txn-stacked tbody td.txn-amount { text-align: left; white-space: normal; }
  .transaction-table .txn-table-wrap table.txn-stacked tbody td .txn-money { align-items: flex-start; }
  .txn-stacked td::before { content: attr(data-label); color: var(--text-muted-strong); font-weight: 600; }
  .txn-stacked td.txn-drill-cell { display: block; text-align: left; }
  .txn-stacked td.txn-drill-cell::before { content: none; }
  .txn-stacked tbody td:empty { display: none; }
}
`;
