export default `
.committed-report { min-width: 0; }
.committed-intro { max-width: 960px; margin: 0 0 18px; }
.committed-intro .eyebrow { margin: 0 0 6px; color: var(--text-muted-strong); }
.committed-intro p:not(.eyebrow) { margin: 7px 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.6; }
.committed-intro .committed-synthetic { color: var(--status-text); font-weight: 700; }
.committed-intro strong { color: var(--text); }
.committed-version { margin: 0 0 12px; color: var(--text-muted-strong); font-size: 12px; }
.committed-table { font-size: 12px; }
.committed-table th, .committed-table td { padding: 8px 10px; white-space: nowrap; }
.committed-table thead th { color: var(--text-muted-strong); font-size: 12px; font-weight: 700; }
.committed-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.committed-table-hint, .committed-status, .committed-error, .committed-export-note { color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.committed-error { color: var(--error-text); }
.committed-exports { display: flex; flex-wrap: wrap; gap: 8px; margin: 16px 0; }
.committed-exports button, .committed-error button { min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font-size: 12px; font-weight: 600; }
.committed-exports button:hover, .committed-error button:hover { border-color: var(--accent); }
.report-frame-headline { flex-wrap: wrap; align-items: flex-start; }
.committed-company-chips { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.committed-slice-note { color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
@media (max-width: 680px) {
  .committed-intro p:not(.eyebrow) { font-size: 12px; }
  .committed-table { min-width: 940px; font-size: 12px; }
  .committed-table th, .committed-table td { padding: 7px; }
}

.committed-eur-wrap { max-width: 100%; overflow-x: auto; }
.committed-eur-table th, .committed-eur-table td { text-align: left; vertical-align: top; }
.committed-eur-table .amount { text-align: right; }
/* Inside its own scroll box a header that sticks would stand in the middle of the rows. */
.report-frame .committed-eur-table thead th { position: static; }
.committed-eur-table .eur-amount { align-items: flex-end; }
.committed-currency { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; }

/* ReportNumber visually-hidden text is positioned; keep it clipped by the scroll wrapper. */
.committed-report .report-rows-table-wrap, .committed-report .people-table-wrap, .committed-report .po-overview-table-wrap { position: relative; }
.committed-report { min-width: 0; max-width: 100%; }
`;
