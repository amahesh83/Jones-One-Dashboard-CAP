// Unique styles for the area overview page, imported by area-page.jsx like each report page
// imports its own styles.js. Layout tokens and the card / KPI / headline-band classes come from
// styles.css; everything prefixed `area-` here is local to this page.
export default `
.area-layout { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: var(--s4); align-items: start; }
.area-main { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--s4); min-width: 0; }
.area-main > * { min-width: 0; }
.area-side { display: grid; gap: var(--s4); align-content: start; min-width: 0; }
.area-side h2 { margin: 0 0 var(--s3); font-size: 14px; }
.area-side p { margin: 0 0 var(--s3); font-size: 12px; color: var(--muted); line-height: 1.6; }
.area-side p:last-child { margin-bottom: 0; }
.area-needs-count { display: block; font-size: 22px; font-weight: 750; color: var(--text); font-variant-numeric: tabular-nums; }
.area-report-links { display: grid; gap: var(--s2); margin: 0; padding: 0; list-style: none; }
.area-report-link { display: flex; width: 100%; min-height: 36px; align-items: center; justify-content: space-between; gap: var(--s3);
  padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--r-card); background: var(--panel); color: var(--text);
  cursor: pointer; font-size: 12px; font-weight: 650; text-align: left; }
.area-report-link:hover { border-color: var(--accent); }
/* Page-local AA overrides: the shared --sub token fails 4.5:1 as small text on card backgrounds
   (the shared .foot-note fix on other pages is separate), and --accent2 / --bad as small text on
   cards also fall short in the light theme. Darken only this page's usage by mixing toward
   --text; the global tokens and decorative status dots are untouched. */
.kpi-exact { color: var(--muted); }
.area-layout .linkish { color: color-mix(in srgb, var(--accent2) 70%, var(--text)); }
.area-report-link > span:last-child { color: color-mix(in srgb, var(--accent2) 70%, var(--text)); }
.area-coming-later summary { cursor: pointer; font-size: 12px; font-weight: 700; color: var(--muted); }
.area-coming-later .area-report-link { margin-top: var(--s2); }
.area-main .headline-band { align-items: flex-start; }
.area-main .headline-band .txt { flex: 1 1 auto; min-width: 0; }
.area-main .headline-band > .linkish { flex: 0 0 auto; white-space: nowrap; }
.area-page-note { margin: 0; font-size: 11px; line-height: 1.5; color: var(--muted); }
.area-scope-notice { padding: var(--s4); border: 1px solid var(--border); border-radius: var(--r-card); background: var(--panel-solid); }
.area-supporting { min-width: 0; }
.area-headline-figures { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
  gap: var(--s2) var(--s4); margin-top: var(--s1); }
.area-headline-figures p { display: flex; flex-direction: column; gap: 2px; margin: 0; min-width: 0; }
.area-headline-amount { display: inline-flex; align-items: baseline; gap: 4px; white-space: nowrap;
  font-variant-numeric: tabular-nums; }
.area-headline-label { display: block; min-width: 0; overflow-wrap: anywhere; }
.area-state { margin: 0; font-size: 12px; line-height: 1.6; color: var(--muted); }
.area-state strong { color: var(--text); }
.area-state-error { color: color-mix(in srgb, var(--bad) 70%, var(--text)); }
.area-state-error button { margin-left: var(--s2); }
.area-footnote { margin: var(--s3) 0 0; padding-top: var(--s2); border-top: 1px solid var(--border);
  font-size: 11px; line-height: 1.5; color: var(--muted); }
.area-charts { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s4); }
.area-chart-featured { grid-column: 1 / -1; }
.area-chart h2, .area-chart h3 { margin: 0 0 var(--s1); font-size: 14px; }
.area-chart-unit { margin: 0 0 var(--s3); font-size: 11px; color: var(--muted); }
.area-chart-bars { display: grid; gap: 4px; }
.area-chart-featured .area-chart-bars { gap: 7px; }
.area-bar-row { display: grid; grid-template-columns: minmax(108px, 1fr) minmax(88px, 2fr) minmax(64px, auto);
  align-items: center; gap: var(--s3); width: 100%; padding: 4px 2px; border: 0; border-radius: 6px;
  background: transparent; color: var(--text); cursor: pointer; font: inherit; font-size: 11px; text-align: left; }
.area-bar-row:hover { background: var(--panel2); }
.area-bar-label { overflow-wrap: anywhere; }
.area-bar-track { position: relative; height: 10px; overflow: hidden; border-radius: 999px; background: var(--panel2); }
.area-chart-featured .area-bar-track { height: 14px; }
.area-bar-fill { position: absolute; top: 2px; left: 0; height: 6px; border-radius: 999px; background: var(--accent); }
.area-chart-featured .area-bar-fill { height: 10px; }
.area-bar-fill.negative { background: var(--warn); }
.area-bar-value { overflow-wrap: anywhere; text-align: right; font-variant-numeric: tabular-nums; }
.area-chart-note { margin: var(--s3) 0 0; font-size: 11px; color: var(--muted); }
@media (max-width: 960px) {
  .area-layout { grid-template-columns: 1fr; }
}
@media (max-width: 680px) {
  .area-charts { grid-template-columns: 1fr; }
  .area-bar-row { grid-template-columns: minmax(52px, 1fr) minmax(36px, 1fr) minmax(44px, auto); gap: var(--s2); font-size: 10px; }
  .headline-band { flex-wrap: wrap; }
  .headline-band .txt { min-width: 0; }
  .area-headline-amount .big { font-size: 22px; }
  .area-headline-label { overflow-wrap: anywhere; }
}
`;
