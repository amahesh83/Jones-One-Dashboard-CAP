export default `
.users-access-page { min-width: 0; color: var(--text); }
.users-access-intro { max-width: 920px; margin: 0 0 20px; }
.users-access-intro p, .users-access-status, .users-access-muted, .users-access-page-more { color: var(--text-muted-strong); font-size: 13px; line-height: 1.55; }
.users-access-intro .users-access-eyebrow { margin: 0 0 5px; color: var(--accent); font-size: 11px; font-weight: 750; letter-spacing: .1em; }
.users-access-intro .users-access-lead { margin: 0 0 8px; color: var(--text); font-size: 17px; font-weight: 700; }
.users-access-toolbar, .users-access-card-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.users-access-toolbar { margin: 22px 0 12px; }
.users-access-toolbar h2 { margin: 0; font-size: 20px; }
.users-access-toolbar p { margin: 3px 0 0; color: var(--text-muted-strong); font-size: 12px; }
.users-access-page button { min-height: 38px; padding: 7px 12px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font: inherit; font-weight: 650; }
.users-access-page button:disabled { cursor: not-allowed; opacity: .6; }
.users-access-page button:focus-visible, .users-access-page input:focus-visible, .users-access-page select:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 62%, transparent); outline-offset: 2px; }
.users-access-page-more { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.users-access-add { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: end; gap: 10px 14px; margin: 18px 0 24px; padding: 16px; border: 1px solid var(--line); border-radius: 11px; background: var(--surface); }
.users-access-add > div { grid-column: 1 / -1; }
.users-access-add h2 { margin: 0; font-size: 17px; }
.users-access-add p { margin: 4px 0 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.users-access-add > label:not(.users-access-toggle) { display: grid; gap: 6px; color: var(--text-muted-strong); font-size: 12px; font-weight: 700; }
.users-access-add input:not([type='checkbox']), .users-access-add select { min-height: 38px; width: 100%; max-width: 100%; padding: 7px 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface-soft); color: var(--text); font: inherit; }
.users-access-add > .users-access-muted, .users-access-add > [role='status'], .users-access-add > [role='alert'] { grid-column: 1 / -1; }
.users-access-status { margin: 12px 0; }
.users-access-error, .users-access-error-panel { color: var(--error-text); font-size: 13px; line-height: 1.55; }
.users-access-error-panel { padding: 12px; border: 1px solid var(--error-text); border-radius: 9px; background: var(--surface); }
.users-access-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 410px), 1fr)); gap: 14px; }
.users-access-card { min-width: 0; padding: 16px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); }
.users-access-card-heading { align-items: center; }
.users-access-card-heading h3 { margin: 0; overflow-wrap: anywhere; font-size: 16px; }
.users-access-card-heading p { margin: 4px 0 0; color: var(--text-muted-strong); font-size: 12px; }
.users-access-state { flex: 0 0 auto; padding: 4px 9px; border: 1px solid var(--line-strong); border-radius: 999px; font-size: 11px; font-weight: 700; }
.users-access-state.is-enabled { background: var(--surface-soft); color: var(--text); }
.users-access-state.is-disabled { background: var(--warning-bg); color: var(--status-text); }
.users-access-editor { display: grid; justify-items: start; gap: 9px; margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--line); }
.users-access-editor > label:not(.users-access-toggle), .users-access-search { color: var(--text-muted-strong); font-size: 12px; font-weight: 700; }
.users-access-editor select, .users-access-search input { min-height: 38px; max-width: 100%; padding: 7px 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface-soft); color: var(--text); font: inherit; }
.users-access-toggle, .users-access-choice-list label { display: flex; align-items: center; gap: 9px; min-height: 30px; color: var(--text); font-size: 13px; }
.users-access-page input[type='checkbox'] { width: 18px; height: 18px; accent-color: var(--accent); }
.users-access-editor h4 { margin: 0; font-size: 14px; }
.users-access-grants { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; list-style: none; }
.users-access-grants li { padding: 4px 8px; border: 1px solid var(--line-strong); border-radius: 6px; color: var(--text); font: 12px ui-monospace, SFMono-Regular, Consolas, monospace; }
.users-access-muted { margin: 0; font-size: 12px; }
.users-access-choice-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 3px 10px; width: 100%; min-width: 0; margin: 0; padding: 10px; border: 1px solid var(--line); border-radius: 8px; }
.users-access-choice-list legend { padding: 0 5px; color: var(--text-muted-strong); font-size: 12px; font-weight: 650; }
.users-access-choice-list:disabled { opacity: .65; }
.users-access-search { display: grid; gap: 6px; max-width: 440px; margin: 16px 0 12px; }
.users-access-search input { width: 100%; }
.users-access-feedback { margin: 10px 0 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
@media (max-width: 520px) {
  .users-access-toolbar { align-items: flex-start; flex-direction: column; }
  .users-access-card-heading { align-items: flex-start; flex-direction: column; }
  .users-access-choice-list { grid-template-columns: minmax(0, 1fr); }
  .users-access-add { grid-template-columns: minmax(0, 1fr); }
}
`;
