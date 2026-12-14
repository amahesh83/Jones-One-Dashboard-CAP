export default `
.admin-settings-page { min-width: 0; color: var(--text); }
.admin-settings-intro { max-width: 920px; margin: 0 0 18px; }
.admin-settings-intro p, .admin-settings-status, .admin-settings-error { color: var(--text-muted-strong); font-size: 13px; line-height: 1.55; }
.admin-settings-intro .admin-settings-eyebrow { margin-bottom: 5px; color: var(--accent); font-size: 11px; font-weight: 750; letter-spacing: .1em; }
.admin-settings-intro .admin-settings-label { color: var(--text); font-weight: 700; }
.admin-settings-toolbar, .admin-setting-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.admin-settings-toolbar { margin: 18px 0 10px; }
.admin-settings-toolbar h2, .admin-settings-group h2 { margin: 0; font-size: 18px; }
.admin-settings-page button { min-height: 36px; padding: 6px 11px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font: inherit; font-weight: 650; }
.admin-settings-page button:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 3px; }
.admin-settings-group { margin: 16px 0 22px; }
.admin-settings-group h2 { margin-bottom: 10px; }
.admin-settings-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr)); gap: 12px; }
.admin-setting-card { min-width: 0; padding: 14px; border: 1px solid var(--line); border-radius: 11px; background: var(--surface); }
.admin-setting-heading h3 { margin: 0 0 4px; font-size: 15px; line-height: 1.4; }
.admin-setting-heading code { color: var(--text-muted-strong); font-size: 11px; overflow-wrap: anywhere; }
.admin-setting-state { flex: 0 0 auto; padding: 4px 8px; border: 1px solid var(--line-strong); border-radius: 999px; color: var(--text); font-size: 11px; font-weight: 700; white-space: nowrap; }
.admin-setting-state.is-default { background: var(--surface-soft); }
.admin-setting-state.is-changed { border-color: var(--amber); background: var(--warning-bg); color: var(--status-text); }
.admin-setting-state.is-unknown { color: var(--text-muted-strong); }
.admin-setting-help { margin: 10px 0; color: var(--text-muted-strong); font-size: 13px; line-height: 1.5; }
.admin-setting-values { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin: 0; }
.admin-setting-values div { min-width: 0; }
.admin-setting-values dt { color: var(--text-muted-strong); font-size: 11px; font-weight: 650; }
.admin-setting-values dd { margin: 3px 0 0; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.admin-setting-values code { font-size: 12px; }
.admin-settings-error { color: var(--error-text); }
@media (max-width: 520px) {
  .admin-settings-toolbar { align-items: flex-start; flex-direction: column; }
  .admin-setting-heading { flex-direction: column; }
  .admin-setting-values { grid-template-columns: minmax(0, 1fr); }
}
`;
