export default `
.data-feeds-page { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
.data-feeds-head { margin: 0; align-items: flex-start; }
.data-feeds-head p { margin: 5px 0 0; color: var(--ad-sub, #556680); font-size: .875rem; line-height: 1.55; max-width: 76ch; }
.data-feeds-icon { width: 16px; height: 16px; flex: none; stroke: currentColor; stroke-width: 1.75; fill: none; stroke-linecap: round; stroke-linejoin: round; }

.data-feeds-health { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; padding: 21px 23px; min-width: 0; }
.data-feeds-health-head { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
.data-feeds-health-head p { margin: 5px 0 0; }
.data-feeds-health-tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; min-width: 0; }
.data-feeds-health-tile {
  display: flex; flex-direction: column; align-items: flex-start; gap: 8px;
  min-width: 0; padding: 16px; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 13px;
  background: var(--ad-paper, #ffffff); color: var(--ad-ink, #142340); box-shadow: var(--ad-shadow);
  font: inherit; text-align: left; cursor: pointer; overflow-wrap: anywhere;
  transition: none;
}
.data-feeds-health-tile:hover { background: var(--ad-shade, #e8efff); border-color: var(--ad-blue, #295adc); }
.data-feeds-health-tile:focus-visible { outline: 3px solid var(--focus, #5993fa); outline-offset: 3px; }
.data-feeds-health-tile-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; }
.data-feeds-health-count { color: var(--ad-sub, #556680); font-size: .8rem; font-weight: 600; white-space: nowrap; }
.data-feeds-health-tile strong { font-size: 1.04rem; line-height: 1.25; }
.data-feeds-health-tile small { color: var(--ad-sub, #556680); font-size: .82rem; line-height: 1.45; font-weight: 400; }
.data-feeds-health-names { color: var(--ad-sub, #556680); font-size: .78rem; line-height: 1.4; overflow-wrap: anywhere; }
.data-feeds-health-link { display: inline-flex; align-items: center; gap: 5px; margin-top: auto; color: var(--ad-blue, #295adc); font-size: .82rem; font-weight: 600; }
.data-feeds-health-note { margin: 0; color: var(--ad-sub, #556680); font-size: .84rem; line-height: 1.5; }

.data-feeds-tabs {
  display: flex; align-items: center; gap: 3px; width: fit-content; max-width: 100%;
  margin: 0; padding: 4px; border: 0; border-radius: 10px; background: var(--ad-mist, #f0f4fb);
  overflow-x: auto; scrollbar-width: thin;
}
.data-feeds-tabs .tab {
  margin: 0; padding: 7px 13px; min-height: 34px; border: 0; border-radius: 7px;
  background: transparent; color: var(--ad-sub, #556680); font: inherit; font-size: .88rem; font-weight: 560; white-space: nowrap;
}
.data-feeds-tabs .tab:hover { color: var(--ad-ink, #142340); }
.data-feeds-tabs .tab.active { background: var(--ad-paper, #ffffff); color: var(--ad-blue, #295adc); box-shadow: 0 1px 4px #152b5118; font-weight: 650; }
.data-feeds-tabs .tab:focus-visible { outline: 3px solid var(--focus, #5993fa); outline-offset: 2px; }
.data-feeds-tabpanel[hidden] { display: none; }
.data-feeds-tabpanel { min-width: 0; }

.data-feeds { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 0; padding: 21px 23px; color: var(--ad-ink, #142340); }
.data-feeds-intro { margin: 0 0 18px; max-width: 920px; }
.data-feeds-intro p, .data-feeds-status, .data-feeds-hint { margin: 6px 0 0; color: var(--ad-sub, #556680); font-size: .84rem; line-height: 1.55; }
.data-feeds-intro p:first-child { margin-top: 0; }
.data-feeds-intro .data-feeds-eyebrow { margin-bottom: 5px; color: var(--ad-blue, #295adc); font-size: .77rem; font-weight: 650; letter-spacing: .09em; text-transform: uppercase; }
.data-feeds-intro .data-feeds-synthetic { color: var(--ad-ink, #142340); font-weight: 650; }
.data-feeds-filters { display: flex; align-items: end; flex-wrap: wrap; gap: 12px; margin: 16px 0 8px; }
.data-feeds-filters label { display: grid; gap: 6px; min-width: 0; color: var(--ad-sub, #556680); font-size: .8rem; font-weight: 600; }
.data-feeds-filters input, .data-feeds-filters select { min-height: 41px; max-width: 100%; padding: 0 14px; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 10px; background-color: var(--ad-paper, #ffffff); color: var(--ad-ink, #142340); box-shadow: var(--ad-shadow); font: inherit; font-size: .9rem; }
.data-feeds-filters input { width: min(390px, 80vw); }
.data-feeds-filters select { max-width: min(260px, 100%); }
.data-feeds-filters input:focus-visible, .data-feeds-filters select:focus-visible, .data-feeds-table-wrap:focus-visible, .data-feeds-error button:focus-visible, .data-feeds-detail-button:focus-visible { outline: 3px solid var(--focus, #5993fa); outline-offset: 3px; }
.data-feeds-table-wrap { max-width: 100%; min-width: 0; overflow-x: auto; overscroll-behavior-inline: contain; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 10px; scrollbar-width: thin; }
.data-feeds-table { width: max-content; min-width: 100%; border-collapse: separate; border-spacing: 0; color: var(--ad-ink, #142340); font-size: .84rem; }
.data-feeds-table th, .data-feeds-table td { padding: 10px 14px; border-bottom: 1px solid var(--ad-line, #e1e7f0); text-align: left; vertical-align: top; white-space: nowrap; background: var(--ad-paper, #ffffff); }
.data-feeds-table thead th { position: sticky; top: 0; z-index: 2; background: var(--ad-mist, #f0f4fb); color: var(--ad-sub, #556680); font-size: .79rem; font-weight: 600; }
.data-feeds-table th:first-child, .data-feeds-table td:first-child { position: sticky; left: 0; z-index: 1; }
.data-feeds-table thead th:first-child { z-index: 3; }
.data-feeds-table th:last-child, .data-feeds-table td:last-child { position: sticky; right: 0; z-index: 2; background: var(--ad-paper, #ffffff); border-left: 1px solid var(--ad-line, #e1e7f0); }
.data-feeds-table thead th:last-child { z-index: 3; background: var(--ad-mist, #f0f4fb); }
.data-feeds-table tbody th { font-weight: 650; color: var(--ad-ink, #142340); }
.data-feeds-table tbody tr:last-child th, .data-feeds-table tbody tr:last-child td { border-bottom: 0; }
.data-feeds-table tbody tr:hover th, .data-feeds-table tbody tr:hover td { background: color-mix(in srgb, var(--ad-mist, #f0f4fb) 55%, var(--ad-paper, #ffffff)); }
.data-feeds-number { text-align: right !important; font-variant-numeric: tabular-nums; }
.data-feeds-detail-button { min-height: 32px; padding: 0 10px; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 8px; background: var(--ad-paper, #ffffff); color: var(--ad-blue, #295adc); font: inherit; font-size: .82rem; font-weight: 600; cursor: pointer; }
.data-feeds-detail-button:hover { background: var(--ad-mist, #f0f4fb); }
.data-feeds-error { margin: 10px 0 0; color: var(--ad-danger, #b42318); font-size: .86rem; line-height: 1.5; }
.data-feeds-status { margin: 10px 0; }

.data-feeds-detail { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; min-width: 0; margin-top: 14px; padding: 18px 20px; }
.data-feeds-detail-head { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
.data-feeds-detail-head .eyebrow { margin-bottom: 4px; }
.data-feeds-detail-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(180px, 100%), 1fr)); gap: 10px 18px; margin: 0; }
.data-feeds-detail-list div { min-width: 0; }
.data-feeds-detail-list dt { color: var(--ad-sub, #556680); font-size: .77rem; font-weight: 600; }
.data-feeds-detail-list dd { margin: 3px 0 0; font-size: .88rem; line-height: 1.45; overflow-wrap: anywhere; }
.data-feeds-detail > .btn { justify-self: start; }

@media (max-width: 630px) {
  .data-feeds-health, .data-feeds { padding: 16px; }
  .data-feeds-health-tiles { grid-template-columns: minmax(0, 1fr); gap: 10px; }
  .data-feeds-tabs { width: 100%; }
  .data-feeds-detail { padding: 15px; }
}
@media (max-width: 520px) {
  .data-feeds-filters { align-items: stretch; flex-direction: column; }
  .data-feeds-filters input, .data-feeds-filters select { width: 100%; max-width: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .data-feeds-health-tile, .data-feeds-tabs .tab { transition: none !important; }
}
`;
