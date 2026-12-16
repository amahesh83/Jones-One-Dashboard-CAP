// Settings styles: UI-1 tokens only, so both themes follow styles.css variables.
export default `
.settings-page { min-width: 0; }
/* On Settings the shell scope panel heading is an h2 (this page owns the
   single h1); keep the panel heading at its usual size (styles.css). */
.section-heading h2 { margin: 0 0 7px; font-size: 21px; }
.settings-layout { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: var(--s4); align-items: start; }
.settings-nav { border: 1px solid var(--border); border-radius: var(--r-card); background: var(--panel); padding: var(--s2); }
.settings-nav-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.settings-nav-link { display: block; padding: 9px 11px; border-radius: 8px; color: var(--muted); text-decoration: none; font-size: 12px; font-weight: 650; }
.settings-nav-link:hover { background: var(--panel2); color: var(--text); }
.settings-nav-link[aria-current='page'] { background: var(--accent-soft); color: var(--text); }
.settings-main { min-width: 0; }
.settings-card h2 { margin: 0 0 6px; font-size: 16px; }
.settings-note { color: var(--text-muted-strong); font-size: 11px; line-height: 1.55; margin: 0 0 var(--s3); }
.settings-status { color: var(--text-muted-strong); font-size: 12px; line-height: 1.55; margin: 0; }
.settings-error { color: var(--text); font-size: 12px; line-height: 1.55; }
/* Error text darkened/lightened toward --text (the needs-styles pattern) so
   --error-text alone stays AA as small text on the card in both themes. */
.settings-error p { color: color-mix(in srgb, var(--error-text) 70%, var(--text)); margin: 6px 0; }
.settings-error .btn { margin-top: 6px; }
.settings-options { border-top: 1px solid var(--border); }
.settings-options label { display: flex; min-height: 66px; align-items: center; justify-content: space-between; gap: var(--s4); border-bottom: 1px solid var(--border); }
.settings-options label > span { display: grid; gap: 5px; }
.settings-options strong { font-size: 11px; }
.settings-options small { color: var(--muted); font-size: 9px; }
.settings-options select { min-width: 130px; min-height: 34px; padding: 0 9px; border: 1px solid var(--border2); border-radius: 8px; background: var(--panel-solid); color: var(--text); font-size: 10px; }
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
@media (max-width: 680px) {
  .section-heading h2 { font-size: 18px; }
  .settings-layout { grid-template-columns: 1fr; }
  .settings-nav-list { display: flex; flex-wrap: wrap; }
  .settings-options label { align-items: flex-start; flex-direction: column; padding: 10px 0; }
  .settings-options select { width: 100%; }
  .settings-company-row { align-items: flex-start; flex-direction: column; gap: var(--s1); }
}
`;
