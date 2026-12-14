export default `
.snapshots-page { min-width: 0; color: var(--text); }
.snapshots-intro { max-width: 920px; margin: 0 0 18px; }
.snapshots-intro p, .snapshots-hint, .snapshots-status, .snapshots-error { color: var(--text-muted-strong); font-size: 13px; line-height: 1.55; }
.snapshots-intro .snapshots-eyebrow { margin-bottom: 5px; color: var(--accent); font-size: 11px; font-weight: 750; letter-spacing: .1em; }
.snapshots-intro .snapshots-admin-label { color: var(--text); font-weight: 700; }
.snapshots-section { min-width: 0; margin: 14px 0; padding: 15px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); }
.snapshots-section-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
.snapshots-section-heading h2 { margin: 0; font-size: 18px; }
.snapshots-section button { min-height: 36px; padding: 6px 11px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font: inherit; font-weight: 650; }
.snapshots-section button:focus-visible, .snapshots-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 3px; }
.snapshots-table-wrap { max-width: 100%; min-width: 0; overflow-x: auto; overscroll-behavior-inline: contain; border: 1px solid var(--line); border-radius: 9px; }
.snapshots-table { width: max-content; min-width: 100%; border-collapse: collapse; color: var(--text); font-size: 12px; }
.snapshots-table th, .snapshots-table td { padding: 9px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; white-space: nowrap; }
.snapshots-table thead th { background: var(--surface-soft); color: var(--text-muted-strong); font-size: 11px; }
.snapshots-table tbody th { font-weight: 700; }
.snapshots-table tbody tr:last-child th, .snapshots-table tbody tr:last-child td { border-bottom: 0; }
.snapshots-status-tag { display: inline-block; padding: 3px 7px; border: 1px solid var(--line-strong); border-radius: 999px; font-size: 11px; font-weight: 700; }
.snapshots-status-checked { color: var(--text); background: var(--surface-soft); }
.snapshots-status-failed { border-color: var(--error-text); color: var(--error-text); background: var(--surface); }
.snapshots-status-unknown { color: var(--text-muted-strong); }
.snapshots-error { color: var(--error-text); }
.snapshots-rollback-dialog { box-sizing: border-box; width: min(34rem, calc(100vw - 28px)); max-width: calc(100vw - 28px); max-height: calc(100dvh - 28px); overflow: auto; margin: auto; padding: 20px; border: 1px solid var(--line-strong); border-radius: 14px; background: var(--surface); color: var(--text); box-shadow: 0 18px 56px rgb(0 0 0 / .24); overflow-wrap: anywhere; }
.snapshots-rollback-dialog::backdrop { background: rgb(10 14 28 / .58); }
.snapshots-rollback-dialog h2 { margin: 0 0 14px; font-size: 19px; line-height: 1.3; }
.snapshots-rollback-dialog p { margin: 9px 0; color: var(--text-muted-strong); font-size: 14px; line-height: 1.5; }
.snapshots-rollback-dialog strong { color: var(--text); }
.snapshots-dialog-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 18px; }
.snapshots-dialog-actions button:disabled { cursor: wait; opacity: .65; }
@media (max-width: 520px) {
  .snapshots-section { padding: 11px; }
  .snapshots-section-heading { align-items: flex-start; flex-direction: column; }
  .snapshots-rollback-dialog { padding: 16px; }
  .snapshots-dialog-actions { flex-direction: column-reverse; }
  .snapshots-dialog-actions button { width: 100%; min-height: 42px; }
}
`;
