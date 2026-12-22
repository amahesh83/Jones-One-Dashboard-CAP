export default `
.admin-settings-page { min-width: 0; }
.admin-settings-page [hidden] { display: none !important; }
.admin-settings-page .btn { min-height: 44px; }
.admin-settings-page input:not([type='checkbox']):not([type='radio']),
.admin-settings-page textarea { min-height: 44px; }
.admin-settings-page :is(button, input, textarea, a, summary):focus-visible {
  outline: 3px solid var(--focus, #5993fa);
  outline-offset: 2px;
}
.admin-settings-search { padding: 14px 18px; min-width: 0; }
.admin-settings-search-row { display: grid; gap: 7px; min-width: 0; }
.admin-settings-search-row > label { color: var(--ad-ink, #142340); font-size: .86rem; font-weight: 650; }
.admin-settings-search-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
.admin-settings-search-controls input {
  flex: 1 1 240px;
  width: 100%;
  max-width: 520px;
  min-width: 0;
}
.admin-settings-search-status { margin: 0; color: var(--ad-sub, #556680); font-size: .8rem; line-height: 1.5; overflow-wrap: anywhere; }
.admin-settings-results { display: grid; gap: 16px; min-width: 0; }
.admin-settings-group-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 12px;
  min-width: 0;
}
.admin-settings-group-head h2 { margin: 0; }
.admin-settings-group-count { color: var(--ad-sub, #556680); font-size: .78rem; font-weight: 600; }
.admin-settings-no-results { display: grid; gap: 8px; padding: 18px 20px; min-width: 0; }
.admin-settings-no-results p { margin: 0; color: var(--ad-ink, #142340); font-size: .9rem; line-height: 1.55; overflow-wrap: anywhere; }
.admin-settings-no-results .btn { justify-self: start; }
.admin-setting-badges {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
}
.admin-setting-c2v {
  display: inline-block;
  max-width: 100%;
  padding: 3px 8px;
  border: 1px solid color-mix(in srgb, var(--ad-teal, #008472) 32%, var(--ad-paper, #ffffff));
  border-radius: 6px;
  background: var(--ad-paper, #ffffff);
  color: var(--ad-teal, #008472);
  font-size: .76rem;
  font-weight: 650;
  line-height: 1.4;
  white-space: normal;
  overflow-wrap: anywhere;
}
.admin-setting-c2v.is-quarantined,
.admin-setting-c2v.is-readonly {
  border-color: color-mix(in srgb, var(--ad-amber, #b35210) 38%, var(--ad-paper, #ffffff));
  color: var(--ad-amber, #b35210);
}
.admin-setting-timing {
  margin: 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--ad-mist, #f0f4fb);
  color: var(--ad-ink, #142340);
  font-size: .83rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.admin-setting-quarantine {
  display: grid;
  gap: 6px;
  padding: 12px 14px;
  border: 1px solid color-mix(in srgb, var(--ad-amber, #b35210) 45%, var(--ad-line, #e1e7f0));
  border-left: 4px solid var(--ad-amber, #b35210);
  border-radius: 10px;
  background: color-mix(in srgb, var(--ad-amber, #b35210) 8%, var(--ad-paper, #ffffff));
  color: var(--ad-ink, #142340);
  min-width: 0;
}
.admin-setting-quarantine-title { margin: 0; color: var(--ad-ink, #142340); font-size: .95rem; font-weight: 700; line-height: 1.45; overflow-wrap: anywhere; }
.admin-setting-quarantine-reason { margin: 0; color: var(--ad-ink, #142340); font-size: .86rem; line-height: 1.5; overflow-wrap: anywhere; }
.admin-setting-quarantine-note { margin: 0; color: var(--ad-sub, #556680); font-size: .8rem; line-height: 1.5; overflow-wrap: anywhere; }
.admin-setting-quarantine.is-readonly {
  border-color: color-mix(in srgb, var(--ad-sub, #556680) 35%, var(--ad-line, #e1e7f0));
  border-left-color: var(--ad-sub, #556680);
  background: var(--ad-mist, #f0f4fb);
}
.admin-setting-readonly-meta { margin: 0; color: var(--ad-sub, #556680); font-size: .8rem; line-height: 1.5; overflow-wrap: anywhere; }
.admin-setting-technical { min-width: 0; }
.admin-setting-technical > summary {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 4px 2px;
  color: var(--ad-blue, #295adc);
  font-size: .82rem;
  font-weight: 600;
  cursor: pointer;
}
.admin-setting-technical-list {
  margin: 4px 0 0;
  padding: 10px 12px;
  border: 1px solid var(--ad-line, #e1e7f0);
  border-radius: 9px;
  background: var(--ad-bg, #f4f6fa);
  display: grid;
  gap: 6px;
  min-width: 0;
}
.admin-setting-technical-list div { min-width: 0; }
.admin-setting-technical-list dt { color: var(--ad-sub, #556680); font-size: .74rem; font-weight: 650; }
.admin-setting-technical-list dd { margin: 2px 0 0; font-size: .8rem; line-height: 1.45; overflow-wrap: anywhere; }
.admin-setting-technical-list code {
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: .76rem;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.admin-setting-field { display: grid; gap: 6px; min-width: 0; }
.admin-setting-field > label { color: var(--ad-sub, #556680); font-size: .8rem; font-weight: 600; }
.admin-setting-number-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.admin-setting-number-row input { width: 140px; max-width: 100%; min-width: 0; }
.admin-setting-unit { color: var(--ad-sub, #556680); font-size: .84rem; font-weight: 600; }
.admin-setting-field-hint,
.admin-setting-choice-note,
.admin-setting-examples { margin: 0; color: var(--ad-sub, #556680); font-size: .78rem; line-height: 1.5; overflow-wrap: anywhere; }
.admin-setting-examples { padding-left: 18px; display: grid; gap: 2px; }
.admin-setting-privacy-note {
  margin: 0;
  padding: 9px 11px;
  border: 1px solid color-mix(in srgb, var(--ad-blue, #295adc) 25%, var(--ad-line, #e1e7f0));
  border-radius: 9px;
  background: var(--ad-shade, #e8efff);
  color: var(--ad-ink, #142340);
  font-size: .8rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.admin-setting-field-error { margin: 0; color: var(--ad-danger, #b42318); font-size: .8rem; font-weight: 600; line-height: 1.5; overflow-wrap: anywhere; }
.admin-setting-error-link { color: inherit; text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
.admin-setting-field input[aria-invalid='true'],
.admin-setting-field textarea[aria-invalid='true'] { border-color: var(--ad-danger, #b42318); }
.admin-setting-choices[aria-invalid='true'] { outline: 2px solid var(--ad-danger, #b42318); outline-offset: 4px; border-radius: 8px; }
.admin-setting-choice { min-height: 44px; padding: 4px 2px; cursor: pointer; }
.admin-setting-choice input { margin: 0; flex: none; }
.admin-setting-editor input[type='radio'] {
  width: 18px;
  height: 18px;
  accent-color: #2c66ed;
  box-shadow: none;
}
.admin-setting-choice input:disabled + span { color: var(--ad-sub, #556680); }
.admin-setting-explanation { display: grid; gap: 0; min-width: 0; }
.admin-setting-explanation-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: fit-content;
  max-width: 100%;
  min-height: 44px;
  padding: 6px 12px;
  border: 1px solid var(--ad-line, #e1e7f0);
  border-radius: 9px;
  background: var(--ad-paper, #ffffff);
  color: var(--ad-blue, #295adc);
  font: inherit;
  font-size: .83rem;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}
.admin-setting-explanation-toggle:hover { background: var(--ad-mist, #f0f4fb); }
.admin-setting-explanation-icon { font-weight: 700; line-height: 1; }
.admin-setting-explanation-panel {
  margin-top: 8px;
  padding: 12px 14px;
  border: 1px solid var(--ad-line, #e1e7f0);
  border-radius: 10px;
  background: var(--ad-bg, #f4f6fa);
  color: var(--ad-ink, #142340);
  min-width: 0;
}
.admin-setting-explanation-panel h4 { margin: 0 0 8px; }
.admin-setting-explanation-list { margin: 0; display: grid; gap: 8px; }
.admin-setting-explanation-list div { min-width: 0; }
.admin-setting-explanation-list dt { color: var(--ad-sub, #556680); font-size: .76rem; font-weight: 650; }
.admin-setting-explanation-list dd { margin: 2px 0 0; font-size: .83rem; line-height: 1.55; overflow-wrap: anywhere; }
.admin-setting-explanation-caveat {
  margin: 10px 0 0;
  padding-top: 8px;
  border-top: 1px solid var(--ad-line, #e1e7f0);
  color: var(--ad-ink, #142340);
  font-size: .82rem;
  font-weight: 600;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
@media (max-width: 560px) {
  .admin-settings-search { padding: 14px; }
  .admin-settings-search-controls { align-items: stretch; }
  .admin-settings-search-controls input { flex-basis: 100%; max-width: 100%; }
  .admin-settings-search-controls .btn { width: 100%; }
  .admin-setting-badges { justify-content: flex-start; }
  .admin-setting-quarantine { padding: 11px 12px; }
  .admin-setting-explanation-toggle { width: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .admin-settings-page .btn,
  .admin-settings-page .admin-setting-explanation-toggle { transition: none !important; }
}
`;
