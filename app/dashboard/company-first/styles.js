// Scoped styles for the Phase 2 Company First component library.
//
// This file is the exact content design from Design/Jones-One-Company-View.html
// and Reference-exact.css, re-scoped under `.jo-cf` so the host shell, sidebar,
// header and other screens are never restyled. Colour tokens read the host
// theme tokens with reference light values as fallbacks; dark theme uses the
// host `:root[data-theme='dark']` selector. Breakpoints are container queries on
// the available content width (1120 / 850 / 590), not viewport media queries.
// Motion is restrained and disabled under prefers-reduced-motion. Render the
// stylesheet once per page (see CompanyFirstSurface) and wrap content in
// `.jo-cf`.

export default `
.jo-cf {
  container-type: inline-size;
  min-width: 0;
  max-width: 100%;
  --cf-ink: var(--ink, #132641);
  --cf-muted: var(--sub, #586b84);
  --cf-accent: var(--blue, #235eeb);
  --cf-accent-strong: #164dcf;
  --cf-line: var(--line, #e1e8f2);
  --cf-line-strong: var(--border2, #dce4f1);
  --cf-tint: var(--shade, #eef4ff);
  --cf-paper: var(--paper, #ffffff);
  --cf-canvas: var(--bg, #f4f7fb);
  --cf-head: var(--mist, #f7f9fd);
  --cf-chip: var(--mist, #edf2f8);
  --cf-inside: color-mix(in srgb, var(--cf-accent) 5%, var(--cf-paper));
  --cf-open: color-mix(in srgb, var(--cf-accent) 5%, var(--cf-paper));
  --cf-good: #08765f;
  --cf-good-bg: #e2f8f2;
  --cf-warn: #98520b;
  --cf-warn-bg: #fff2d9;
  --cf-tag: #2852a5;
  --cf-tag-bg: var(--cf-tint);
  --cf-chip-text: #526986;
  --cf-focus: var(--focus, #4ea5ff);
  --cf-shadow: 0 3px 10px #27406c04, 0 1px 2px #133e7704;
  --cf-tip: #112843;
  --cf-chart-1: #2464ef;
  --cf-chart-2: #19b9ac;
  --cf-chart-grid: #e1e9f4;
  --cf-chart-wash: #3677fb;
  --cf-notice-bg: var(--mist, #f4f7fd);
  --cf-icon-bg: var(--shade, #e2ebff);
  --cf-attention-bg: #fff2d9;
  --cf-attention-ink: #a35c0e;
  background: var(--cf-canvas);
  color: var(--cf-ink);
  font: 14px/1.45 "Segoe UI", Arial, sans-serif;
  font-variant-numeric: tabular-nums lining-nums;
  overflow-wrap: anywhere;
}
:root[data-theme='dark'] .jo-cf {
  --cf-accent-strong: #a8c4ff;
  --cf-good: #5fe0c8;
  --cf-good-bg: color-mix(in srgb, #5fe0c8 14%, #121f35);
  --cf-warn: #ffc07a;
  --cf-warn-bg: color-mix(in srgb, #ffc07a 14%, #121f35);
  --cf-tag: #b9ceff;
  --cf-tag-bg: #1c335c;
  --cf-chip-text: #aabbd5;
  --cf-tip: #071426;
  --cf-chart-1: #6f9bff;
  --cf-chart-2: #35cfc0;
  --cf-chart-grid: #2a3b57;
  --cf-chart-wash: #4f83ff;
  --cf-notice-bg: #16243c;
  --cf-icon-bg: #1c335c;
  --cf-attention-bg: #3a2a12;
  --cf-attention-ink: #ffc07a;
  --cf-shadow: 0 3px 10px #00000030, 0 1px 2px #00000024;
}
.jo-cf *, .jo-cf *::before, .jo-cf *::after { box-sizing: border-box; }
.jo-cf h1, .jo-cf h2, .jo-cf h3, .jo-cf p, .jo-cf dl, .jo-cf dd, .jo-cf dt { margin: 0; }
.jo-cf button, .jo-cf input, .jo-cf select { font: inherit; color: inherit; }
.jo-cf button { cursor: pointer; }
.jo-cf button:disabled { opacity: .5; cursor: default; }
.jo-cf :focus-visible { outline: 3px solid var(--cf-focus); outline-offset: 2px; }
.jo-cf svg { vertical-align: middle; flex-shrink: 0; }
.jo-cf .cf-ico { width: 17px; height: 17px; stroke: currentColor; stroke-width: 1.8; fill: none; stroke-linecap: round; stroke-linejoin: round; }
.jo-cf .cf-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; }

.jo-cf .cf-canvas { width: min(1430px, 94%); margin: auto; padding: 26px 0 46px; min-width: 0; }
.jo-cf h1 { font-size: 31px; letter-spacing: -1.1px; line-height: 1.2; font-weight: 700; }
.jo-cf h2 { font-size: 18px; letter-spacing: -.45px; line-height: 1.3; font-weight: 700; }
.jo-cf h3 { font-size: 15px; font-weight: 700; }
.jo-cf small, .jo-cf .cf-sub { font-size: 13px; color: var(--cf-muted); }
.jo-cf .cf-sub { margin-top: 5px; }
.jo-cf .cf-muted { color: var(--cf-muted); font-weight: 400; }

.jo-cf .cf-pair { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-width: 0; }
.jo-cf .cf-row { display: flex; align-items: center; gap: 12px; min-width: 0; }
.jo-cf .cf-wrap { flex-wrap: wrap; }
.jo-cf .cf-push { margin-left: auto; }
.jo-cf .cf-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
.jo-cf .cf-control {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  min-height: 41px; padding: 9px 13px; border: 1px solid var(--cf-line); border-radius: 9px;
  background: var(--cf-paper); color: var(--cf-ink); font-weight: 600; text-align: center;
  box-shadow: 0 2px 3px #1c365205; transition: background-color .16s ease, color .16s ease, border-color .16s ease;
}
.jo-cf .cf-control:hover:not(:disabled) { background: var(--cf-tint); color: var(--cf-accent); }
.jo-cf .cf-control.cf-primary { background: var(--cf-accent); border-color: transparent; color: #fff; }
.jo-cf .cf-control.cf-primary:hover:not(:disabled) { background: var(--cf-accent-strong); color: #fff; }
:root[data-theme='dark'] .jo-cf .cf-control.cf-primary { color: #0b1425; }
.jo-cf .cf-link { border: 0; background: transparent; color: var(--cf-accent); padding: 3px; font-size: 13px; font-weight: 600; border-radius: 6px; display: inline-flex; align-items: center; gap: 4px; }
.jo-cf .cf-link:hover { text-decoration: underline; }
.jo-cf select, .jo-cf input[type='search'], .jo-cf input[type='text'] {
  background: var(--cf-paper); border: 1px solid var(--cf-line-strong); border-radius: 9px; padding: 8px 11px; max-width: 100%;
}
.jo-cf select { min-height: 41px; cursor: pointer; }
.jo-cf select:hover { background: var(--cf-tint); color: var(--cf-accent); }
.jo-cf .cf-seg { background: var(--cf-chip); padding: 3px; border-radius: 10px; display: inline-flex; gap: 2px; max-width: 100%; }
.jo-cf .cf-seg button { border: 0; border-radius: 7px; background: transparent; color: var(--cf-muted); padding: 6px 11px; font-size: 13px; font-weight: 600; }
.jo-cf .cf-seg button.active, .jo-cf .cf-seg button[aria-pressed='true'] { background: var(--cf-paper); box-shadow: 0 1px 4px #1b3b631e; color: var(--cf-accent); }
.jo-cf .cf-badge { display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px; border-radius: 6px; font-size: 12px; font-weight: 600; white-space: nowrap; }
.jo-cf .cf-badge.cf-good { background: var(--cf-good-bg); color: var(--cf-good); }
.jo-cf .cf-badge.cf-warn { background: var(--cf-warn-bg); color: var(--cf-warn); }
.jo-cf .cf-badge.cf-tag { background: var(--cf-tag-bg); color: var(--cf-tag); }
.jo-cf .cf-num { font-size: 32px; font-weight: 700; letter-spacing: -1px; line-height: 1.3; overflow-wrap: anywhere; }
.jo-cf .cf-metric { margin: 14px 0 3px; display: flex; align-items: center; gap: 12px; flex-wrap: wrap; min-width: 0; }
.jo-cf .cf-amount { text-align: end; white-space: nowrap; font-variant-numeric: tabular-nums lining-nums; }
.jo-cf .cf-unit { display: inline-block; font-size: 12px; letter-spacing: .4px; color: var(--cf-chip-text); background: var(--cf-chip); border-radius: 5px; padding: 4px 7px; white-space: nowrap; }

/* Panels and charts */
.jo-cf .cf-panels { display: grid; grid-template-columns: minmax(0, 1.95fr) minmax(315px, 1fr); gap: 18px; margin: 22px 0 18px; min-width: 0; }
.jo-cf .cf-panel { background: var(--cf-paper); border: 1px solid var(--cf-line); border-radius: 17px; box-shadow: var(--cf-shadow); min-width: 0; }
.jo-cf .cf-pad { padding: 21px 24px; }
.jo-cf .cf-aside { display: flex; flex-direction: column; min-width: 0; }
/* AUD-73: a chart that is still loading keeps the height it will have, so what is below it does not jump. */
.jo-cf .cf-panels .cf-trend-wait { min-height: 425px; }
.jo-cf .cf-panels .cf-mix-wait { min-height: 405px; }
.jo-cf .cf-charthead { gap: 10px; flex-wrap: wrap; }
.jo-cf .cf-plot { position: relative; margin-top: 8px; min-width: 0; }
.jo-cf .cf-plot-surface { position: relative; width: 100%; height: 188px; min-width: 0; }
.jo-cf .cf-plot-svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
.jo-cf .cf-plot-svg text { fill: var(--cf-muted); font-size: 12px; }
.jo-cf .cf-grid-line { stroke: var(--cf-chart-grid); stroke-width: 1; stroke-dasharray: 4 4; }
.jo-cf .cf-zero-line { stroke: var(--cf-line-strong); stroke-width: 1; }
.jo-cf .cf-line-path { fill: none; stroke: var(--cf-chart-1); stroke-width: 3.2; stroke-linejoin: round; stroke-linecap: round; }
.jo-cf .cf-area { opacity: .16; }
.jo-cf .cf-point {
  position: absolute; transform: translate(-50%, -50%); width: 16px; height: 16px; padding: 0;
  border: 2px solid var(--cf-chart-1); border-radius: 50%; background: var(--cf-paper);
  cursor: pointer; z-index: 1;
}
.jo-cf .cf-point:hover, .jo-cf .cf-point[aria-pressed='true'], .jo-cf .cf-point:focus-visible { background: var(--cf-chart-1); box-shadow: 0 0 0 4px color-mix(in srgb, var(--cf-chart-1) 22%, transparent); z-index: 3; }
.jo-cf .cf-point.negative { border-color: var(--cf-warn); border-radius: 3px; }
.jo-cf .cf-point.negative:hover, .jo-cf .cf-point.negative[aria-pressed='true'] { background: var(--cf-warn); box-shadow: 0 0 0 4px color-mix(in srgb, var(--cf-warn) 22%, transparent); }
.jo-cf .cf-bar {
  position: absolute; padding: 0; border: 0; border-radius: 3px 3px 0 0; background: var(--cf-chart-1);
  cursor: pointer; z-index: 1; min-height: 2px;
}
.jo-cf .cf-bar:hover, .jo-cf .cf-bar[aria-pressed='true'] { background: var(--cf-accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--cf-chart-1) 30%, transparent); z-index: 3; }
.jo-cf .cf-bar.negative { border-radius: 0 0 3px 3px; background: var(--cf-warn); }
.jo-cf .cf-xlabel { position: absolute; bottom: -22px; transform: translateX(-50%); font-size: 12px; color: var(--cf-muted); white-space: nowrap; pointer-events: none; }
.jo-cf .cf-yaxis { position: absolute; left: -8px; top: 0; bottom: 26px; width: 0; pointer-events: none; }
.jo-cf .cf-ytick { position: absolute; right: calc(100% + 8px); transform: translateY(-50%); font-size: 12px; color: var(--cf-muted); white-space: nowrap; pointer-events: none; }
.jo-cf .cf-single-observation { margin-top: 8px; font-size: 12px; font-weight: 600; color: var(--cf-ink); }
.jo-cf .cf-chart-shell { padding-left: 48px; padding-bottom: 24px; min-width: 0; }
.jo-cf .cf-tip {
  position: absolute; transform: translate(-50%, -100%); background: var(--cf-tip); color: #fff;
  pointer-events: none; border-radius: 8px; padding: 8px 12px; box-shadow: 0 4px 18px #182f5226;
  font-size: 12px; line-height: 1.45; z-index: 4; width: max-content; max-width: min(240px, 78cqw);
  white-space: normal; text-align: left;
}
.jo-cf .cf-point-detail { margin-top: 8px; padding: 10px 12px; border-radius: 10px; background: var(--cf-notice-bg); font-size: 12px; line-height: 1.5; }
.jo-cf .cf-meta { font-size: 12px; line-height: 1.5; color: var(--cf-muted); margin-top: 6px; overflow-wrap: anywhere; }
.jo-cf .cf-chart-footer { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; }

/* Composition ring and legend */
.jo-cf .cf-mix { display: flex; align-items: center; gap: 8%; margin: 20px 0; min-width: 0; }
.jo-cf .cf-ring { position: relative; width: 142px; height: 142px; flex: none; }
.jo-cf .cf-ring svg { width: 100%; height: 100%; display: block; }
.jo-cf .cf-center { position: absolute; inset: 0; display: grid; place-content: center; text-align: center; }
.jo-cf .cf-center strong { font-size: 26px; letter-spacing: -.8px; line-height: 1.1; }
.jo-cf .cf-center small { font-size: 12px; }
.jo-cf .cf-legend { flex: 1; min-width: 110px; display: grid; gap: 14px; }
.jo-cf .cf-legend button { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 0; border: 0; background: none; font-weight: 700; text-align: right; width: 100%; }
.jo-cf .cf-legend-item { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-weight: 700; text-align: right; width: 100%; }
.jo-cf .cf-ring-seg-0 { stroke: var(--cf-chart-1); }
.jo-cf .cf-ring-seg-1 { stroke: var(--cf-chart-2); }
.jo-cf .cf-ring-seg-2 { stroke: var(--cf-muted); }
.jo-cf .cf-legend small { font-weight: 500; display: inline-flex; align-items: center; gap: 6px; text-align: left; }
.jo-cf .cf-dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; background: var(--cf-chart-1); flex: none; }
.jo-cf .cf-dot.cf-c2 { background: var(--cf-chart-2); }
.jo-cf .cf-dot.cf-c3 { background: var(--cf-muted); }
.jo-cf .cf-notice {
  margin-top: auto; display: flex; align-items: center; gap: 11px; background: var(--cf-notice-bg);
  border-radius: 12px; padding: 13px; text-align: left; border: 0; justify-content: flex-start; width: 100%;
  font-size: 13px; font-weight: 600;
}
.jo-cf .cf-notice small { display: block; margin-top: 3px; font-weight: 400; font-size: 12px; }
.jo-cf .cf-ic { display: grid; place-items: center; width: 35px; height: 35px; flex-shrink: 0; background: var(--cf-icon-bg); color: var(--cf-accent); border-radius: 10px; }
.jo-cf .cf-ic.attention { background: var(--cf-attention-bg); color: var(--cf-attention-ink); }
.jo-cf .cf-excluded { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--cf-line); font-size: 12px; color: var(--cf-muted); }
.jo-cf .cf-excluded ul { margin: 4px 0 0; padding-left: 18px; }

/* Ordered bucket / comparison bars */
.jo-cf .cf-bars { display: grid; gap: 6px; margin: 12px 0; }
.jo-cf .cf-barrow { display: grid; grid-template-columns: minmax(96px, 1fr) minmax(70px, 1.6fr) minmax(78px, auto); align-items: center; gap: 12px; width: 100%; padding: 8px 9px; border: 0; border-radius: 10px; background: transparent; text-align: left; min-width: 0; }
.jo-cf .cf-barrow:hover, .jo-cf .cf-barrow[aria-pressed='true'] { background: var(--cf-tint); }
.jo-cf .cf-barlabel { min-width: 0; overflow-wrap: anywhere; font-size: 13px; line-height: 1.35; }
.jo-cf .cf-bartrack { position: relative; display: block; height: 9px; border-radius: 5px; background: var(--cf-chip); overflow: hidden; }
.jo-cf .cf-barfill { display: block; height: 100%; border-radius: 5px; background: var(--cf-chart-1); }
.jo-cf .cf-barfill.negative { background: var(--cf-warn); }
.jo-cf .cf-barvalue { text-align: right; font-weight: 600; font-variant-numeric: tabular-nums lining-nums; overflow-wrap: anywhere; }

/* Filter bar */
.jo-cf .cf-filterbar { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 10px 18px; margin-top: 16px; padding: 12px 16px; border: 1px solid var(--cf-line); border-radius: 12px; background: var(--cf-paper); min-width: 0; }
.jo-cf .cf-filter-summary { display: flex; flex-wrap: wrap; gap: 4px 18px; flex: 1 1 420px; min-width: 0; }
.jo-cf .cf-filter-summary > div { display: flex; flex-wrap: wrap; align-items: baseline; gap: 5px; min-width: 0; }
.jo-cf .cf-filter-summary dt { font-size: 12px; font-weight: 600; color: var(--cf-muted); }
.jo-cf .cf-filter-summary dd { font-weight: 600; min-width: 0; overflow-wrap: anywhere; }
.jo-cf .cf-filter-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; max-width: 100%; }
.jo-cf .cf-filter-tools select { max-width: 100%; }
.jo-cf .cf-filter-help { font-size: 12px; color: var(--cf-muted); line-height: 1.45; flex-basis: 100%; }
.jo-cf .cf-warning { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 12px; border-radius: 10px; background: var(--cf-warn-bg); color: var(--cf-warn); font-size: 12px; font-weight: 600; flex-basis: 100%; }
.jo-cf .cf-warning .cf-link { color: inherit; text-decoration: underline; }
.jo-cf .cf-filter-draft { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; flex-basis: 100%; padding-top: 10px; border-top: 1px solid var(--cf-line); font-size: 13px; }
.jo-cf .cf-filter-draft .cf-actions { margin-left: auto; }
.jo-cf .cf-filter-error { color: var(--cf-warn); font-size: 12px; font-weight: 600; }

/* Company hierarchy table */
.jo-cf .cf-tablehead { padding: 19px 23px; flex-wrap: wrap; }
.jo-cf .cf-tablehead h2 { margin: 0; }
.jo-cf .cf-search { display: flex; gap: 7px; align-items: center; border: 1px solid var(--cf-line); padding: 0 10px; border-radius: 9px; color: var(--cf-muted); min-width: 0; max-width: 100%; }
.jo-cf .cf-search input { border: none; padding: 8px 0; width: 165px; max-width: 100%; background: transparent; }
.jo-cf .cf-search input:focus-visible { outline-offset: 0; }
.jo-cf .cf-scroll { overflow: auto; max-width: 100%; min-width: 0; }
.jo-cf .cf-scroll:focus-visible { outline: 3px solid var(--cf-focus); outline-offset: -3px; }
.jo-cf .cf-company-table { width: 100%; border-collapse: collapse; font-size: 14px; }
.jo-cf .cf-company-table :is(th, td) { padding: 14px 18px; border-top: 1px solid var(--cf-line); font-weight: 600; text-align: right; white-space: nowrap; }
.jo-cf .cf-company-table th { padding-block: 11px; font-size: 12px; color: var(--cf-muted); background: var(--cf-head); }
.jo-cf .cf-company-table th:first-child, .jo-cf .cf-company-table td:first-child { text-align: left; padding-left: 24px; }
.jo-cf .cf-company-table th:last-child, .jo-cf .cf-company-table td:last-child { padding-right: 24px; }
.jo-cf .cf-company-table .cf-co:hover, .jo-cf .cf-company-table .cf-co.opened { background: var(--cf-open); }
.jo-cf .cf-toggle { display: inline-flex; align-items: center; gap: 12px; background: transparent; padding: 0; border: none; font-weight: 600; text-align: left; color: var(--cf-ink); min-width: 0; }
.jo-cf .cf-toggle .cf-name { color: var(--cf-muted); font-weight: 400; text-align: left; font-size: 13px; overflow-wrap: anywhere; white-space: normal; }
.jo-cf .cf-toggle:hover .cf-code { text-decoration: underline; }
/* Flag swatches are additive presentation only. They are never selected from
   ISO, country or company code; the caller must supply explicit authorised
   metadata (flagClass) that authorisedFlagClass() accepts. */
.jo-cf .cf-flag { width: 26px; height: 18px; border: 1px solid #0001; box-shadow: 0 1px 3px #17305413; border-radius: 4px; display: inline-block; flex-shrink: 0; background: var(--cf-chip); }
.jo-cf .cf-flag.cf-flag-ae { background: linear-gradient(90deg, #ef3340 26%, transparent 26%), linear-gradient(#009b60 33%, #fff 33% 66%, #182338 66%); }
.jo-cf .cf-flag.cf-flag-be { background: linear-gradient(90deg, #191c24 33%, #ffde39 33% 66%, #e73d43 66%); }
.jo-cf .cf-flag.cf-flag-de { background: linear-gradient(#171d29 33%, #e94242 33% 66%, #ffc840 66%); }
.jo-cf .cf-flag.cf-flag-ie { background: linear-gradient(90deg, #0b9b71 33%, #fff 33% 66%, #fd903b 66%); }
.jo-cf .cf-flag.cf-flag-dk { background: linear-gradient(transparent 41%, #fff 41% 57%, transparent 57%), linear-gradient(90deg, #ce1741 30%, #fff 30% 41%, #ce1741 41%); }
.jo-cf .cf-flag.cf-flag-gb { background: linear-gradient(transparent 39%, #cf264a 39% 61%, transparent 61%), linear-gradient(90deg, transparent 42%, #cf264a 42% 58%, transparent 58%), linear-gradient(34deg, transparent 42%, #fff 42% 56%, transparent 56%), linear-gradient(-34deg, #193d84 42%, #fff 42% 56%, #193d84 56%); }
.jo-cf .cf-flag.cf-flag-bh { background: linear-gradient(90deg, #fff 29%, #d72540 29%); }
.jo-cf .cf-flag.cf-flag-pt { background: linear-gradient(90deg, #007b55 40%, #ea3949 40%); }
.jo-cf .cf-sort { border: 0; padding: 0; background: none; font-size: 12px; font-weight: 600; color: var(--cf-muted); }
.jo-cf .cf-sort:hover { color: var(--cf-accent); }
.jo-cf .cf-period { display: block; margin-top: 2px; font-size: 11px; font-weight: 400; }
.jo-cf .cf-cell-state { font-size: 12px; font-weight: 600; color: var(--cf-muted); white-space: normal; }
.jo-cf .cf-cell-state.cf-warn { color: var(--cf-warn); }
.jo-cf .cf-cell-state.cf-error { color: var(--cf-warn); }
.jo-cf .cf-cell-flag { display: inline-block; margin-left: 4px; font-size: 11px; color: var(--cf-muted); font-weight: 500; }
.jo-cf .cf-child td { padding: 0; white-space: normal; text-align: left; }
.jo-cf .cf-inside { border-left: 3px solid var(--cf-accent); padding: 17px 24px 20px 55px; background: var(--cf-inside); }
.jo-cf .cf-inside-head { flex-wrap: wrap; }
.jo-cf .cf-detail-trend { margin-top: 14px; min-width: 0; }
.jo-cf .cf-detail-trend .cf-panel { box-shadow: none; }
.jo-cf .cf-mini { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-top: 12px; }
.jo-cf .cf-mini button, .jo-cf .cf-mini .cf-mini-item { display: block; text-align: left; padding: 14px 16px; border: 1px solid var(--cf-line); border-radius: 9px; background: var(--cf-paper); font-weight: 600; min-width: 0; }
.jo-cf .cf-mini button:hover { background: var(--cf-tint); }
.jo-cf .cf-mini b { display: block; font-size: 17px; margin-top: 4px; overflow-wrap: anywhere; }
.jo-cf .cf-mini small { font-size: 12px; font-weight: 500; }
.jo-cf .cf-periods { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-top: 10px; font-size: 12px; color: var(--cf-muted); }
.jo-cf .cf-breakdown { margin-top: 12px; display: grid; gap: 6px; font-size: 13px; }
.jo-cf .cf-breakdown div { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.jo-cf .cf-breakdown b { font-variant-numeric: tabular-nums lining-nums; }
.jo-cf .cf-foot { padding: 14px 22px; border-top: 1px solid var(--cf-line); color: var(--cf-muted); font-size: 12px; }
.jo-cf .cf-empty-table { padding: 18px 23px; font-size: 13px; }

/* State primitives */
.jo-cf .cf-kpi { display: grid; gap: 6px; min-width: 0; }
.jo-cf .cf-kpi-label { font-size: 12px; font-weight: 600; color: var(--cf-muted); }
.jo-cf .cf-kpi-value { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; min-width: 0; }
.jo-cf .cf-kpi-unit { font-size: 13px; font-weight: 600; color: var(--cf-muted); overflow-wrap: anywhere; }
.jo-cf .cf-state { display: grid; gap: 6px; font-size: 13px; line-height: 1.5; color: var(--cf-muted); min-width: 0; }
.jo-cf .cf-state-ready, .jo-cf .cf-state-partial, .jo-cf .cf-state-stale { color: inherit; font-size: inherit; line-height: inherit; }
.jo-cf .cf-state-ready { gap: 0; }
.jo-cf .cf-company-table .cf-co.cf-focused { box-shadow: inset 3px 0 0 var(--cf-accent); }
.jo-cf .cf-state strong { color: var(--cf-ink); font-weight: 600; }
.jo-cf .cf-state.cf-state-error, .jo-cf .cf-state.cf-state-denied, .jo-cf .cf-state.cf-state-unsupported { color: var(--cf-warn); }
.jo-cf .cf-state.cf-box { padding: 14px 16px; border: 1px solid var(--cf-line); border-radius: 12px; background: var(--cf-paper); }
.jo-cf .cf-state small { font-size: 12px; color: var(--cf-muted); }
.jo-cf .cf-skeleton { display: block; min-height: 14px; border-radius: 6px; background: linear-gradient(90deg, var(--cf-chip) 25%, color-mix(in srgb, var(--cf-chip) 55%, var(--cf-paper)) 50%, var(--cf-chip) 75%); background-size: 200% 100%; animation: cf-shimmer 1.4s ease-in-out infinite; }
.jo-cf .cf-skeleton.cf-skeleton-metric { height: 38px; width: min(180px, 70%); }
.jo-cf .cf-skeleton.cf-skeleton-panel { height: 180px; width: 100%; }
.jo-cf .cf-skeleton.cf-skeleton-row { height: 44px; width: 100%; }
@keyframes cf-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
.jo-cf .cf-partial-note { margin-top: 8px; padding: 9px 12px; border-radius: 10px; background: var(--cf-warn-bg); color: var(--cf-warn); font-size: 12px; line-height: 1.5; }
.jo-cf .cf-reset { margin-top: 4px; }

/* Accessible data table fallback */
.jo-cf .cf-data { margin-top: 12px; font-size: 12px; min-width: 0; }
.jo-cf .cf-data summary { width: max-content; max-width: 100%; min-height: 28px; cursor: pointer; font-weight: 600; color: var(--cf-muted); }
.jo-cf .cf-data summary:hover { color: var(--cf-ink); }
.jo-cf .cf-datatable { width: 100%; border-collapse: collapse; font-size: 12px; }
.jo-cf .cf-datatable :is(th, td) { padding: 6px 8px; border-bottom: 1px solid var(--cf-line); text-align: left; white-space: nowrap; }
.jo-cf .cf-datatable thead th { color: var(--cf-muted); font-size: 11px; font-weight: 700; }
.jo-cf .cf-datatable .cf-amount { text-align: right; }
.jo-cf .cf-datatable caption { text-align: left; padding: 4px 0; color: var(--cf-muted); }

@container (max-width: 1120px) {
  .jo-cf .cf-canvas { width: 96%; }
  .jo-cf .cf-panels { grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr); }
  .jo-cf .cf-pad { padding: 18px; }
  .jo-cf .cf-num { font-size: 27px; }
  .jo-cf .cf-ring { width: 112px; height: 112px; }
  .jo-cf .cf-mix { gap: 6%; }
  .jo-cf .cf-toggle .cf-name { display: block; font-size: 12px; }
  .jo-cf .cf-company-table :is(th, td) { padding-inline: 10px; }
}
@container (max-width: 850px) {
  .jo-cf .cf-canvas { width: 93%; }
  .jo-cf .cf-panels { grid-template-columns: minmax(0, 1fr); }
  .jo-cf .cf-pad { padding: 16px; }
  .jo-cf .cf-panels .cf-trend-wait { min-height: 403px; }
  .jo-cf .cf-panels .cf-mix-wait { min-height: 347px; }
  .jo-cf .cf-mix { justify-content: center; }
  .jo-cf .cf-legend { max-width: 300px; }
  .jo-cf .cf-tablehead, .jo-cf .cf-inside-head { flex-wrap: wrap; }
  .jo-cf .cf-tablehead { padding: 16px; }
  .jo-cf .cf-inside { padding: 15px; }
  .jo-cf .cf-mini { grid-template-columns: minmax(0, 1fr); }
  .jo-cf .cf-foot { flex-wrap: wrap; }
  .jo-cf .cf-company-table thead { display: none; }
  .jo-cf .cf-company-table, .jo-cf .cf-company-table tbody, .jo-cf .cf-company-table tr, .jo-cf .cf-company-table td { display: block; }
  .jo-cf .cf-company-table tr.cf-co { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; padding: 14px 16px; border-top: 1px solid var(--cf-line); }
  .jo-cf .cf-company-table tr.cf-co td { padding: 0; text-align: left; border: 0; white-space: normal; }
  .jo-cf .cf-company-table tr.cf-co td::before { display: block; content: attr(data-label); font-size: 11px; color: var(--cf-muted); font-weight: 400; }
  .jo-cf .cf-company-table tr.cf-co td:first-child { grid-column: 1 / -1; padding-left: 0; }
  .jo-cf .cf-company-table tr.cf-co td:nth-child(2) { grid-column: 1 / -1; }
  .jo-cf .cf-company-table .cf-child td { padding: 0; }
  .jo-cf .cf-company-table td:last-child { padding-right: 0; }
  .jo-cf .cf-angle { font-size: 12px; }
}
@container (max-width: 590px) {
  .jo-cf .cf-pad { padding: 15px; }
  .jo-cf .cf-panels .cf-trend-wait { min-height: 453px; }
  .jo-cf .cf-panels .cf-mix-wait { min-height: 386px; }
  .jo-cf h1 { font-size: 26px; }
  .jo-cf h2 { font-size: 16px; }
  .jo-cf .cf-pair, .jo-cf .cf-actions, .jo-cf .cf-tablehead, .jo-cf .cf-charthead, .jo-cf .cf-filter-draft { flex-wrap: wrap; }
  .jo-cf .cf-filter-draft .cf-actions { margin-left: 0; width: 100%; }
  .jo-cf .cf-actions { gap: 6px; }
  .jo-cf .cf-control { min-height: 44px; max-width: 100%; font-size: 12px; padding: 7px 10px; }
  .jo-cf .cf-seg button { font-size: 12px; padding: 6px; }
  .jo-cf .cf-num { font-size: 25px; }
  .jo-cf .cf-metric { gap: 6px; }
  .jo-cf .cf-search input { width: 130px; }
  .jo-cf .cf-charthead { flex-wrap: wrap; }
  .jo-cf .cf-ring { width: 100px; height: 100px; }
  .jo-cf .cf-footer .cf-link, .jo-cf .cf-legend button { font-size: 13px; }
  .jo-cf .cf-mini b { font-size: 15px; }
  .jo-cf .cf-foot { padding: 13px; }
  .jo-cf .cf-plot-surface { height: 162px; }
  .jo-cf .cf-chart-shell { padding-left: 42px; }
  .jo-cf .cf-sub, .jo-cf small { font-size: 12px; }
  .jo-cf .cf-filterbar { padding: 10px 12px; gap: 8px 10px; }
  .jo-cf .cf-filter-tools { width: 100%; }
  .jo-cf .cf-filter-tools .cf-control { flex: 1 1 auto; }
  .jo-cf .cf-barrow { grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .jo-cf .cf-barvalue { text-align: left; }
  .jo-cf .cf-tip { max-width: min(210px, 82cqw); }
}
@media (prefers-reduced-motion: reduce) {
  .jo-cf *, .jo-cf *::before, .jo-cf *::after { transition: none !important; animation: none !important; scroll-behavior: auto !important; }
}
@media (forced-colors: active) {
  .jo-cf .cf-panel, .jo-cf .cf-control, .jo-cf .cf-barrow, .jo-cf .cf-mini button { border: 1px solid CanvasText; }
  .jo-cf .cf-point, .jo-cf .cf-bar, .jo-cf .cf-barfill { forced-color-adjust: none; }
  .jo-cf .cf-tip { background: Canvas; color: CanvasText; border: 1px solid CanvasText; }
}
`;
