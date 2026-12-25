export default `
.intercompany-page { min-width: 0; }
.intercompany-page section.panel + section.panel { margin-top: 12px; }
.intercompany-page section.panel { padding: 14px; min-width: 0; }
.intercompany-page h2 { margin: 0 0 6px; font-size: 16px; }
.intercompany-page h3 { margin: 12px 0 6px; font-size: 13px; }
.intercompany-page ul { margin: 6px 0; padding-left: 18px; font-size: 12px; line-height: 1.6; }
.intercompany-note { margin: 4px 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.intercompany-warning { margin: 4px 0; padding: 8px 12px; border: 1px solid var(--line-strong); border-radius: 8px; font-size: 12px; }
/* Positioned, so that the numbers' hidden full text stays inside the scrolling box. */
.intercompany-table-wrap { position: relative; max-width: 100%; overflow-x: auto; overscroll-behavior-inline: contain; }
.intercompany-table-wrap:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
.intercompany-table-wrap td, .intercompany-table-wrap th { font-variant-numeric: tabular-nums; vertical-align: top; }
.intercompany-all th, .intercompany-all td { font-weight: 700; border-top: 2px solid var(--line-strong); }
.intercompany-none { color: var(--muted); }
.intercompany-count { display: block; }
.intercompany-export { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 8px 0; }
.intercompany-export p { margin: 0; }
`;
