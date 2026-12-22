// Settings / Preferences styles: shared theme tokens only, so both themes follow styles.css.
export default `
.settings-page { min-width: 0; }
/* On Settings the shell scope panel heading is an h2 (this page owns the
   single h1); keep the panel heading at its usual size (styles.css). */
.section-heading h2 { margin: 0 0 7px; font-size: 21px; }
.settings-page .page-head h1 { font-size: clamp(1.75rem, 2.5vw, 2.15rem); font-weight: 695; line-height: 1.2; letter-spacing: -.045em; }
.settings-layout { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: var(--s4); align-items: start; }
.settings-nav { border: 1px solid var(--border); border-radius: var(--r-card); background: var(--panel); padding: var(--s2); }
.settings-nav-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.settings-nav-link { display: block; padding: 9px 11px; border-radius: 8px; color: var(--muted); text-decoration: none; font-size: 12px; font-weight: 650; }
.settings-nav-link:hover { background: var(--panel2); color: var(--text); }
.settings-nav-link[aria-current='page'] { background: var(--accent-soft); color: var(--text); }
.settings-nav-link:focus-visible, .settings-link:focus-visible, .settings-pinned-link:focus-visible, .settings-order-restore:focus-visible,
.settings-order-button:focus-visible, .settings-seg-button:focus-visible, .settings-pin-button:focus-visible {
  outline: 3px solid color-mix(in srgb, var(--focus, var(--accent)) 55%, transparent);
  outline-offset: 2px;
}
.settings-main { min-width: 0; }
.settings-stack { display: grid; gap: var(--s4); min-width: 0; }
.settings-card { min-width: 0; }
.settings-card h2 { margin: 0 0 6px; font-size: 17px; }
.settings-note { color: var(--text-muted-strong); font-size: 12px; line-height: 1.55; margin: 0 0 var(--s3); }
.settings-status { color: var(--text-muted-strong); font-size: 12px; line-height: 1.55; margin: 0; }
.settings-error { color: var(--text); font-size: 12px; line-height: 1.55; }
/* Error text darkened/lightened toward --text (the needs-styles pattern) so
   --error-text alone stays AA as small text on the card in both themes. */
.settings-error p { color: color-mix(in srgb, var(--error-text) 70%, var(--text)); margin: 6px 0; }
.settings-error .btn { margin-top: 6px; }
.settings-options { border-top: 1px solid var(--border); }
.settings-options label, .settings-option-row { display: flex; min-height: 66px; align-items: center; justify-content: space-between; gap: var(--s4); border-bottom: 1px solid var(--border); }
.settings-options label > span, .settings-option-row > span { display: grid; min-width: 0; gap: 5px; }
.settings-options strong { font-size: 12px; }
.settings-options small { color: var(--muted); font-size: 11px; line-height: 1.45; overflow-wrap: anywhere; }
.settings-options select { min-width: 130px; min-height: 36px; padding: 0 9px; border: 1px solid var(--border2); border-radius: 8px; background: var(--panel-solid); color: var(--text); font-size: 12px; }
.settings-seg { display: inline-flex; max-width: 100%; align-items: center; gap: 3px; padding: 4px; border-radius: 10px; background: var(--surface-soft); overflow: auto; }
.settings-seg-button { padding: 6px 11px; border: 0; border-radius: 7px; background: transparent; color: var(--muted); cursor: pointer; font: inherit; font-size: 12px; font-weight: 600; white-space: nowrap; }
.settings-seg-button:hover { color: var(--text); }
.settings-seg-button.active { background: var(--panel-solid); color: var(--text); box-shadow: 0 1px 4px color-mix(in srgb, var(--text) 14%, transparent); }
.settings-info-row { align-items: flex-start; padding: 12px 0; }
.settings-option-row:last-child { border-bottom: 0; }
.settings-role-list { list-style: none; margin: 0 0 var(--s3); padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
.settings-role { border: 1px solid var(--border); border-radius: 99px; background: var(--panel2); padding: 5px 11px; color: var(--text); font-size: 12px; font-weight: 650; overflow-wrap: anywhere; }
.settings-company-list { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--border); }
.settings-company-list li { border-bottom: 1px solid var(--border); }
.settings-company-row { display: flex; width: 100%; min-height: 52px; align-items: center; justify-content: space-between; gap: var(--s3); padding: 10px 6px; border: 0; border-radius: 8px; background: transparent; color: var(--text); font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.settings-company-row:hover { background: var(--panel2); }
.settings-company-label { overflow-wrap: anywhere; }
.settings-company-label strong { font-weight: 700; }
/* --accent2 alone is under AA as small text on the card in the light theme,
   so mix it toward --text (the needs-styles pattern). */
.settings-company-action { color: color-mix(in srgb, var(--accent2) 65%, var(--text)); font-weight: 700; white-space: nowrap; }
.settings-coming { text-transform: none; letter-spacing: 0; }
.settings-appearance-foot { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; margin-top: var(--s3); }
.settings-restore-status { flex: 1 1 180px; min-width: 0; }
/* Compact spacing preference (jod-density / data-density). Colour tokens are untouched. */
.settings-dense .settings-stack { gap: 12px; }
.settings-dense .settings-options label, .settings-dense .settings-option-row { min-height: 52px; }
.settings-dense .settings-number-sample { padding: 6px 0; }

/* Numbers & Currency card: scoped tokens only, both themes follow styles.css. */
.settings-numbers-preview { margin-top: var(--s3); padding: 14px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface-soft); min-width: 0; }
.settings-numbers-preview-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 6px 12px; margin-bottom: 8px; }
.settings-numbers-preview-head h3 { margin: 0; font-size: 13px; }
.settings-numbers-preview-head small { color: var(--text-muted-strong); font-size: 11px; line-height: 1.45; }
.settings-number-samples { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 0 14px; margin: 0; }
.settings-number-sample { display: grid; gap: 3px; min-width: 0; padding: 8px 0; border-top: 1px solid var(--border); }
.settings-number-sample dt { color: var(--text); font-size: 12px; font-weight: 600; }
.settings-number-sample dt small { display: block; color: var(--muted); font-size: 11px; font-weight: 400; overflow-wrap: anywhere; }
.settings-number-sample dd { display: grid; gap: 2px; min-width: 0; margin: 0; }
.settings-number-value { color: var(--text); font-size: 15px; font-weight: 700; font-variant-numeric: tabular-nums lining-nums; overflow-wrap: anywhere; }
.settings-number-exact { color: var(--text-muted-strong); font-size: 11px; line-height: 1.4; overflow-wrap: anywhere; }
.settings-number-invalid { color: var(--error-text); font-size: 12px; }
.settings-numbers-foot { margin-top: var(--s3); }
.settings-numbers-save { min-height: 36px; padding: 0 13px; border: 1px solid transparent; border-radius: 9px; background: var(--action); color: var(--action-text); cursor: pointer; font: inherit; font-size: 12px; font-weight: 700; }
.settings-numbers-save:hover { background: var(--action-hover); }
.settings-numbers-save:focus-visible, .settings-numbers-card select:focus-visible {
  outline: 3px solid color-mix(in srgb, var(--focus, var(--accent)) 55%, transparent);
  outline-offset: 2px;
}
.settings-dense .settings-order-item { min-height: 40px; }
.settings-dense .settings-order-button, .settings-dense .settings-pin-button { width: 34px; height: 34px; }
.settings-dense .settings-pinned-item { grid-template-columns: minmax(0, 1fr) 34px; }

.settings-order-list { display: grid; gap: 0; margin: 0 0 var(--s3); padding: 0; border-top: 1px solid var(--border); list-style: none; }
.settings-order-item { display: flex; min-height: 48px; align-items: center; justify-content: space-between; gap: var(--s3); border-bottom: 1px solid var(--border); }
.settings-order-name { min-width: 0; color: var(--text); font-size: 12px; font-weight: 600; overflow-wrap: anywhere; }
.settings-order-actions { display: inline-flex; flex: 0 0 auto; align-items: center; gap: 5px; }
.settings-order-button { display: inline-grid; width: 36px; height: 36px; place-items: center; padding: 0; border: 1px solid var(--border2); border-radius: 9px; background: var(--panel-solid); color: var(--text); cursor: pointer; font: inherit; font-size: 14px; }
.settings-order-button:hover:not(:disabled) { border-color: var(--accent); background: var(--surface-soft); }
.settings-order-button:disabled { cursor: not-allowed; border-color: var(--border); background: var(--surface-soft); color: var(--muted); }
.settings-order-foot { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; }
.settings-order-restore { min-height: 36px; padding: 0 12px; border: 1px solid var(--border2); border-radius: 9px; background: var(--panel-solid); color: var(--text); cursor: pointer; font: inherit; font-size: 12px; font-weight: 600; }
.settings-order-restore:hover { border-color: var(--accent); background: var(--surface-soft); }
.settings-order-status { flex: 1 1 180px; min-width: 0; }

.settings-pinned-list { display: grid; gap: 0; margin: 0; padding: 0; border-top: 1px solid var(--border); list-style: none; }
.settings-pinned-item { display: grid; grid-template-columns: minmax(0, 1fr) 39px; align-items: center; gap: 6px; border-bottom: 1px solid var(--border); }
.settings-pinned-link { display: grid; min-width: 0; gap: 2px; padding: 11px 4px; border-radius: 8px; color: var(--text); text-decoration: none; }
.settings-pinned-link:hover { background: var(--surface-soft); }
.settings-pinned-link strong { font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
.settings-pinned-link small { color: var(--muted); font-size: 11px; line-height: 1.45; overflow-wrap: anywhere; }
.settings-pin-button { display: inline-flex; width: 39px; height: 39px; align-items: center; justify-content: center; padding: 0; border: 1px solid transparent; border-radius: 10px; background: transparent; color: color-mix(in srgb, var(--amber) 70%, var(--text)); cursor: pointer; }
.settings-pin-button:hover { border-color: var(--border); background: var(--surface-soft); }
.settings-ico { width: 18px; height: 18px; stroke: currentColor; stroke-width: 1.75; fill: color-mix(in srgb, var(--amber) 22%, transparent); stroke-linecap: round; stroke-linejoin: round; }
.settings-link { color: color-mix(in srgb, var(--accent2) 65%, var(--text)); font-weight: 700; text-decoration: underline; }

@media (max-width: 680px) {
  .section-heading h2 { font-size: 18px; }
  .settings-layout { grid-template-columns: 1fr; }
  .settings-nav-list { display: flex; flex-wrap: wrap; }
  .settings-options label, .settings-option-row { align-items: flex-start; flex-direction: column; padding: 10px 0; }
  .settings-options select { width: 100%; }
  .settings-seg { max-width: 100%; }
  .settings-company-row { align-items: flex-start; flex-direction: column; gap: var(--s1); }
  .settings-numbers-preview { padding: 12px; }
  .settings-numbers-foot { align-items: stretch; }
  .settings-numbers-save { width: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .settings-page * { transition: none !important; }
}
`;
