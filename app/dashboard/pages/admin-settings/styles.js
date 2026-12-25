export default `
.admin-settings-page { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
.admin-settings-head { margin: 0; align-items: flex-start; }
.admin-settings-head p { margin: 5px 0 0; color: var(--ad-sub, #556680); font-size: .875rem; line-height: 1.55; max-width: 76ch; }
.admin-settings-intro { max-width: 100%; padding: 17px 21px; }
.admin-settings-intro p, .admin-settings-status { margin: 6px 0 0; color: var(--ad-sub, #556680); font-size: .84rem; line-height: 1.55; }
.admin-settings-intro p:first-child { margin-top: 0; }
.admin-settings-toolbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px 16px; margin-top: 2px; }
.admin-settings-toolbar h2 { margin: 0; }
.admin-settings-group { min-width: 0; margin: 0; padding: 18px 21px; }
.admin-settings-group h2 { margin: 0 0 4px; }
.admin-settings-grid { display: grid; gap: 0; min-width: 0; }
.admin-hub .admin-settings-page .admin-setting-card {
  min-width: 0;
  display: grid;
  gap: 10px;
  padding: 14px 0;
  border: 0;
  border-bottom: 1px solid var(--ad-line, #e1e7f0);
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}
.admin-hub .admin-settings-page .admin-setting-card:last-child { border-bottom: 0; padding-bottom: 2px; }
.admin-setting-heading { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 8px 12px; }
.admin-setting-heading > div { min-width: 0; }
.admin-setting-heading h3 { margin: 0 0 3px; }
.admin-setting-heading code { color: var(--ad-sub, #556680); font-size: .76rem; overflow-wrap: anywhere; }
.admin-setting-state { display: inline-flex; align-items: center; gap: 6px; flex: 0 0 auto; padding: 3px 7px; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 6px; background: var(--ad-mist, #f0f4fb); color: var(--ad-sub, #556680); font-size: .78rem; font-weight: 600; white-space: nowrap; }
.admin-setting-state.is-changed { border-color: color-mix(in srgb, var(--ad-amber, #b35210) 30%, var(--ad-paper, #ffffff)); background: var(--ad-paper, #ffffff); color: var(--ad-amber, #b35210); }
.admin-setting-help { margin: 0; color: var(--ad-sub, #556680); font-size: .86rem; line-height: 1.55; max-width: 82ch; }
.admin-setting-values { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px 16px; margin: 0; }
.admin-setting-values div { min-width: 0; }
.admin-setting-values dt { color: var(--ad-sub, #556680); font-size: .76rem; font-weight: 600; }
.admin-setting-values dd { margin: 3px 0 0; font-size: .86rem; line-height: 1.5; overflow-wrap: anywhere; }
.admin-setting-values code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: .8rem; }
.admin-setting-editor { display: grid; gap: 8px; max-width: 720px; min-width: 0; }
.admin-setting-editor > label, .admin-setting-choices legend { color: var(--ad-sub, #556680); font-size: .8rem; font-weight: 600; }
.admin-setting-editor input[type='number'],
.admin-setting-editor textarea { width: 100%; max-width: 240px; min-width: 0; }
.admin-setting-editor textarea { max-width: 100%; min-height: 68px; resize: vertical; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: .84rem; }
.admin-setting-choices { display: grid; gap: 6px; min-width: 0; margin: 0; padding: 0; border: 0; }
.admin-setting-choices legend { padding: 0; margin-bottom: 6px; }
.admin-setting-choices:disabled { opacity: .65; }
.admin-setting-choice-list { display: flex; flex-wrap: wrap; gap: 6px 16px; min-width: 0; }
.admin-setting-choice { display: inline-flex; align-items: center; gap: 8px; min-height: 30px; color: var(--ad-ink, #142340); font-size: .86rem; }
.admin-setting-choice.is-required { color: var(--ad-sub, #556680); }
.admin-setting-choice-note { margin: 0; color: var(--ad-sub, #556680); font-size: .78rem; line-height: 1.45; }
.admin-setting-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.admin-setting-action-status, .admin-settings-action-notice { margin: 0; color: var(--ad-sub, #556680); font-size: .82rem; line-height: 1.5; }
.admin-setting-action-error { margin: 0; color: var(--ad-danger, #b42318); font-size: .82rem; line-height: 1.5; overflow-wrap: anywhere; }
.admin-settings-error { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0; color: var(--ad-danger, #b42318); font-size: .86rem; line-height: 1.55; }
.admin-settings-notice { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 14px; padding: 11px 14px; border: 1px solid color-mix(in srgb, var(--ad-blue, #295adc) 20%, var(--ad-line, #e1e7f0)); border-radius: 10px; background: var(--ad-shade, #e8efff); color: var(--ad-blue, #295adc); }
.admin-settings-notice .admin-settings-action-notice { color: var(--ad-blue, #295adc); }
.admin-settings-notice .btn { min-height: 36px; }
.admin-settings-refusal { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 14px; padding: 11px 14px; border: 1px solid color-mix(in srgb, var(--ad-danger, #b42318) 35%, var(--ad-line, #e1e7f0)); border-radius: 10px; background: color-mix(in srgb, var(--ad-danger, #b42318) 8%, var(--ad-paper, #ffffff)); color: var(--ad-danger, #b42318); font-size: .86rem; line-height: 1.5; }
.admin-settings-refusal .btn { min-height: 36px; }
.admin-settings-handoff-notice { margin: 0; padding: 10px 12px; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 10px; background: var(--ad-mist, #f0f4fb); color: var(--ad-ink, #142340); font-size: .86rem; font-weight: 600; line-height: 1.5; overflow-wrap: anywhere; }
.admin-account-list { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; margin-top: 16px; }
.admin-account-list p { margin: 0; color: var(--ad-sub, #556680); font-size: .84rem; line-height: 1.55; }
.admin-account-list p strong { color: var(--ad-ink, #142340); }
.admin-account-list .admin-setting-action-error { color: var(--ad-danger, #b42318); }
.admin-account-list summary { cursor: pointer; font-weight: 560; }
.admin-account-wrap { position: relative; max-width: 100%; max-height: 420px; overflow: auto; margin-top: 8px; }
.admin-account-wrap:focus-visible { outline: 3px solid var(--focus, #5993fa); outline-offset: 2px; }
.admin-account-file { display: grid; gap: 6px; min-width: 0; color: var(--ad-sub, #556680); font-size: .8rem; font-weight: 600; }
.admin-account-file input { max-width: 100%; min-width: 0; }
.admin-account-confirm { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.admin-account-confirm p { flex-basis: 100%; }
@media (max-width: 630px) {
  .admin-settings-intro, .admin-settings-group { padding: 16px; }
  .admin-hub .admin-settings-page .admin-setting-card { padding: 13px 0; }
}
@media (max-width: 560px) {
  .admin-settings-toolbar { align-items: flex-start; flex-direction: column; }
  .admin-setting-heading { align-items: flex-start; flex-direction: column; }
  .admin-setting-values { grid-template-columns: minmax(0, 1fr); }
  .admin-setting-editor input[type='number'],
  .admin-setting-editor textarea { max-width: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .admin-settings-page .btn { transition: none !important; }
}
`;
