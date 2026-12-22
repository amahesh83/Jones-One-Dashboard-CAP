export default `
.allocation { min-width: 0; }
.allocation-intro { display: grid; gap: 4px; padding: 10px 12px; }
.allocation-intro p { margin: 0; }
.allocation-synthetic { font-weight: 700; color: var(--warning, #b35210); }
.allocation-version { color: var(--text-muted-strong, var(--muted)); font-size: 11px; }
.allocation-status { margin: 8px 0; color: var(--text-muted-strong, var(--muted)); font-size: 12px; line-height: 1.55; }
.allocation-error { margin: 8px 0; padding: 10px 12px; border: 1px solid color-mix(in srgb, var(--bad, #b42318) 40%, var(--line, var(--border))); border-radius: 10px; color: var(--bad, #b42318); font-size: 12px; line-height: 1.55; }
.allocation-error button { margin-left: 6px; border: 0; background: transparent; color: var(--accent-strong, var(--blue)); cursor: pointer; font-weight: 700; text-decoration: underline; }
.allocation-section { margin: 0 0 20px; }
.allocation-section > h2 { margin: 0 0 4px; font-size: 1.05rem; }
.allocation-section > h3 { margin: 0 0 4px; font-size: 1rem; }
.allocation-section-note { margin: 0 0 10px; color: var(--text-muted-strong, var(--muted)); font-size: 11px; line-height: 1.55; }
.allocation-table-wrap { overflow-x: auto; max-width: 100%; border: 1px solid var(--line, var(--border)); border-radius: 10px; background: var(--surface, var(--panel)); }
.allocation-table-wrap:focus-visible { outline: 3px solid var(--focus, var(--accent)); outline-offset: 2px; }
.allocation-table { width: 100%; border-collapse: collapse; white-space: nowrap; font-size: 11px; }
.allocation-table th, .allocation-table td { padding: 8px 10px; border-top: 1px solid var(--line, var(--border)); text-align: left; }
.allocation-table thead th { color: var(--text-muted-strong, var(--muted)); font-size: 10px; font-weight: 700; }
.allocation-table tbody th { font-weight: 600; }
.allocation-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.allocation-notes { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.allocation-note { padding: 10px 12px; border: 1px solid var(--line, var(--border)); border-radius: 10px; background: var(--surface-soft, var(--panel2)); font-size: 12px; line-height: 1.55; }
.allocation-note.warn { border-color: color-mix(in srgb, var(--warning, #b35210) 45%, var(--line, var(--border))); }
.allocation-note-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 8px; margin-bottom: 3px; }
.allocation-note code { font-size: 10px; color: var(--text-muted-strong, var(--muted)); }
.allocation-note p { margin: 0; }
.allocation-exports { display: grid; gap: 10px; }
.allocation-export-group { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 12px; border: 1px solid var(--line, var(--border)); border-radius: 10px; background: var(--surface, var(--panel)); }
.allocation-export-group span { min-width: 90px; font-weight: 600; }
.allocation-export-group button { min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong, var(--border)); border-radius: 8px; background: var(--surface, var(--panel)); color: var(--text, inherit); cursor: pointer; font: inherit; font-size: 11px; font-weight: 600; }
.allocation-export-group button:hover { border-color: var(--accent, var(--blue, #295adc)); }
@media (max-width: 560px) {
  .allocation-export-group span { min-width: 100%; }
}
`;
