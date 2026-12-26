// Styles for the dedicated business-area dashboards, imported by area-page.jsx.
// Scoped to `.area-page` with local Jones One design tokens so the area screens match the
// approved target palette in light and dark themes without relying on shared token names.
export default `
.area-page {
  --ap-bg: #f4f6fa;
  --ap-paper: #ffffff;
  --ap-ink: #142340;
  --ap-sub: #556680;
  --ap-line: #e1e7f0;
  --ap-mist: #f0f4fb;
  --ap-blue: #295adc;
  --ap-teal: #008472;
  --ap-amber: #b35210;
  --ap-shade: #e8efff;
  --ap-purple: #714ab2;
  --ap-shadow: 0 3px 7px #142c5104, 0 1px 2px #142c5105;
  --ap-c1: #3669ee;
  --ap-c2: #00ac94;
  --ap-c3: #9665e5;
  --ap-c4: #e48537;
  --ap-c5: #357bb0;
  display: grid;
  gap: 18px;
  min-width: 0;
  color: var(--ap-ink);
  font-family: Inter, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
  font-variant-numeric: tabular-nums;
}
:root[data-theme='dark'] .area-page {
  --ap-bg: #0b1425;
  --ap-paper: #121f35;
  --ap-ink: #f0f5ff;
  --ap-sub: #aabbd5;
  --ap-line: #293a55;
  --ap-mist: #1b2b46;
  --ap-blue: #8ab1ff;
  --ap-teal: #53dec4;
  --ap-amber: #ffb271;
  --ap-shade: #1c335c;
  --ap-purple: #b9a4f4;
}
.area-page *, .area-page *::before, .area-page *::after { box-sizing: border-box; }
.area-page h1, .area-page h2, .area-page h3, .area-page p { margin: 0; }
.area-page button, .area-page input, .area-page select { font: inherit; color: inherit; }
.area-page button { cursor: pointer; border: 0; background: none; padding: 0; }
.area-page button:disabled { opacity: .48; cursor: default; }
.area-page button:focus-visible, .area-page a:focus-visible, .area-page select:focus-visible,
.area-page summary:focus-visible, .area-page [tabindex]:focus-visible {
  outline: 3px solid #5993fa;
  outline-offset: 3px;
}
.area-head { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 16px; min-width: 0; max-width: 100%; }
.area-head > * { min-width: 0; max-width: 100%; }
.area-head h1 { font-size: clamp(1.75rem, 2.5vw, 2.15rem); line-height: 1.2; letter-spacing: -.045em; font-weight: 695; color: var(--ap-ink); overflow-wrap: anywhere; }
.area-question { margin-top: 6px; font-size: 1.02rem; line-height: 1.4; font-weight: 600; color: var(--ap-ink); }
.area-sub { margin-top: 4px; font-size: .875rem; line-height: 1.5; color: var(--ap-sub); max-width: 78ch; }
.area-scope-band {
  display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 18px;
  min-width: 0; max-width: 100%; overflow-wrap: anywhere;
  padding: 9px 13px; border-radius: 10px; background: var(--ap-shade); color: var(--ap-blue);
  font-size: .83rem; line-height: 1.5;
}
.area-scope-band > * { min-width: 0; max-width: 100%; }
.area-scope-band strong { font-weight: 650; }
.area-scope-band .area-scope-meta { color: var(--ap-sub); }
.area-scope-band .area-scope-eur { margin-left: auto; color: var(--ap-sub); font-size: .8rem; }
.area-page-note { font-size: .75rem; line-height: 1.5; color: var(--ap-sub); }
.area-panel {
  min-width: 0; padding: 21px 23px; border: 1px solid var(--ap-line);
  border-radius: 17px; background: var(--ap-paper); box-shadow: var(--ap-shadow);
}
.area-panel.fact { background: linear-gradient(140deg, var(--ap-shade), var(--ap-paper) 90%); }
.area-panel-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 14px; margin-bottom: 12px; }
.area-panel-head h2 { font-size: 1.14rem; line-height: 1.35; letter-spacing: -.025em; font-weight: 650; }
.area-panel-head h3 { font-size: 1rem; line-height: 1.35; font-weight: 650; }
.area-panel-sub { margin-top: 3px; font-size: .8rem; line-height: 1.45; color: var(--ap-sub); }
.area-panel-desc { margin: 0 0 12px; font-size: .82rem; line-height: 1.55; color: var(--ap-sub); max-width: 80ch; }
.area-cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 15px; }
.area-card {
  position: relative; min-width: 0; display: flex; flex-direction: column; align-items: stretch; gap: 8px;
  padding: 18px; border: 1px solid var(--ap-line); border-radius: 17px; background: var(--ap-paper);
  box-shadow: var(--ap-shadow); overflow: hidden;
}
.area-card-primary {
  /* No part of the card is lighter than #3265ee, so its light text keeps 4.5 to 1. */
  background: radial-gradient(ellipse at 100% 0%, #3265ee, transparent 68%), linear-gradient(125deg, #173fae, #2a5ade);
  border-color: transparent; color: #ffffff; box-shadow: 0 7px 16px #295ae525;
}
.area-card-head { display: flex; align-items: center; gap: 9px; font-size: .88rem; font-weight: 570; }
.area-card-icon {
  display: grid; place-items: center; flex: none; width: 33px; height: 33px; border-radius: 10px;
  background: color-mix(in srgb, var(--ap-blue) 12%, transparent); color: var(--ap-blue);
}
.area-card-icon svg { width: 18px; height: 18px; }
.area-card-primary .area-card-icon { background: #ffffff26; color: #ffffff; }
.area-card-big { font-size: clamp(1.55rem, 2vw, 2.1rem); line-height: 1.15; letter-spacing: -.045em; font-weight: 680; overflow-wrap: anywhere; }
.area-card-small { font-size: .8rem; line-height: 1.45; font-weight: 500; color: var(--ap-sub); }
.area-card-primary .area-card-small { color: #f0f5ff; }
.area-card-list { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; font-size: .82rem; line-height: 1.45; }
.area-card-list li { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 2px 10px; min-width: 0; }
.area-card-list b { font-weight: 700; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.area-card-list span { min-width: 0; overflow-wrap: anywhere; color: var(--ap-sub); }
.area-card-primary .area-card-list span { color: #f0f5ff; }
.area-card-link { margin-top: auto; display: inline-flex; align-items: center; gap: 5px; align-self: flex-start;
  color: var(--ap-blue); font-size: .82rem; font-weight: 650; }
.area-card-link:hover { text-decoration: underline; }
.area-card-primary .area-card-link { color: #ffffff; }
.area-card-link svg { width: 14px; height: 14px; }
.area-charts, .area-charts-grid { display: grid; grid-template-columns: minmax(0, 1.64fr) minmax(325px, 1fr); gap: 18px; align-items: start; min-width: 0; }
.area-charts.two, .area-charts-grid.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.area-charts > *, .area-charts-grid > * { min-width: 0; }
.area-chart-featured { grid-column: 1 / -1; }
.area-chart-unit { margin: 0 0 10px; font-size: .78rem; color: var(--ap-sub); overflow-wrap: anywhere; }
.area-chart-controls { display: flex; flex-wrap: wrap; gap: 6px; margin: 4px 0 8px; min-width: 0; }
.area-chart-controls .sort-control { margin: 0; }
/* AUD-82: one set of columns for the whole chart, so that every track has the same length. */
.area-chart-bars { display: grid; grid-template-columns: minmax(110px, 1fr) minmax(70px, 1.6fr) minmax(78px, auto); gap: 5px 12px; }
.area-bar-row {
  display: grid; grid-column: 1 / -1; grid-template-columns: subgrid;
  align-items: center; gap: 12px; width: 100%; padding: 8px 9px; border-radius: 10px;
  background: transparent; color: var(--ap-ink); font-size: .84rem; text-align: left;
}
a.area-bar-row { text-decoration: none; }
.area-month-group + .area-month-group { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--ap-line); }
.area-month-group summary { min-height: 32px; cursor: pointer; font-size: .8rem; font-weight: 700; overflow-wrap: anywhere; }
.area-bar-row:hover { background: var(--ap-mist); }
.area-bar-label { min-width: 0; line-height: 1.35; overflow-wrap: anywhere; }
.area-bar-track { position: relative; display: block; height: 9px; overflow: hidden; border-radius: 5px; background: var(--ap-mist); }
.area-bar-fill { display: block; height: 100%; border-radius: 5px; background: var(--ap-c1); }
.area-bar-fill.negative { background: var(--ap-amber); }
.area-bar-value { text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.area-chart-note { margin: 10px 0 0; font-size: .75rem; line-height: 1.5; color: var(--ap-sub); }
.area-footnote { margin: 12px 0 0; padding-top: 8px; border-top: 1px solid var(--ap-line);
  font-size: .75rem; line-height: 1.5; color: var(--ap-sub); overflow-wrap: anywhere; }
.area-state { margin: 8px 0 0; font-size: .8rem; line-height: 1.55; color: var(--ap-sub); overflow-wrap: anywhere; }
.area-state strong { color: var(--ap-ink); }
.area-state-error { color: #9b2318; }
:root[data-theme='dark'] .area-state-error { color: #ffb4a8; }
.area-state button, .area-mini-btn {
  margin-left: 8px; min-height: 30px; padding: 4px 11px; border: 1px solid var(--ap-line);
  border-radius: 9px; background: var(--ap-paper); color: var(--ap-ink); font-size: .76rem; font-weight: 600;
}
.area-state button:hover, .area-mini-btn:hover { border-color: var(--ap-blue); color: var(--ap-blue); }
.area-spinner { display: inline-block; width: 11px; height: 11px; margin-right: 6px; border-radius: 50%;
  border: 2px solid var(--ap-line); border-top-color: var(--ap-blue); animation: area-spin .8s linear infinite; vertical-align: -1px; }
@keyframes area-spin { to { transform: rotate(360deg); } }
/* The blue card's states: the panel colours are unreadable on it, in either theme. */
.area-card-primary .area-state, .area-card-primary .area-state strong, .area-card-primary .area-state.area-state-error { color: #ffffff; }
.area-card-primary .area-state button { border-color: #ffffff; background: #ffffff; color: #173fae; }
.area-card-primary .area-state button:hover { border-color: #ffffff; background: #e8eeff; color: #173fae; }
.area-card-primary button:focus-visible { outline-color: #ffffff; }
.area-card-primary .area-spinner { border-color: #ffffff59; border-top-color: #ffffff; }
.area-badge { display: inline-block; padding: 4px 9px; border-radius: 6px; background: var(--ap-mist);
  color: var(--ap-sub); font-size: .75rem; font-weight: 650; white-space: nowrap; }
.area-badge.good { color: color-mix(in srgb, var(--ap-teal) 78%, var(--ap-ink)); background: color-mix(in srgb, var(--ap-teal) 10%, var(--ap-paper)); }
.area-badge.warn { color: color-mix(in srgb, var(--ap-amber) 80%, var(--ap-ink)); background: color-mix(in srgb, var(--ap-amber) 10%, var(--ap-paper)); }
.area-badge.violet { color: color-mix(in srgb, var(--ap-purple) 80%, var(--ap-ink)); background: color-mix(in srgb, var(--ap-purple) 10%, var(--ap-paper)); }
.area-notice { border-style: dashed; }
.area-notice p { margin: 8px 0 0; font-size: .82rem; line-height: 1.55; color: var(--ap-sub); overflow-wrap: anywhere; }
.area-notice .area-panel-head h2 { font-size: 1rem; }
.area-notice p strong { color: var(--ap-ink); }
.area-notice .area-state { margin-top: 8px; }
.area-link-btn { display: inline-flex; align-items: center; gap: 5px; color: var(--ap-blue); font-size: .82rem; font-weight: 650; text-align: left; }
.area-link-btn:hover { text-decoration: underline; }
.area-link-btn svg { width: 14px; height: 14px; }
.area-text-link { color: var(--ap-blue); font-size: .82rem; font-weight: 650; display: inline-flex; align-items: center; gap: 4px; }
.area-text-link:hover { text-decoration: underline; }
.area-text-link svg { width: 14px; height: 14px; }
.area-stat-list { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; }
.area-stat-row { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 14px;
  padding: 9px 0; border-bottom: 1px solid var(--ap-line); font-size: .82rem; line-height: 1.45; }
.area-stat-row:last-child { border-bottom: 0; }
.area-stat-label { min-width: 0; color: var(--ap-sub); overflow-wrap: anywhere; }
.area-stat-value { font-weight: 650; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; text-align: right; }
.area-stat-group + .area-stat-group { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--ap-line); }
.area-stat-group-title { margin: 0 0 4px; font-size: .75rem; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--ap-sub); }
.area-how { margin-top: 10px; font-size: .75rem; line-height: 1.5; color: var(--ap-sub); }
.area-how summary { cursor: pointer; font-weight: 650; color: var(--ap-blue); width: fit-content; }
.area-how p { margin: 6px 0 0; }
.area-chips { display: flex; flex-wrap: wrap; gap: 7px; margin: 0 0 12px; }
.area-chip { padding: 6px 12px; border: 1px solid var(--ap-line); border-radius: 10px; background: var(--ap-paper);
  color: var(--ap-ink); font-size: .8rem; font-weight: 600; white-space: nowrap; }
.area-chip:hover { border-color: var(--ap-blue); }
.area-chip[aria-pressed='true'], .area-chip.picked { border-color: var(--ap-blue); background: var(--ap-shade); color: var(--ap-blue); }
.area-seg { display: inline-flex; align-items: center; gap: 3px; padding: 4px; border-radius: 10px; background: var(--ap-mist); }
.area-seg button { padding: 5px 11px; border-radius: 7px; color: var(--ap-sub); font-size: .78rem; font-weight: 550; white-space: nowrap; }
.area-seg button[aria-pressed='true'] { background: var(--ap-paper); color: var(--ap-blue); box-shadow: 0 1px 4px #152b5118; }
.area-columns { display: flex; align-items: stretch; gap: 8px; overflow-x: auto; padding: 8px 2px 2px; min-width: 0; }
.area-column { flex: 1 1 68px; min-width: min-content; display: flex; flex-direction: column; align-items: center; gap: 5px;
  padding: 6px 4px 8px; border-radius: 10px; text-align: center; }
.area-column:hover { background: var(--ap-mist); }
.area-column-plot { order: 1; display: flex; align-items: flex-end; justify-content: center; width: 100%; height: 138px; }
.area-column-plot i { display: block; width: min(44px, 72%); min-height: 2px; border-radius: 5px 5px 0 0;
  background: linear-gradient(#4380fa, #3165df); }
.area-column.negative .area-column-plot i { background: var(--ap-amber); }
.area-column-value { order: 2; font-size: .76rem; font-weight: 650; font-variant-numeric: tabular-nums; white-space: nowrap; }
.area-column-label { order: 3; font-size: .75rem; color: var(--ap-sub); white-space: nowrap; }
.area-column-gap { flex: 1 1 0; min-width: 68px; display: flex; align-items: center; justify-content: center;
  height: 178px; margin-top: 6px; padding: 8px; border: 1px dashed var(--ap-line); border-radius: 10px;
  font-size: .75rem; line-height: 1.4; color: var(--ap-sub); text-align: center; }
.area-select { min-height: 36px; padding: 0 30px 0 11px; border: 1px solid var(--ap-line); border-radius: 10px;
  background: var(--ap-paper); color: var(--ap-ink); font-size: .82rem; font-weight: 550; max-width: 100%; }
.area-origin-band { display: flex; overflow: hidden; margin: 6px 0 10px; border-radius: 12px; height: 29px; gap: 2px; background: var(--ap-mist); }
.area-origin-segment { height: 100%; min-width: 0; border-radius: 0; display: block; }
.area-origin-segment:hover { filter: brightness(1.09); }
.area-origin-segment.s0 { background: var(--ap-c1); }
.area-origin-segment.s1 { background: var(--ap-c2); }
.area-origin-segment.s2 { background: var(--ap-c4); }
.area-origin-segment.s3 { background: var(--ap-c3); }
.area-origin-group { padding: 10px 0; border-bottom: 1px solid var(--ap-line); }
.area-origin-group:last-child { border-bottom: 0; }
.area-origin-group-title { margin: 0 0 2px; font-size: .78rem; font-weight: 650; color: var(--ap-ink); overflow-wrap: anywhere; }
.area-legend { display: grid; gap: 2px; }
.area-legend-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 9px; width: 100%; padding: 7px 8px;
  border-radius: 9px; text-align: left; font-size: .8rem; color: var(--ap-ink); }
.area-legend-row:hover { background: var(--ap-mist); }
.area-dot { width: 9px; height: 9px; border-radius: 50%; flex: none; display: inline-block; }
.area-legend-row span:nth-child(2) { min-width: 0; overflow-wrap: anywhere; }
.area-legend-row b { margin-left: auto; font-variant-numeric: tabular-nums; font-weight: 650; overflow-wrap: anywhere; }
.area-legend-row small { width: 100%; padding-left: 18px; font-size: .75rem; color: var(--ap-sub); overflow-wrap: anywhere; }
.area-table-wrap { max-width: 100%; min-width: 0; overflow-x: auto; overscroll-behavior-inline: contain; }
.area-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--ap-blue) 60%, transparent); outline-offset: 2px; }
.area-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: .78rem; }
.area-table th, .area-table td { padding: 7px 9px; border-bottom: 1px solid var(--ap-line); text-align: left; vertical-align: top; white-space: nowrap; }
.area-table thead th { position: sticky; top: 0; z-index: 1; background: var(--ap-mist); color: var(--ap-sub); font-size: .75rem; font-weight: 700; }
.area-table tbody th { font-weight: 650; }
.area-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.area-table tr:last-child td, .area-table tr:last-child th { border-bottom: 0; }
.area-ageing-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.area-ageing-note { margin: 0 0 8px; font-size: .75rem; line-height: 1.5; color: var(--ap-sub); }
.area-supporting h3 { margin: 0 0 8px; font-size: 1rem; }
.area-supporting-row { display: grid; gap: 8px; }
.area-supporting-row + .area-supporting-row { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--ap-line); }
.area-supporting-row-label { margin: 0; font-size: .75rem; font-weight: 700; color: var(--ap-sub); overflow-wrap: anywhere; }
.area-supporting-metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 140px), 1fr)); gap: 8px; margin: 0; }
.area-supporting-metrics > div { min-width: 0; padding: 11px; border: 1px solid var(--ap-line); border-radius: 12px; }
.area-supporting-metrics dt { font-size: .75rem; line-height: 1.4; color: var(--ap-sub); }
.area-supporting-metrics dd { margin: 3px 0 0; font-size: 1rem; font-weight: 750; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.area-figure-bare.area-figure-bare { padding: 12px 0 0; border: 0; border-top: 1px solid var(--ap-line); border-radius: 0; background: transparent; box-shadow: none; }
.area-stack { display: grid; gap: 18px; align-content: start; min-width: 0; }
.area-origin-list { min-width: 0; }
.area-section-links { margin: 8px 0 0; }
.area-figure-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr)); gap: 18px; }
.area-figure { min-width: 0; }
.area-figure-label { display: block; font-size: .75rem; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; color: var(--ap-sub); }
.area-figure-values { display: grid; gap: 8px; margin-top: 8px; }
.area-figure-item { min-width: 0; }
.area-figure-amount { display: inline-flex; align-items: baseline; gap: 5px; flex-wrap: wrap; font-size: 1.45rem; font-weight: 680; letter-spacing: -.03em; font-variant-numeric: tabular-nums; }
.area-figure-amount .area-figure-unit { font-size: .75rem; font-weight: 650; letter-spacing: .04em; color: var(--ap-sub); }
.area-figure-item-label { display: block; margin-top: 2px; font-size: .76rem; line-height: 1.4; color: var(--ap-sub); overflow-wrap: anywhere; }
.area-trend { min-width: 0; }
.area-trend-chart { position: relative; margin: 14px 6px 6px; height: 190px; }
.area-trend-grid line { stroke: var(--ap-line); stroke-dasharray: 4 4; }
.area-trend-axis { position: absolute; inset: 0; pointer-events: none; }
.area-trend-svg { display: block; width: 100%; height: 100%; overflow: visible; }
.area-trend-svg rect.negative, .area-trend-svg circle.negative { fill: var(--ap-amber); }
.area-trend-svg polyline.negative { stroke: var(--ap-amber); }
.area-trend-labels { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); margin: 0 6px 8px; }
.area-trend-label { min-width: 0; padding: 5px 0; border-radius: 8px; font-size: .75rem; color: var(--ap-sub); text-align: center; font-variant-numeric: tabular-nums; }
.area-trend-label:hover { background: var(--ap-mist); color: var(--ap-ink); }
.area-trend-gap { padding: 5px 0; color: var(--ap-sub); font-size: .75rem; text-align: center; }
.area-report-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 24px; }
.area-report-row { display: flex; align-items: center; gap: 4px; min-width: 0; border-bottom: 1px solid var(--ap-line); }
.area-report-open { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; gap: 10px; padding: 12px 4px; text-align: left; color: var(--ap-ink); }
.area-report-open:hover { color: var(--ap-blue); }
.area-report-copy { flex: 1 1 auto; min-width: 0; display: grid; gap: 3px; }
.area-report-copy strong { font-size: .86rem; font-weight: 650; overflow-wrap: anywhere; }
.area-report-copy small { font-size: .75rem; line-height: 1.4; color: var(--ap-sub); overflow-wrap: anywhere; }
.area-report-open > svg { width: 16px; height: 16px; flex: none; color: var(--ap-sub); }
.area-report-icon { display: grid; place-items: center; flex: none; width: 30px; height: 30px; border-radius: 9px; background: var(--ap-mist); color: var(--ap-blue); }
.area-report-icon svg { width: 17px; height: 17px; }
.area-star { flex: none; display: grid; place-items: center; width: 34px; height: 34px; border-radius: 9px; color: var(--ap-sub); }
.area-star:hover { background: var(--ap-mist); color: var(--ap-amber); }
.area-star svg { width: 17px; height: 17px; fill: none; }
.area-star.starred { color: var(--ap-amber); }
.area-star.starred svg { fill: #ffbc57; stroke: var(--ap-amber); }
.area-coming-later { margin-top: 12px; padding-top: 8px; border-top: 1px solid var(--ap-line); }
.area-coming-later summary { cursor: pointer; font-size: .8rem; font-weight: 650; color: var(--ap-sub); }
.area-coming-later summary:hover { color: var(--ap-blue); }
.area-coming-later .area-report-grid { grid-template-columns: minmax(0, 1fr); margin-top: 4px; }
.area-coming-later .area-report-open { align-items: flex-start; }
.area-coming-later .area-badge { margin-top: 2px; }
.area-coverage-list { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; }
.area-coverage-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; padding: 9px 0; border-bottom: 1px solid var(--ap-line); font-size: .78rem; line-height: 1.5; }
.area-coverage-row:last-child { border-bottom: 0; }
.area-coverage-source { font-weight: 650; color: var(--ap-ink); overflow-wrap: anywhere; }
.area-coverage-detail { color: var(--ap-sub); overflow-wrap: anywhere; }
.area-unavailable-list { display: grid; gap: 12px; }
.area-unavailable-item { padding: 12px 14px; border: 1px dashed var(--ap-line); border-radius: 12px; background: var(--ap-paper); }
.area-unavailable-item h3 { margin: 0; font-size: .9rem; font-weight: 650; }
.area-unavailable-item p { margin: 6px 0 0; font-size: .78rem; line-height: 1.5; color: var(--ap-sub); overflow-wrap: anywhere; }
.area-unavailable-item p strong { color: var(--ap-ink); }
.area-scope-notice { padding: 18px 20px; border: 1px solid var(--ap-line); border-radius: 17px; background: var(--ap-paper); font-size: .85rem; line-height: 1.5; }
.area-needs-line { margin: 0; font-size: .84rem; line-height: 1.55; color: var(--ap-sub); }
.area-needs-count { display: inline-block; font-size: 1.3rem; font-weight: 700; color: var(--ap-ink); font-variant-numeric: tabular-nums; }
.area-drawer.area-drawer {
  margin: 0 0 0 auto; padding: 0; width: min(620px, 98vw); max-width: min(620px, 98vw);
  height: 100dvh; max-height: 100dvh; border: 0; border-radius: 20px 0 0 20px;
  background: var(--ap-paper, #ffffff); color: var(--ap-ink, #142340);
  box-shadow: 0 25px 90px #081f4c44;
}
.area-drawer[open] { display: flex; flex-direction: column; }
.area-drawer::backdrop { background: #07183266; }
.area-drawer-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 18px 22px; border-bottom: 1px solid var(--ap-line, #e1e7f0); flex: none; }
.area-drawer-head h2 { font-size: 1.08rem; line-height: 1.3; letter-spacing: -.02em; }
.area-drawer-body { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 18px 22px; display: grid; gap: 14px; align-content: start; }
.area-drawer-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 14px 22px; border-top: 1px solid var(--ap-line, #e1e7f0); flex: none; }
.area-drawer-close { display: grid; place-items: center; width: 35px; height: 35px; border: 1px solid var(--ap-line, #e1e7f0); border-radius: 10px; background: var(--ap-paper, #fff); color: inherit; }
.area-drawer-close svg { width: 16px; height: 16px; }
.area-drawer-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px 14px; margin: 0; }
.area-drawer-facts dt { font-size: .75rem; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--ap-sub, #556680); }
.area-drawer-facts dd { margin: 2px 0 0; font-size: .82rem; overflow-wrap: anywhere; }
.area-drawer h3 { font-size: .92rem; font-weight: 650; }
.area-primary-btn { display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 0 14px;
  border-radius: 10px; background: #285ae2; color: #ffffff; font-size: .8rem; font-weight: 650; }
.area-primary-btn:hover { background: #194aca; }
.area-primary-btn svg { width: 14px; height: 14px; }
.area-pager { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; font-size: .78rem; color: var(--ap-sub); }
.area-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
@media (max-width: 1030px) {
  .area-cards { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .area-charts, .area-charts-grid, .area-charts.two, .area-charts-grid.two { grid-template-columns: minmax(0, 1fr); }
  .area-report-grid { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 825px) {
  .area-scope-band .area-scope-eur { margin-left: 0; }
}
@media (max-width: 630px) {
  .area-cards { grid-template-columns: minmax(0, 1fr); }
  .area-card { padding: 14px; }
  .area-chart-bars { grid-template-columns: minmax(84px, 1fr) minmax(48px, 1fr) minmax(64px, auto); column-gap: 8px; }
  .area-bar-row { gap: 8px; font-size: .78rem; }
  .area-panel { padding: 16px; }
}
@media (max-width: 420px) {
  .area-chart-bars { grid-template-columns: minmax(0, 1fr) minmax(44px, auto); }
  .area-bar-track { grid-column: 1 / -1; grid-row: 2; }
}
@media (prefers-reduced-motion: reduce) {
  .area-page *, .area-page *::before, .area-page *::after { animation: none !important; transition: none !important; }
}
/* Company First surface inside the existing shell: no double canvas padding,
   no second page background, and the same vertical rhythm as the area screen. */
.area-page > .jo-cf.area-cf { background: transparent; min-width: 0; }
.area-page .jo-cf.area-cf .cf-canvas {
  width: 100%; padding: 0; margin: 0; display: grid; gap: 18px; min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
.area-page .jo-cf.area-cf .cf-canvas > * { min-width: 0; max-width: 100%; }
.area-page .jo-cf.area-cf .cf-panel { min-width: 0; }
.area-eur { min-width: 0; max-width: 100%; }
.area-page .jo-cf.area-cf .cf-badge { white-space: normal; }
.area-applied-meta { color: var(--ap-sub); }
.area-partial-warning {
  padding: 9px 13px; border-radius: 10px; border: 1px solid color-mix(in srgb, var(--ap-amber) 32%, var(--ap-line));
  background: color-mix(in srgb, var(--ap-amber) 8%, var(--ap-paper)); color: var(--ap-ink);
  font-size: .82rem; line-height: 1.5;
}
.area-partial-warning .area-text-link { color: var(--ap-blue); font-weight: 650; }
.area-subhead { margin: 14px 0 8px; font-size: .9rem; font-weight: 650; color: var(--ap-ink); }
.area-allocation-block + .area-allocation-block { margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--ap-line); }
.area-allocation-block h3 { margin: 0 0 8px; font-size: .9rem; font-weight: 650; color: var(--ap-ink); }
.area-money, .area-count { font-variant-numeric: tabular-nums; }
.area-missing { color: var(--ap-sub); }
`;
