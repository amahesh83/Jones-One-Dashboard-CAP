export default `
.admin-settings-page { min-width: 0; }
.admin-settings-intro { max-width: 920px; margin: 0 0 var(--s4); }
.admin-settings-intro p, .admin-settings-status { color: var(--muted); font-size: 13px; line-height: 1.55; }
.admin-settings-toolbar, .admin-setting-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s3); }
.admin-settings-toolbar { margin: var(--s4) 0 var(--s2); }
.admin-settings-toolbar h2, .admin-settings-group h2 { margin: 0; font-size: 18px; }
.admin-settings-group { margin: var(--s4) 0 var(--s6); }
.admin-settings-group h2 { margin-bottom: var(--s2); }
.admin-settings-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr)); gap: var(--s3); }
.admin-setting-card { min-width: 0; }
.admin-setting-heading h3 { margin: 0 0 4px; font-size: 15px; line-height: 1.4; }
.admin-setting-heading code { color: var(--muted); font-size: 11px; overflow-wrap: anywhere; }
.admin-setting-state { display: inline-flex; align-items: center; gap: 6px; flex: 0 0 auto; padding: 4px 8px; border: 1px solid var(--border2); border-radius: 99px; font-size: 11px; font-weight: 700; white-space: nowrap; }
.admin-setting-state.is-default { background: var(--panel2); }
.admin-setting-state.is-changed { border-color: var(--warn); background: var(--warning-bg); color: var(--status-text); }
.admin-setting-state.is-unknown { color: var(--muted); }
.admin-setting-help { margin: 10px 0; color: var(--muted); font-size: 13px; line-height: 1.5; }
.admin-setting-values { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin: 0; }
.admin-setting-values div { min-width: 0; }
.admin-setting-values dt { color: var(--muted); font-size: 11px; font-weight: 650; }
.admin-setting-values dd { margin: 3px 0 0; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.admin-setting-values code { font-size: 12px; }
.admin-settings-error { color: var(--error-text); font-size: 13px; line-height: 1.55; }
.admin-setting-editor { display: grid; gap: var(--s2); margin-top: var(--s3); }
.admin-setting-editor label { color: var(--muted); font-size: 12px; font-weight: 650; }
.admin-setting-editor textarea { width: 100%; min-height: 38px; resize: vertical; padding: 7px 10px; border: 1px solid var(--border2); border-radius: var(--r-card); background: var(--panel2); color: var(--text); font: 12px/1.45 ui-monospace, SFMono-Regular, Consolas, monospace; }
.admin-setting-editor textarea:focus-visible { outline: 2px solid var(--accent2); outline-offset: 2px; }
.admin-setting-actions { display: flex; flex-wrap: wrap; gap: var(--s2); }
.admin-setting-actions button[aria-disabled='true'] { cursor: not-allowed; opacity: .58; }
.admin-setting-action-status, .admin-settings-action-notice { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.5; }
.admin-setting-action-error { margin: 0; color: var(--error-text); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
@media (max-width: 520px) {
  .admin-settings-toolbar { align-items: flex-start; flex-direction: column; }
  .admin-setting-heading { flex-direction: column; }
  .admin-setting-values { grid-template-columns: minmax(0, 1fr); }
}
`;
