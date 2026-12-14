export default `
.today-overview { min-width: 0; }
.today-intro, .today-unavailable { margin: 0 0 16px; }
.today-intro p { color: var(--text-muted-strong); font-size: 11px; line-height: 1.5; }
.today-intro strong { color: var(--text); }
.today-status { color: var(--text-muted-strong); font-size: 11px; line-height: 1.5; }
.today-error { color: var(--error-text); font-size: 11px; line-height: 1.5; }
.today-error button, .today-more { min-height: 32px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 10px; font-weight: 600; }
.today-error button:hover, .today-more:hover { border-color: var(--accent); }
.today-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.today-card, .today-unavailable { min-width: 0; padding: 15px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); box-shadow: var(--shadow); }
.today-card h2, .today-unavailable h2 { margin: 0; color: var(--text); font-size: 15px; }
.today-subheading { margin: 12px 0 0; color: var(--text); font-size: 12px; }
.today-meta, .today-hint { color: var(--text-muted-strong); font-size: 10px; line-height: 1.5; }
.today-table-hint { margin: 8px 0 6px; color: var(--text-muted-strong); font-size: 9px; }
.today-table-wrap { max-width: 100%; min-width: 0; overflow-x: auto; overscroll-behavior-inline: contain; }
.today-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.today-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 10px; }
.today-table th, .today-table td { padding: 7px 8px; border-bottom: 1px solid var(--line); text-align: left; white-space: nowrap; }
.today-table thead th { color: var(--text-muted-strong); font-size: 9px; }
.today-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.today-unavailable { margin-top: 14px; }
.today-unavailable-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.today-unavailable article { padding: 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-soft); }
.today-unavailable p { margin: 6px 0 0; color: var(--text-muted-strong); font-size: 10px; line-height: 1.45; }
@media (max-width: 760px) { .today-grid { grid-template-columns: 1fr; }.today-unavailable-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 380px) { .today-card, .today-unavailable { padding: 11px 9px; }.today-table { font-size: 9px; } }
`;
