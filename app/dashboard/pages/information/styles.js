export default `
.information-page { min-width: 0; color: var(--text); }
.information-page > p { max-width: 900px; color: var(--text-muted-strong); font-size: 13px; line-height: 1.55; }
.information-page .information-eyebrow { margin-bottom: 5px; color: var(--accent); font-size: 12px; font-weight: 750; letter-spacing: .1em; }
.information-page .information-question { margin: 0 0 6px; font-size: 1.14rem; letter-spacing: -.025em; }
.information-page .information-intro { margin-top: 0; font-size: 14px; }
.information-page .information-synthetic { color: var(--text); font-weight: 650; }
.information-index { position: sticky; top: 72px; z-index: 3; margin-bottom: 12px; padding: 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); }
.information-search { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 10px; }
.information-search label { font-size: 13px; font-weight: 650; }
.information-search input { flex: 1 1 180px; min-width: 0; min-height: 38px; padding: 6px 10px; border: 1px solid var(--line-strong); border-radius: 7px; background: var(--surface); color: var(--text); font: inherit; font-size: 13px; }
.information-index-list { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 0; padding: 0; list-style: none; }
.information-index-list button { min-height: 32px; padding: 5px 11px; border: 1px solid var(--line-strong); border-radius: 999px; background: var(--surface-soft); color: var(--text); cursor: pointer; font: inherit; font-size: 12px; font-weight: 650; white-space: nowrap; }
.information-index-list button:hover { border-color: var(--accent); }
.information-example summary { min-height: 44px; padding-block: 12px; cursor: pointer; }
.information-measure { scroll-margin-top: 180px; }
.information-measure h3:focus { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 3px; }
.information-section { margin: 14px 0; padding: 18px; }
.information-section h2 { margin: 0 0 12px; font-size: 17px; }
.information-section h3 { margin: 12px 0 6px; font-size: 14px; }
.information-section p { color: var(--text-muted-strong); font-size: 13px; line-height: 1.55; }
.information-measures, .information-examples { display: grid; gap: 12px; }
.information-measure, .information-example { min-width: 0; padding: 14px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); }
.information-measure-title { display: flex; align-items: baseline; flex-wrap: wrap; gap: 8px; }
.information-measure-title h3, .information-example h3 { margin: 0; font-size: 15px; }
.information-measure-title code { color: var(--text-muted-strong); font-size: 12px; }
.information-measure .information-status { color: var(--text); font-weight: 650; }
.information-tooltip { padding-left: 10px; border-left: 3px solid var(--accent); }
.information-asof { display: flex; flex-wrap: wrap; gap: 8px 20px; margin: 12px 0 0; }
.information-asof div { min-width: 125px; }
.information-asof dt { color: var(--text-muted-strong); font-size: 12px; }
.information-asof dd { margin: 2px 0 0; font-size: 12px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.information-example .information-synthetic { color: var(--text); font-weight: 650; }
.information-table-wrap { max-width: 100%; min-width: 0; margin: 10px 0; overflow-x: auto; contain: paint; position: relative; border: 1px solid var(--line); border-radius: 8px; }
.information-table-wrap:focus-visible, .information-error button:focus-visible, .information-search input:focus-visible, .information-index-list button:focus-visible, .information-example summary:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 3px; }
.information-table-wrap table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 12px; }
.information-table-wrap caption { padding: 7px 9px; color: var(--text-muted-strong); text-align: left; }
.information-table-wrap th, .information-table-wrap td { padding: 8px 9px; border-top: 1px solid var(--line); text-align: left; vertical-align: top; white-space: nowrap; }
.information-table-wrap thead th { background: var(--surface-soft); color: var(--text-muted-strong); font-size: 12px; }
.information-table-wrap tbody th { font-weight: 650; }
.information-example-note { font-size: 12px !important; }
.information-error { color: var(--error-text) !important; }
.information-error button { min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 7px; background: var(--surface); color: var(--text); cursor: pointer; font: inherit; font-weight: 650; }
@media (max-width: 679px) { .information-index { top: 68px; }.information-index-list { flex-wrap: nowrap; overflow-x: auto; padding-bottom: 4px; }.information-measure { scroll-margin-top: 200px; } }
@media (max-width: 520px) { .information-section { padding: 13px 11px; }.information-measure, .information-example { padding: 11px; } }
`;
