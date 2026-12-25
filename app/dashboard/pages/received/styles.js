export default `
.received-applied-scope { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 22px; margin: 0 0 14px; padding: 11px 14px; }
.received-applied-scope p { margin: 0; color: var(--text); font-size: 12px; line-height: 1.5; }
.received-applied-scope strong { font-weight: 700; }
.received-applied-scope .received-synthetic { color: var(--status-text); font-weight: 700; }
@media (max-width: 520px) { .received-applied-scope { align-items: flex-start; flex-direction: column; gap: 4px; padding: 10px 12px; } }
.report-frame-headline { flex-wrap: wrap; align-items: flex-start; }
.received-table tbody tr { cursor: pointer; }
/* The page's filter legend text must stay above the contrast threshold in
   both themes (the shared table defaults to the lighter secondary tone). */
.report-rows .report-rows-filters legend { color: var(--muted); }
/* When the wide Events table scrolls horizontally, the table wrapper is its
   sticky scrollport; keep the header at the wrapper top so it cannot overlay
   the first rows (and click targets) at desktop widths. */
.report-rows .report-rows-table-wrap.report-rows-scroll-x .received-table thead th { top: 0; }
.received-slice-note, .received-exports-note, .received-drawer-note { color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.received-slice-note { margin: 0; }
.received-overview-actions { margin-top: 10px; }
.received-drawer-slice { margin-top: 12px; }
.received-drawer-subheading { margin: var(--s5) 0 var(--s3); color: var(--sub); font-size: 12px; letter-spacing: .1em; text-transform: uppercase; }
.received-drawer-subheading:first-child { margin-top: 0; }

/* ReportNumber visually-hidden text is positioned; keep it clipped by the scroll wrapper. */
.received-page .report-rows-table-wrap, .received-page .people-table-wrap, .received-page .po-overview-table-wrap { position: relative; }
.received-page { min-width: 0; max-width: 100%; }
`;
