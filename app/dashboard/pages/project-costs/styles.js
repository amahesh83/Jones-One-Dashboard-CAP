export default `
.project-costs { min-width: 0; }
.project-costs-draft { max-width: 960px; margin: 0 0 14px; padding: 11px 13px; border: 1px solid color-mix(in srgb, var(--held) 40%, transparent); border-radius: 10px; background: var(--held-bg); color: var(--held); font-size: 12px; font-weight: 700; line-height: 1.65; }
.project-costs-note { max-width: 960px; margin: 0 0 9px; color: var(--text-muted-strong); font-size: 12px; line-height: 1.6; }
.project-costs-controls { display: flex; flex-wrap: wrap; align-items: end; gap: 10px; margin: 8px 0 12px; }
.project-costs-controls label { display: grid; gap: 4px; color: var(--text-muted-strong); font-size: 12px; font-weight: 700; }
.project-costs-controls input, .project-costs-controls select { min-height: 34px; max-width: 100%; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--panel-solid); color: var(--text); font-size: 13px; }
.project-costs-section { margin: 18px 0 24px; min-width: 0; }
.project-costs-section h2 { margin: 0 0 8px; color: var(--text); font-size: 15px; }
.project-costs-wrap { position: relative; max-width: 100%; min-width: 0; overflow-x: auto; }
.project-costs-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.project-costs table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 12px; }
.project-costs th, .project-costs td { padding: 7px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; white-space: nowrap; }
.project-costs .project-costs-wrap thead th { position: static; color: var(--text-muted-strong); font-size: 12px; font-weight: 700; }
.project-costs tbody th { font-weight: 600; }
.project-costs .amount { text-align: right; font-variant-numeric: tabular-nums; }
.project-costs .period { border-left: 1px solid var(--line-strong); }
.project-costs .group-row th, .project-costs .group-row td { font-weight: 700; }
.project-costs .element-row th { padding-left: 24px; font-weight: 400; }
.project-costs-link { border: 0; background: none; padding: 0; color: var(--action); font: inherit; font-weight: 700; cursor: pointer; text-decoration: underline; }
.project-costs-link[aria-pressed="true"] { color: var(--text); text-decoration: none; }
.project-costs-pager { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; font-size: 12px; }
.project-costs-section h3 { margin: 14px 0 2px; font-size: 13px; }
`;
