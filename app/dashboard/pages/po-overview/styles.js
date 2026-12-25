export default `
.po-overview { min-width: 0; }
.po-overview-applied-scope { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 22px; margin: 0 0 14px; padding: 11px 14px; }
.po-overview-applied-scope p { margin: 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.po-overview-applied-scope strong { color: var(--text); font-weight: 700; }
.po-overview-applied-scope .po-overview-synthetic { color: var(--text); font-weight: 600; }
@media (max-width: 520px) { .po-overview-applied-scope { align-items: flex-start; flex-direction: column; gap: 4px; padding: 10px 12px; } }
.report-frame-headline { flex-wrap: wrap; align-items: flex-start; }
.po-overview-headline-note { font-size: 12px; color: var(--muted); max-width: 240px; }
.po-overview-headline-figure.active { outline: 2px solid var(--accent); outline-offset: 4px; border-radius: 4px; }
.po-overview-slice-note, .po-overview-exports-note { color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.po-overview-slice-note { margin: 0; }
.po-overview-export-section h3 { margin: 0; color: var(--text); font-size: 15px; }
button.po-count-chart-slice { display: grid; grid-template-columns: minmax(48px, auto) auto; gap: 3px 8px; align-items: center; grid-column: 1 / -1; background: none; border: 0; padding: 0; width: 100%; font: inherit; color: inherit; text-align: left; cursor: pointer; }
button.po-count-chart-slice:hover { text-decoration: underline; }
button.po-count-chart-slice:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 3px; border-radius: 4px; }
.po-overview-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.po-overview-card, .po-overview-unavailable, .po-overview-section { min-width: 0; padding: 15px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); box-shadow: var(--shadow); }
.po-overview-card, .po-overview-section { margin-bottom: 14px; }
.po-overview-grid .po-overview-card, .po-overview-remaining-cards .po-overview-card, .po-overview-rows-grid .po-overview-card, .po-overview-rows-grid .po-overview-section { margin-bottom: 0; }
.po-overview-card-head h2, .po-overview-unavailable h2, .po-overview-section-head h2 { margin: 0; color: var(--text); font-size: 18px; }
.po-overview-card-head h3 { margin: 0; color: var(--text); font-size: 16px; }
.po-overview-card-head p, .po-overview-section-head p, .po-overview-status, .po-overview-hint, .po-overview-version { color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.po-overview-card-head p, .po-overview-section-head p { margin: 4px 0 0; }
.po-overview-card-head .po-overview-asof { margin-top: 6px; color: var(--text); font-size: 12px; font-weight: 650; }
.po-overview-preview { margin: 8px 0 2px; padding: 9px 10px; border-left: 3px solid var(--accent); background: var(--surface-soft); color: var(--text); font-size: 12px; line-height: 1.5; }
.po-overview-details { margin-top: 10px; border-top: 1px solid var(--line); padding-top: 10px; }
.po-overview-details summary { width: fit-content; color: var(--accent); cursor: pointer; font-size: 12px; font-weight: 650; }
.po-overview-details summary:focus-visible, .po-overview-table-wrap:focus-visible, .po-overview-link:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 3px; border-radius: 4px; }
.po-overview-details h3 { color: var(--text); font-size: 14px; }
.po-overview-calc-list { margin: 6px 0 0; padding-left: 18px; }
.po-overview-calc-list li { margin: 4px 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.po-overview-link-card .po-overview-details { margin-bottom: 10px; }
.po-overview-link { display: inline-block; margin-top: 8px; color: color-mix(in srgb, var(--accent2) 70%, var(--text)); font-size: 12px; font-weight: 700; text-decoration: underline; }
.po-overview-link:hover { color: var(--text); }
.po-overview-link-note { margin: 8px 0 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.po-overview-empty { margin: 8px 0; padding: 8px 10px; border-left: 3px solid var(--accent); background: var(--surface-soft); color: var(--text); font-size: 12px; line-height: 1.5; }
.po-overview-section-head p.po-overview-hint { margin-top: 6px; }
.po-overview-remaining-cards { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); gap: 14px; margin-top: 12px; align-items: start; }
.po-overview-remaining-cards .po-overview-card { background: var(--surface-soft); box-shadow: none; }
.po-overview-rows-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.po-overview-rows-grid > .po-overview-section { grid-column: 1 / -1; }
.po-overview-rows-grid .po-overview-remaining-cards { margin-top: 0; }
.po-overview-upcoming { display: inline-block; padding: 2px 7px; border: 1px solid var(--line-strong); border-radius: 999px; background: var(--surface-soft); color: var(--text-muted-strong); font-size: 12px; font-weight: 700; }
.po-frontdoor-answer { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; flex: 1 1 100%; min-width: 0; }
.po-frontdoor-answer .txt { display: grid; gap: 4px; min-width: 0; }
.po-frontdoor-answer-item { min-width: 0; padding: 10px 12px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface-soft); color: var(--text); }
.po-frontdoor-answer-note { color: var(--text); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.po-frontdoor-values { display: grid; gap: 6px; margin: 2px 0; padding: 0; list-style: none; min-width: 0; }
.po-frontdoor-values li { display: grid; gap: 1px; min-width: 0; }
.po-frontdoor-values .big { font-size: 20px; font-weight: 750; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.po-frontdoor-answer-item .cap { overflow-wrap: anywhere; }
.po-count-chart { margin: 12px 0; padding: 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-soft); color: var(--text); }
.po-count-chart figcaption { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: baseline; font-size: 13px; }
.po-count-chart figcaption span, .po-count-chart .po-overview-hint { color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.po-count-chart-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.po-count-chart-measure { min-width: 0; }
.po-count-chart-measure h3 { margin: 8px 0; color: var(--text); font-size: 13px; }
.po-count-chart-measure ol { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.po-count-chart-measure li { display: grid; grid-template-columns: minmax(48px, auto) auto; gap: 3px 8px; align-items: center; font-size: 12px; }
.po-count-chart-company { font-weight: 650; }
.po-count-chart-value { color: var(--text-muted-strong); text-align: right; font-variant-numeric: tabular-nums; }
.po-count-chart-track { grid-column: 1 / -1; display: block; height: 8px; overflow: hidden; border-radius: 5px; background: var(--line); }
.po-count-chart-track span { display: block; height: 100%; border-radius: inherit; background: var(--accent); }
.po-overview-table-wrap { max-width: 100%; min-width: 0; margin: 10px 0; overflow-x: visible; }
.po-overview-table { width: max-content; min-width: 100%; border-collapse: collapse; color: var(--text); font-size: 12px; }
.po-overview-table th, .po-overview-table td { padding: 8px 9px; border-bottom: 1px solid var(--line); text-align: left; white-space: nowrap; }
.po-overview-table th { color: var(--text-muted-strong); font-size: 12px; }
.po-overview-number { text-align: right !important; font-variant-numeric: tabular-nums; }
.po-overview-rows-table th, .po-overview-rows-table td { white-space: nowrap; }
.po-overview-rows-table td.amount { text-align: right; font-variant-numeric: tabular-nums; }
.po-overview-more, .po-overview-exports button, .po-overview-error button { min-height: 36px; padding: 0 12px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 12px; font-weight: 600; }
.po-overview-more:hover, .po-overview-exports button:hover, .po-overview-error button:hover { border-color: var(--accent); }
.po-overview-exports { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 12px; }
.po-overview-export-kind { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; color: var(--text-muted-strong); font-size: 12px; }
.po-overview-error { color: var(--error-text); font-size: 12px; line-height: 1.5; }
.po-overview-unavailable { margin-top: 14px; }
.po-overview-unavailable p, .po-overview-unavailable li { color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.po-overview-unavailable ul { display: flex; flex-wrap: wrap; gap: 8px 24px; margin: 8px 0 0; padding-left: 18px; }
@media (max-width: 760px) {
  .po-overview-grid, .po-frontdoor-answer, .po-overview-remaining-cards, .po-overview-rows-grid { grid-template-columns: 1fr; }
}
@media (max-width: 480px) { .po-count-chart-grid { grid-template-columns: 1fr; } }
@media (max-width: 380px) { .po-overview-card, .po-overview-unavailable, .po-overview-section { padding: 11px 9px; } }
@media (max-width: 680px) {
  .po-overview-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; }
}
@media (max-width: 1100px) { .po-overview-table-wrap { overflow-x: auto; overscroll-behavior-inline: contain; } }
.po-overview-age-tools { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; margin: 8px 0; }
.po-overview-age-sort { display: flex; flex-wrap: wrap; min-width: 0; max-width: 100%; align-items: center; gap: 6px; color: var(--text); font-size: 12px; font-weight: 600; }
.po-overview-age-sort select { min-width: 0; max-width: 100%; min-height: 36px; padding: 0 8px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); font: inherit; }
.po-overview-age-pages { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; color: var(--text-muted-strong); font-size: 12px; }
.po-overview-age-pages button, .po-overview-age-expand, .po-overview-age-view, .po-overview-back { min-height: 36px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 12px; font-weight: 600; }
.po-overview-age-pages button:hover:not(:disabled), .po-overview-age-expand:hover, .po-overview-age-view:hover, .po-overview-back:hover { border-color: var(--accent); }
.po-overview-age-pages button:disabled { opacity: .55; cursor: not-allowed; }
.po-overview-age-pages button:focus-visible, .po-overview-age-expand:focus-visible, .po-overview-age-view:focus-visible, .po-overview-back:focus-visible, .po-overview-age-sort select:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 3px; border-radius: 4px; }
.po-overview-age-facts-row td { background: var(--surface-soft); white-space: normal; color: var(--text); }
.po-overview-age-facts p { margin: 4px 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.po-overview-age-facts strong { color: var(--text); }
.po-overview-detail { display: grid; gap: 14px; }
.po-overview-detail-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 10px; }
.po-overview-detail-head h2 { margin: 0; color: var(--text); font-size: 20px; line-height: 1.3; }
.po-overview-detail-head h2:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; }
.po-overview-detail-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 8px 14px; margin: 8px 0; }
.po-overview-detail-facts div { min-width: 0; }
.po-overview-detail-facts dt { color: var(--text-muted-strong); font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; }
.po-overview-detail-facts dd { margin: 2px 0 0; color: var(--text); font-size: 13px; overflow-wrap: anywhere; }
.po-overview-detail .po-overview-card { background: var(--surface); box-shadow: none; }
@media (max-width: 520px) { .po-overview-detail-head { flex-direction: column; } .po-overview-detail-facts { grid-template-columns: 1fr; } }
/* Jones One report target additions */
.po-overview-applied-scope { border-radius: 14px; background: var(--surface-tint); border-color: color-mix(in srgb, var(--accent) 20%, var(--line)); }
.report-frame-controls .report-frame-period, .report-frame-controls .report-frame-basis-tag { min-width: 0; white-space: normal; overflow-wrap: anywhere; }
.po-count-chart { margin: 0; border-radius: 17px; background: var(--panel-solid); box-shadow: none; }
.po-overview-chart-state { min-width: 0; padding: 18px 20px; }
.po-overview-chart-state h2 { margin: 0 0 6px; font-size: 18px; }
.po-overview-chart-state p { margin: 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.po-overview-figure { display: grid; gap: 8px; margin: 0; min-width: 0; color: var(--text); font-size: 12px; line-height: 1.5; }
.po-overview-figure > p { margin: 0; color: var(--text-muted-strong); }
.po-overview-figure .po-overview-figure-value { color: var(--text); font-size: 28px; font-weight: 700; line-height: 1.1; letter-spacing: -.03em; font-variant-numeric: tabular-nums; }
.po-overview-figure-facts { display: grid; gap: 6px; margin: 4px 0 0; }
.po-overview-figure-facts > div { display: flex; justify-content: space-between; gap: 10px; padding-top: 6px; border-top: 1px solid var(--line); }
.po-overview-figure-facts dt { color: var(--text-muted-strong); }
.po-overview-figure-facts dd { margin: 0; font-weight: 650; text-align: right; overflow-wrap: anywhere; }
.report-frame-results-head .report-frame-result-count { min-width: 0; overflow-wrap: anywhere; font-size: 12px; line-height: 1.5; }
.report-frame-export-menu { position: relative; }
.report-frame-export-menu > summary { list-style: none; cursor: pointer; }
.report-frame-export-menu > summary::-webkit-details-marker { display: none; }
.report-frame-export-menu > summary::after { content: ' ▾'; font-size: 12px; }
.report-frame-export-menu[open] > summary::after { content: ' ▴'; }
.po-overview-export-menu-body { position: absolute; right: 0; z-index: 6; display: grid; gap: 8px; width: min(420px, 86vw); max-height: min(420px, 70vh); overflow: auto; margin-top: 6px; padding: 12px; text-align: left; }
.po-overview-export-menu-row { display: grid; gap: 5px; padding-top: 8px; border-top: 1px solid var(--line); color: var(--text-muted-strong); font-size: 12px; }
.po-overview-export-menu-row > span { color: var(--text); font-weight: 650; }

/* ReportNumber visually-hidden text is positioned; keep it clipped by the scroll wrapper. */
.po-overview-page .report-rows-table-wrap, .po-overview-page .people-table-wrap, .po-overview-page .po-overview-table-wrap { position: relative; }
.po-overview-page .po-overview-table-wrap { max-width: 100%; overflow-x: auto; overscroll-behavior-inline: contain; }
.po-overview-page { min-width: 0; max-width: 100%; position: relative; overflow-x: clip; }
.po-overview-page .po-frontdoor-values .big { min-width: 0; max-width: 100%; }
.po-overview-page .po-frontdoor-values .report-number,
.po-overview-page .po-frontdoor-values .report-number-visible { max-width: 100%; min-width: 0; }
.po-overview-page .po-frontdoor-values .report-number-visible { align-items: flex-start; }
.po-overview-page .po-frontdoor-values .report-number-display { white-space: normal; overflow-wrap: anywhere; }
`;
