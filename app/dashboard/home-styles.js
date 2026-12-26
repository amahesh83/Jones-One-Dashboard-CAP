// Jones One target styles for the Overview and Compare companies screens.
// Geometry, wording scale and tokens follow Jones-One-Target.html; token
// fallbacks keep the screen usable in the isolated worktree shell. All selectors
// are scoped to .home/.compare-page so the shared shell is never restyled here.
export default `
.home, .compare-page {
  --jo-paper: var(--paper, var(--panel-solid, #ffffff));
  --jo-ink: var(--ink, var(--text, #142340));
  /* Page-local AA: mix the muted token toward ink so small supporting text
     passes 4.5:1 on canvas, mist and shade in both themes. */
  --jo-sub: color-mix(in srgb, var(--sub, var(--muted, #556680)) 80%, var(--ink, var(--text, #142340)));
  --jo-line: var(--line, var(--border, #e1e7f0));
  --jo-mist: var(--mist, var(--bg2, #f0f4fb));
  --jo-blue: var(--blue, var(--accent, #295adc));
  --jo-teal: var(--teal, var(--good, #008472));
  --jo-amber: var(--amber, var(--warn, #b35210));
  --jo-shade: var(--shade, var(--accent-soft, #e8efff));
  --jo-bg: var(--bg, #f4f6fa);
  --jo-shadow: var(--shadow, 0 3px 7px #142c5104, 0 1px 2px #142c5105);
  --jo-focus: var(--focus, #5993fa);
  color: var(--jo-ink);
  font-size: .9rem;
  min-width: 0;
  max-width: 100%;
}
.home .jo-muted, .compare-page .jo-muted, .jo-muted { color: var(--jo-sub, var(--sub, #556680)); font-size: .875rem; line-height: 1.45; margin: 0; }
.jo-meta { font-size: .8rem; color: var(--jo-sub, var(--sub, #556680)); margin: 4px 0 0; overflow-wrap: anywhere; }
.jo-note { font-size: .82rem; color: var(--jo-sub, var(--sub, #556680)); line-height: 1.5; margin: 6px 0 0; }
.jo-space { margin-top: 16px; }
.jo-between { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; min-width: 0; }
.jo-actions { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; min-width: 0; }
.jo-field { border-bottom: 1px solid var(--jo-line); padding: 13px 0; display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; overflow-wrap: anywhere; }
.jo-field:last-child { border-bottom: 0; }
.jo-field h3 { margin: 0 0 4px; font-size: 1rem; }
.jo-ico { width: 19px; height: 19px; stroke: currentColor; stroke-width: 1.75; fill: none; stroke-linecap: round; stroke-linejoin: round; flex: none; }
.jo-title { display: flex; align-items: flex-end; justify-content: space-between; gap: 14px; flex-wrap: wrap; margin-bottom: 12px; }
.jo-title h1 { margin: 0; font-size: clamp(1.75rem, 2.5vw, 2.15rem); line-height: 1.2; letter-spacing: -.045em; font-weight: 695; }
.jo-title p { margin-top: 5px; }
.jo-panel { background: var(--jo-paper); border-radius: 17px; border: 1px solid var(--jo-line); box-shadow: var(--jo-shadow); padding: 21px 23px; min-width: 0; }
.jo-panel h2 { margin: 0; font-size: 1.14rem; line-height: 1.35; letter-spacing: -.025em; font-weight: 690; }
.jo-panel h3 { margin: 0; font-size: 1rem; font-weight: 650; }
.jo-panel-head { margin-bottom: 12px; }
.jo-panel-head p { margin-top: 4px; }
.jo-tablebox { padding: 0; overflow: hidden; }
.jo-pad { padding: 20px 23px 15px; }
.jo-subbar { border-top: 1px solid var(--jo-line); padding: 14px 22px; }
.jo-panel-foot { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--jo-line); }
.jo-stack { display: grid; gap: 18px; min-width: 0; grid-template-columns: minmax(0, 1fr); margin-top: 14px; }
.jo-stack-tight { display: grid; gap: 18px; min-width: 0; grid-template-columns: minmax(0, 1fr); }
.jo-finance, .jo-details, .jo-details-body, .jo-measure-detail, .jo-supplier-classes, .jo-queue, .jo-charts > * { min-width: 0; max-width: 100%; }
.jo-details-body { grid-template-columns: minmax(0, 1fr); }
.jo-btn, .jo-icbtn {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  min-height: 41px; height: 41px; padding: 0 14px; border: 1px solid var(--jo-line);
  border-radius: 10px; background: var(--jo-paper); color: var(--jo-ink);
  box-shadow: var(--jo-shadow); cursor: pointer; font: inherit; font-size: .9rem;
  font-weight: 560; white-space: nowrap; text-decoration: none;
}
.jo-icbtn { width: 39px; height: 39px; min-height: 39px; padding: 0; flex: none; }
.jo-btn:hover, .jo-icbtn:hover { background: var(--jo-mist); color: var(--jo-blue); }
.jo-btn.primary { background: #285ae2; border-color: #285ae2; color: #fff; }
.jo-btn.primary:hover { background: #194aca; color: #fff; }
.jo-textbtn { display: inline-flex; align-items: center; gap: 6px; color: var(--jo-blue); font: inherit; font-size: .86rem; font-weight: 600; cursor: pointer; background: none; border: 0; padding: 4px 2px; border-radius: 7px; }
.jo-textbtn:hover { text-decoration: underline; }
.jo-linkish { color: var(--jo-blue); font: inherit; font-weight: 600; background: none; border: 0; padding: 0 2px; cursor: pointer; text-decoration: underline; }
.jo-btn:focus-visible, .jo-icbtn:focus-visible, .jo-textbtn:focus-visible, .jo-linkish:focus-visible,
.jo-seg button:focus-visible, .jo-card:focus-visible, .jo-moneycard:focus-visible, .jo-rank:focus-visible,
.jo-identity-btn:focus-visible, .jo-cellbtn:focus-visible, .jo-sortbtn:focus-visible, .jo-area:focus-visible,
.jo-chip:focus-visible, .jo-ghit button:focus-visible, .jo-item:focus-visible, .jo-order-actions button:focus-visible {
  outline: 3px solid var(--jo-focus); outline-offset: 2px;
}
.jo-seg { display: flex; align-items: center; gap: 3px; background: var(--jo-mist); padding: 4px; border-radius: 10px; max-width: 100%; overflow: auto; }
.jo-seg button { border: 0; border-radius: 7px; padding: 5px 11px; font: inherit; font-size: .84rem; font-weight: 560; color: var(--jo-sub); background: transparent; white-space: nowrap; cursor: pointer; }
.jo-seg button.active { background: var(--jo-paper); color: var(--jo-blue); box-shadow: 0 1px 4px #152b5118; }
.jo-chips { display: flex; gap: 6px; flex-wrap: wrap; margin: 8px 0; }
.jo-chip { display: inline-flex; align-items: center; gap: 6px; background: var(--jo-mist); padding: 5px 10px; color: var(--jo-sub); font: inherit; font-weight: 550; font-size: .81rem; border-radius: 7px; border: 0; width: fit-content; }
.jo-chip.active { color: color-mix(in srgb, var(--jo-blue) 75%, var(--jo-ink)); background: var(--jo-shade); }
.jo-chip-removable { cursor: pointer; margin-top: 10px; background: var(--jo-shade); color: var(--jo-blue); }
.jo-tag { display: inline-block; padding: 4px 9px; border-radius: 6px; color: var(--jo-sub); background: var(--jo-mist); font-size: .8rem; font-weight: 600; white-space: nowrap; border: 0; font-family: inherit; }
.jo-tag.good { color: color-mix(in srgb, var(--jo-teal) 78%, var(--jo-ink)); background: color-mix(in srgb, var(--jo-teal) 8%, var(--jo-paper)); }
.jo-tag.warn { color: color-mix(in srgb, var(--jo-amber) 78%, var(--jo-ink)); background: color-mix(in srgb, var(--jo-amber) 8%, var(--jo-paper)); }
.jo-cellbtn { cursor: pointer; }
.jo-cellbtn:hover { text-decoration: underline; }
.jo-tag small { font-size: .75rem; font-weight: 500; padding-left: 2px; }
.jo-dot { width: 9px; height: 9px; border-radius: 50%; display: inline-block; background: var(--c, #3b69ef); flex: none; }
.jo-dotlabel { display: inline-flex; align-items: center; gap: 7px; font-size: .84rem; color: var(--jo-sub); }
.jo-legend { display: flex; gap: 18px; flex-wrap: wrap; margin-top: 8px; }
.jo-subcontrols { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 8px; }
.jo-state { margin: 8px 0; font-size: .82rem; line-height: 1.5; color: var(--jo-sub); }
.jo-state.jo-error { color: var(--jo-amber); }
.jo-state.jo-empty { padding: 16px 4px; }
.jo-error-notices { display: grid; gap: 8px; margin: 10px 0; }
.jo-source-error { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 10px 12px; border: 1px solid color-mix(in srgb, var(--jo-amber) 35%, var(--jo-line)); border-radius: 10px; background: color-mix(in srgb, var(--jo-amber) 7%, var(--jo-paper)); color: var(--jo-ink); font-size: .82rem; line-height: 1.5; }
.jo-source-error .jo-btn { min-height: 34px; height: 34px; padding: 0 11px; font-size: .82rem; }

/* Scope band */
.jo-scopeband { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; border-radius: 10px; padding: 9px 13px; background: var(--jo-shade); color: var(--jo-blue); margin: 10px 0 0; }
.jo-scopeband-main, .jo-scopeband-side { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; min-width: 0; }
.jo-scopeband-btn { display: inline-flex; align-items: center; gap: 6px; color: inherit; font: inherit; font-size: .83rem; font-weight: 600; background: none; border: 0; padding: 2px; border-radius: 6px; cursor: pointer; text-align: left; }
.jo-scopeband-btn:hover { text-decoration: underline; }
.jo-scopeband-btn .jo-ico { width: 16px; height: 16px; }
.jo-scopeband-meta { font-size: .8rem; color: var(--jo-sub); }
.jo-scopeband-note { font-size: .78rem; color: var(--jo-sub); overflow-wrap: anywhere; }

/* Indicator cards */
.jo-cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 15px; }
.jo-card { position: relative; overflow: hidden; text-align: left; padding: 18px; display: flex; flex-direction: column; align-items: stretch; gap: 8px; background: var(--jo-paper); color: var(--jo-ink); border: 1px solid var(--jo-line); border-radius: 17px; box-shadow: var(--jo-shadow); cursor: pointer; font: inherit; min-width: 0; transition: transform .2s, box-shadow .2s; }
.jo-card:hover { transform: translateY(-3px); box-shadow: 0 9px 24px #19326412; }
.jo-card:first-child { background: radial-gradient(ellipse at 100% 0%, #548aff, transparent 68%), linear-gradient(125deg, #1a4bd2, #3265ee); color: #fff; border-color: transparent; box-shadow: 0 7px 16px #295ae525; }
.jo-card:first-child .jo-card-label, .jo-card:first-child small, .jo-card:first-child .jo-icwell { color: #fff; }
.jo-card:first-child .jo-icwell { background: #ffffff26; }
.jo-card-row { display: flex; align-items: center; gap: 9px; font-weight: 570; font-size: .88rem; min-width: 0; }
.jo-card-label { min-width: 0; overflow-wrap: anywhere; }
.jo-icwell { display: grid; place-items: center; border-radius: 10px; background: color-mix(in srgb, #3669ee 12%, transparent); color: #3669ee; width: 33px; height: 33px; flex: none; }
.jo-card-arrow { margin-left: auto; width: 16px; height: 16px; opacity: .62; }
.jo-big { font-size: clamp(1.55rem, 2vw, 2.1rem); line-height: 1.15; letter-spacing: -.045em; font-weight: 680; overflow-wrap: anywhere; }
.jo-card small { font-size: .8rem; font-weight: 500; line-height: 1.35; overflow-wrap: anywhere; }

/* Business activity chart */
.jo-charts { display: grid; grid-template-columns: minmax(0, 1.64fr) minmax(325px, 1fr); gap: 18px; align-items: stretch; }
.jo-charts > * { min-width: 0; }
.jo-gframe { position: relative; margin: 25px 5px 42px 42px; height: clamp(150px, 12vw, 212px); }
.jo-gframe > span.jo-gtick { position: absolute; right: calc(100% + 9px); transform: translateY(-50%); font-size: .75rem; color: var(--jo-sub); white-space: nowrap; }
.jo-gframe > svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.jo-gridline { stroke: var(--jo-line); stroke-dasharray: 4 4; stroke-width: 1; }
.jo-zeroline { stroke: var(--jo-sub); stroke-width: 1; opacity: .7; }
.jo-line { stroke: #3669ee; stroke-width: 3.2; }
.jo-dotpoint { fill: var(--jo-paper); stroke: #3669ee; stroke-width: 2.5; }
.jo-bar { fill: #3669ee; }
.jo-ghit { display: flex; position: absolute; inset: 0; }
.jo-ghit button, .jo-ghit-gap { flex: 1; min-width: 0; position: relative; border: 0; border-radius: 5px; background: transparent; padding: 0; cursor: pointer; color: inherit; font: inherit; }
.jo-ghit-gap { cursor: default; }
.jo-ghit button:hover, .jo-ghit button:focus-visible { background: #709aff16; }
.jo-ghit em { position: absolute; top: calc(100% + 8px); left: 50%; transform: translateX(-50%); font-style: normal; font-size: .76rem; line-height: 1.25; text-align: center; color: var(--jo-sub); white-space: nowrap; }
.jo-ghit em small { display: block; font-size: inherit; }
.jo-ghit button > .jo-tooltip { display: none; position: absolute; z-index: 2; bottom: 53%; left: 50%; transform: translateX(-50%); background: #112849; color: #fff; font-size: .77rem; font-weight: 500; line-height: 1.6; border-radius: 10px; padding: 10px 12px; width: max-content; max-width: 240px; text-align: left; box-shadow: 0 4px 15px #0e274433; pointer-events: none; }
.jo-ghit button:hover > .jo-tooltip, .jo-ghit button:focus-visible > .jo-tooltip { display: block; }
.jo-ghit button:nth-child(-n+2) > .jo-tooltip { left: 0; transform: none; }
.jo-ghit button:nth-last-child(-n+2) > .jo-tooltip { left: auto; right: 0; transform: none; }

/* Needs attention */
.jo-queue > .jo-between { margin-bottom: 10px; }
.jo-taskline { border-bottom: 1px solid var(--jo-line); }
.jo-taskline:last-child { border-bottom: 0; }
.jo-item { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; padding: 18px 4px; border: 0; border-radius: 11px; background: transparent; color: var(--jo-ink); cursor: pointer; font: inherit; }
.jo-item:hover { background: var(--jo-mist); }
.jo-taskbadge { width: 36px; height: 36px; display: grid; place-items: center; color: var(--tone, #3669ee); border-radius: 12px; flex: none; background: color-mix(in srgb, var(--tone, #3669ee) 12%, var(--jo-paper)); }
.jo-tasktext { min-width: 0; }
.jo-tasktext strong { display: block; font-weight: 600; overflow-wrap: anywhere; }
.jo-tasktext small { display: block; font-size: .78rem; font-weight: 400; color: var(--jo-sub); line-height: 1.4; }
.jo-item > b { margin-left: auto; white-space: nowrap; font-variant-numeric: tabular-nums; }
.jo-item > b small { font-weight: 500; color: var(--jo-sub); font-size: .75rem; }
.jo-item .jo-ico:last-child { width: 16px; height: 16px; margin-left: 0; }

/* Financials */
.jo-moneytabs { display: flex; gap: 6px; overflow: auto; padding: 8px 0 0; scrollbar-width: thin; margin-top: 9px; }
.jo-moneytabs button { border: 1px solid var(--jo-line); padding: 7px 12px; border-radius: 10px; background: var(--jo-paper); color: var(--jo-ink); white-space: nowrap; font: inherit; cursor: pointer; }
.jo-moneytabs button small { font-size: .77rem; padding-left: 3px; color: var(--jo-sub); }
.jo-moneytabs button:hover, .jo-moneytabs button.picked { border-color: var(--jo-blue); background: var(--jo-shade); color: var(--jo-blue); }
.jo-moneycards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; margin-top: 16px; }
.jo-moneycard { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; justify-content: center; background: var(--jo-bg); border: 1px solid var(--jo-line); padding: 16px; border-radius: 13px; text-align: left; color: var(--jo-ink); font: inherit; cursor: pointer; min-width: 0; }
.jo-moneycard > b { font-size: clamp(1.07rem, 1.65vw, 1.56rem); letter-spacing: -.025em; overflow-wrap: anywhere; max-width: 100%; font-weight: 680; }
.jo-moneycard small { font-size: .8rem; color: var(--jo-sub); line-height: 1.4; overflow-wrap: anywhere; }
.jo-moneycard small.jo-period { color: var(--jo-ink); font-weight: 600; }
.jo-company-table small.jo-period { display: block; margin-top: 2px; font-size: .75rem; font-weight: 400; color: var(--jo-sub); }
.jo-company-table td small.jo-period { white-space: normal; max-width: 10rem; margin-left: auto; }
.jo-company-table td small.jo-period > span { white-space: nowrap; }
.jo-moneycard:hover, .jo-moneycard.picked { border-color: var(--jo-blue); background: var(--jo-shade); }
.jo-coverage-list { list-style: none; margin: 12px 0 0; padding: 0; display: grid; gap: 4px; font-size: .8rem; color: var(--jo-sub); }
.jo-coverage-list strong { color: var(--jo-ink); font-weight: 600; }
.jo-bars { display: grid; gap: 6px; }
.jo-rank { display: grid; grid-template-columns: minmax(140px, 1fr) minmax(80px, 2fr) 80px; gap: 12px; align-items: center; width: 100%; padding: 10px; border-radius: 10px; text-align: right; border: 0; background: transparent; color: var(--jo-ink); font: inherit; cursor: pointer; min-width: 0; }
.jo-rank:hover { background: var(--jo-mist); }
.jo-rank-label { text-align: left; overflow-wrap: anywhere; font-size: .86rem; }
.jo-rank b { font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.jo-bar { height: 8px; border-radius: 4px; display: block; background: var(--jo-mist); overflow: hidden; flex: 1; }
.jo-rank .jo-bar { height: 13px; }
.jo-bar i { display: block; height: 100%; background: var(--c, var(--jo-blue)); border-radius: 4px; animation: jo-fill .45s ease-out; transform-origin: left; }
.jo-ranked-list { display: grid; gap: 4px; }
.jo-rank-row { grid-template-columns: 28px minmax(140px, 1.2fr) minmax(80px, 2fr) 80px; text-align: left; }
.jo-rank-position { display: inline-grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: var(--jo-shade); color: var(--jo-blue); font-size: .78rem; font-variant-numeric: tabular-nums; }
.jo-unavailable-list { list-style: none; margin: 10px 0 0; padding: 0; display: grid; gap: 6px; }
.jo-unavailable-list li { padding: 8px 0; border-bottom: 1px solid var(--jo-line); }

/* Tables */
.jo-table-wrap { position: relative; width: 100%; max-width: 100%; min-width: 0; overflow-x: auto; overscroll-behavior-inline: contain; }
.jo-tablebox .jo-table-wrap { max-height: 555px; overflow: auto; }
.jo-table-wrap:focus-visible { outline: 3px solid var(--jo-focus); outline-offset: 2px; }
.jo-table { width: 100%; border-collapse: separate; border-spacing: 0; text-align: right; white-space: nowrap; font-size: .88rem; }
.jo-table th, .jo-table td { padding: 13px 15px; border-bottom: 1px solid var(--jo-line); }
.jo-table thead th { font-size: .8rem; font-weight: 560; color: var(--jo-sub); background: var(--jo-mist); position: sticky; top: 0; z-index: 2; }
.jo-table th:first-child, .jo-table td:first-child { padding-left: 22px; text-align: left; position: sticky; left: 0; background: var(--jo-paper); z-index: 1; }
.jo-table thead th:first-child { background: var(--jo-mist); z-index: 3; }
.jo-table th:last-child, .jo-table td:last-child { padding-right: 22px; }
.jo-table tbody tr:last-child td, .jo-table tbody tr:last-child th { border-bottom: 0; }
.jo-table tbody tr:hover td, .jo-table tbody tr:hover th:first-child { background: color-mix(in srgb, var(--jo-mist) 55%, var(--jo-paper)); }
.jo-table td { font-variant-numeric: tabular-nums; }
.jo-right { text-align: right; font-variant-numeric: tabular-nums; }
.jo-mini th, .jo-mini td { padding: 8px 10px; font-size: .8rem; }
.jo-mini th:first-child, .jo-mini td:first-child { padding-left: 10px; }
.jo-sortbtn { background: none; border: 0; padding: 0; color: inherit; font: inherit; font-weight: 560; cursor: pointer; white-space: nowrap; }
.jo-sortbtn:hover { color: var(--jo-blue); text-decoration: underline; }
.jo-company { display: flex; align-items: center; gap: 10px; text-align: left; line-height: 1.2; min-width: 0; }
.jo-badge { width: 34px; height: 34px; display: grid; place-items: center; border-radius: 10px; background: color-mix(in srgb, #3669ee 8%, var(--jo-paper)); font-size: .75rem; color: color-mix(in srgb, #3669ee 70%, var(--jo-ink)); font-weight: 720; flex: none; }
.jo-company-text { min-width: 0; }
.jo-company-name { display: block; font-weight: 570; overflow-wrap: anywhere; }
.jo-company small { display: block; font-size: .76rem; margin-top: 4px; font-weight: 450; color: var(--jo-sub); }
.jo-identity-btn { display: inline-flex; background: none; border: 0; padding: 0; color: inherit; font: inherit; cursor: pointer; text-align: left; border-radius: 8px; }
.jo-identity-btn:hover .jo-company-name { color: var(--jo-blue); text-decoration: underline; }
.jo-panel-head h2 { margin: 0; }
.jo-finance .jo-panel-head { align-items: flex-start; }
.jo-details { border-top: 1px solid var(--jo-line); padding-top: 12px; }
.jo-details summary { cursor: pointer; font-weight: 600; color: var(--jo-sub); min-height: 28px; display: flex; align-items: center; }
.jo-details summary:hover { color: var(--jo-blue); }
.jo-details > p { margin: 8px 0 0; max-width: 860px; color: var(--jo-sub); font-size: .82rem; line-height: 1.5; }
.jo-details-body { display: grid; gap: 14px; margin-top: 10px; }
.jo-measure-detail { padding-top: 10px; border-top: 1px solid var(--jo-line); }
.jo-measure-detail h3 { margin: 0; }
.jo-supplier-classes { border-top: 1px solid var(--jo-line); padding-top: 12px; }
.jo-donut-wrap { display: grid; grid-template-columns: 150px minmax(0, 1fr); gap: 12px; align-items: start; margin-top: 10px; }
.jo-donut { width: 150px; height: 150px; }
.jo-legend-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.jo-legend-list button { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 8px; align-items: center; width: 100%; padding: 6px 8px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: inherit; font: inherit; font-size: .8rem; text-align: left; cursor: pointer; }
.jo-legend-list button:hover { border-color: var(--jo-blue); background: var(--jo-mist); }
.jo-single-identity { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 0 14px; flex-wrap: wrap; }
.jo-figure-line { margin: 6px 0 0; font-weight: 650; overflow-wrap: anywhere; }
.jo-figure-list { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 4px; font-size: .83rem; }
.jo-figure-list li { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; }

/* Areas and footer */
.jo-areas { margin-top: 12px; }
.jo-areas h3 { font-size: .95rem; margin-bottom: 8px; }
.jo-area-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }
.jo-area { display: flex; flex-direction: column; align-items: flex-start; text-align: left; cursor: pointer; font: inherit; padding: 14px; background: var(--jo-mist); color: var(--jo-ink); border: 1px solid var(--jo-line); border-radius: 12px; min-width: 0; }
.jo-area:hover { border-color: var(--jo-blue); background: var(--jo-shade); }
.jo-area-name { display: block; font-size: .95rem; font-weight: 680; margin-bottom: 4px; }
.jo-area-blurb { display: block; color: var(--jo-sub); font-size: .78rem; line-height: 1.45; }
.jo-area-open { display: block; margin-top: 8px; color: var(--jo-blue); font-size: .8rem; font-weight: 650; }
.jo-footer { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px 18px; margin-top: 18px; padding-top: 10px; border-top: 1px solid var(--jo-line); color: var(--jo-sub); font-size: .78rem; }

/* Dialogs and drawers */
.jo-dialog { padding: 0; border: 0; border-radius: 20px; background: var(--jo-paper, var(--panel-solid, #fff)); color: var(--jo-ink, var(--text, #142340)); width: min(520px, 94vw); max-width: 94vw; max-height: 92dvh; box-shadow: 0 25px 90px #081f4c44; overflow: hidden; }
.jo-dialog[open] { display: flex; flex-direction: column; animation: jo-pop .2s ease-out; }
.jo-dialog::backdrop { background: #07183266; backdrop-filter: blur(4px); }
.jo-dialog-wide { width: min(780px, 96vw); }
.jo-drawer { margin: 0 0 0 auto; width: min(620px, 98vw); max-width: 98vw; height: 100dvh; max-height: 100dvh; border-radius: 20px 0 0 20px; }
.jo-dialog-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 19px 22px; border-bottom: 1px solid var(--jo-line, var(--border, #e1e7f0)); flex: none; }
.jo-dialog-head h2 { margin: 0; font-size: 1.14rem; letter-spacing: -.025em; }
.jo-dialog-body { overflow: auto; padding: 19px 22px; min-height: 0; flex: 1; }
.jo-dialog-foot { display: flex; justify-content: flex-end; align-items: center; gap: 8px; flex-wrap: wrap; padding: 19px 22px; border-top: 1px solid var(--jo-line, var(--border, #e1e7f0)); flex: none; }
.jo-dialog-buttons { display: inline-flex; gap: 8px; margin-left: auto; }
.jo-order-list { list-style: none; display: grid; gap: 6px; margin: 12px 0; padding: 0; }
.jo-order-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 10px; border: 1px solid var(--jo-line, var(--border, #e1e7f0)); border-radius: 10px; background: var(--jo-mist, var(--bg2, #f0f4fb)); }
.jo-order-name { display: inline-flex; align-items: center; gap: 10px; font-size: .82rem; font-weight: 650; }
.jo-order-num { display: inline-grid; place-items: center; width: 22px; height: 22px; flex: 0 0 22px; border-radius: 50%; background: var(--jo-shade, var(--accent-soft, #e8efff)); color: var(--jo-blue, var(--accent, #295adc)); font-size: .78rem; font-variant-numeric: tabular-nums; }
.jo-order-actions { display: inline-flex; gap: 6px; }
.jo-order-actions button { display: inline-grid; place-items: center; min-width: 44px; min-height: 40px; padding: 0 10px; border: 1px solid var(--jo-line, var(--border, #e1e7f0)); border-radius: 8px; background: var(--jo-paper, var(--panel-solid, #fff)); color: var(--jo-ink, var(--text, #142340)); cursor: pointer; font-size: 14px; font-weight: 700; }
.jo-order-actions button:hover:not(:disabled) { border-color: var(--jo-blue, var(--accent, #295adc)); background: var(--jo-shade, var(--accent-soft, #e8efff)); }
.jo-order-actions button:disabled { opacity: .45; cursor: not-allowed; }
.jo-dialog-status { margin: 0 0 6px; min-height: 1.5em; color: var(--jo-sub, var(--sub, #556680)); font-size: .82rem; line-height: 1.5; }

@keyframes jo-fill { from { transform: scaleX(0); } }
@keyframes jo-pop { from { transform: translateY(5px); } }

@media (max-width: 1220px) {
  .jo-card { padding: 15px; }
  .jo-card .jo-icwell { width: 29px; height: 29px; }
  .jo-charts { grid-template-columns: minmax(0, 1.5fr) minmax(300px, 1fr); }
  .jo-moneycard { padding: 12px; }
  .jo-big { font-size: 1.5rem; }
}
@media (max-width: 1030px) {
  .jo-charts { grid-template-columns: minmax(0, 1fr); }
  .jo-cards { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .jo-moneycard > b { font-size: 1rem; }
}
@media (max-width: 825px) {
  .jo-title { align-items: flex-start; }
  .jo-stack { gap: 14px; }
  .jo-charts { gap: 13px; }
  .jo-scopeband .jo-scopeband-meta { font-size: .75rem; }
  .jo-ghit em { font-size: .75rem; }
}
@media (max-width: 700px) {
  .jo-rank { grid-template-columns: 1.7fr 1fr 64px; gap: 7px; padding-inline: 0; }
  .jo-rank-row { grid-template-columns: 24px minmax(70px, 1.4fr) minmax(50px, 1fr) 48px; }
  .jo-company .jo-badge { display: none; }
  .jo-seg button { padding-inline: 8px; }
}
@media (max-width: 630px) {
  .jo-moneycards { grid-template-columns: 1fr; gap: 8px; }
  .jo-moneycard { display: grid; grid-template-columns: 1fr minmax(0, 1.25fr); gap: 4px; }
  .jo-moneycard > b { text-align: right; }
  .jo-moneycard small { grid-column: 1 / -1; }
  .jo-big { font-size: 1.35rem; }
  .jo-card { padding: 13px 10px; gap: 6px; }
  .jo-card-row { font-size: .81rem; gap: 5px; }
  .jo-card .jo-icwell { width: 24px; height: 24px; }
  .jo-card small { font-size: .75rem; }
  .jo-gframe { margin-left: 30px; }
  .jo-gframe > span.jo-gtick { font-size: .75rem; }
  .jo-scopeband { padding: 9px; }
  .jo-scopeband-actions .jo-meta, .jo-scopeband-main .jo-scopeband-meta { display: none; }
  .jo-scopeband-btn { font-size: .78rem; }
  .jo-title .jo-actions { width: 100%; }
  .jo-panel:not(.jo-tablebox), .jo-pad { padding: 16px; }
  .jo-dialog-head, .jo-dialog-body, .jo-dialog-foot { padding: 15px; }
  .jo-donut-wrap { grid-template-columns: 1fr; }
  .jo-donut { margin: 0 auto; }
  .jo-table th, .jo-table td { padding: 9px 10px; font-size: .8rem; }
  .jo-table th:first-child, .jo-table td:first-child { padding-left: 10px; }
  .jo-rank b { font-size: .82rem; }
  .jo-ghit em { font-size: .75rem; }
}
@media (max-width: 430px) {
  .jo-cards { gap: 9px; }
  .jo-card { padding: 12px 9px; }
  .jo-big { font-size: 1.25rem; }
  .jo-title h1 { font-size: 1.75rem; }
  .jo-rank { grid-template-columns: 1.3fr .8fr 54px; gap: 6px; }
  .jo-rank-position { display: none; }
  .jo-rank-row { grid-template-columns: minmax(60px, 1.3fr) minmax(40px, .8fr) 46px; }
  .jo-company-name { font-size: .8rem; }
  .jo-company small { font-size: .75rem; }
  .jo-scopeband { flex-direction: column; align-items: stretch; }
}
@media (prefers-reduced-motion: reduce) {
  .home *, .compare-page *, .jo-dialog, .jo-dialog * { animation: none !important; transition: none !important; scroll-behavior: auto !important; }
  .jo-card:hover { transform: none !important; }
}
@media (forced-colors: active) {
  .jo-card, .jo-panel, .jo-dialog, .jo-moneycard { border: 1px solid CanvasText; }
  .jo-btn, .jo-icbtn, .jo-seg button, .jo-chip { border: 1px solid ButtonText; }
  .jo-tag { border: 1px solid CanvasText; }
  .jo-gframe svg { forced-color-adjust: none; }
}

/* Company First Home integration (lane F). Scoped to .home .home-cf; the
   company-first library stylesheet supplies the reference tokens, panel
   geometry and container queries. */
.home .jo-cf.home-cf {
  margin-top: 14px;
  background: transparent;
  width: 100%;
  min-width: 0;
}
.home .jo-cf.home-cf .cf-canvas { width: 100%; padding: 0; }
.home .home-cf .cf-filterbar { margin-top: 0; }
.home .home-cf .cf-panels { margin: 14px 0 18px; }
.home-cf-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 14px;
  margin-top: 12px;
  min-width: 0;
}
.home-cf-focus-select {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--cf-muted, #586b84);
  max-width: 100%;
  min-width: 0;
}
.home-cf-focus-select select { min-width: 0; max-width: 100%; }
.home-cf-scoping { font-size: 13px; font-weight: 600; color: var(--cf-ink, #132641); }
.home .home-cf .cf-plot { padding-left: 44px; }
.home .home-cf .cf-charthead h2 { font-size: 18px; }
.home-cf .cf-periods.home-cf-sources { display: grid; gap: 5px; }
.home-cf .home-cf-source { font-size: 12px; line-height: 1.5; color: var(--cf-muted, #586b84); overflow-wrap: anywhere; }
.home-cf .home-cf-source strong { color: var(--cf-ink, #132641); }
.home-cf .cf-detail-trend .cf-panel { padding: 0; border: 0; background: transparent; box-shadow: none; }
.home-cf .cf-detail-trend .cf-charthead h2 { font-size: 15px; }
.home-cf .cf-detail-trend .cf-plot-surface { height: 150px; }
.home-cf .cf-detail-trend .cf-plot { padding-left: 40px; }
.home-cf-month-list { list-style: none; margin: 12px 0 0; padding: 0; display: grid; gap: 8px; }
.home-cf-month-list li { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding-bottom: 8px; border-bottom: 1px solid var(--cf-line, #e1e8f2); font-size: 13px; }
.home-cf-month-list b { font-variant-numeric: tabular-nums lining-nums; text-align: right; overflow-wrap: anywhere; }
.home-cf .jo-dialog .cf-link { color: var(--cf-accent, #235eeb); font-weight: 600; text-decoration: none; }
.home-cf .jo-dialog .cf-link:hover { text-decoration: underline; }
.home .old-home-notice { margin: 0 0 14px; padding: 10px 14px; border: 1px solid color-mix(in srgb, var(--jo-blue) 28%, var(--jo-line)); border-radius: 10px; background: var(--jo-shade); color: var(--jo-ink); font-size: .875rem; line-height: 1.5; }
.home .old-home-notice p { margin: 0; }
.home .old-home-notice a { color: var(--jo-blue); font-weight: 650; }
@container (max-width: 590px) {
  .home .home-cf .cf-plot { padding-left: 40px; }
  .home-cf-controls { gap: 8px; }
  .home-cf .cf-detail-trend .cf-plot { padding-left: 36px; }
}
@container (max-width: 850px) {
  .home-cf .cf-company-table tr.cf-co { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .home-cf .cf-company-table tr.cf-co td { min-width: 0; }
  .home-cf .cf-company-table tr.cf-co .cf-badge { white-space: normal; overflow-wrap: anywhere; }
}
`;
