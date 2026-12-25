// Scoped styles for the Report rules catalogue. Design tokens (--ad-*)
// inherit from the Admin hub (.admin-hub) in light and dark themes; nothing
// here changes global styles or resets elements outside the page/drawer.
export default `
.admin-rules-page {
  display: grid;
  gap: 14px;
  min-width: 0;
  color: var(--ad-ink, #142340);
}
.admin-rules-page [hidden] { display: none !important; }
.admin-rules-page :is(a, button, input, select, summary):focus-visible,
dialog.rules-drawer :is(a, button, summary):focus-visible {
  outline: 3px solid var(--focus, #5993fa);
  outline-offset: 3px;
}
.admin-rules-page .btn {
  min-height: 44px;
  padding: 0 14px;
  border: 1px solid var(--ad-line, #e1e7f0);
  border-radius: 10px;
  background: var(--ad-paper, #ffffff);
  color: var(--ad-ink, #142340);
  box-shadow: var(--ad-shadow, 0 1px 2px #142c5105);
  font: inherit;
  font-size: .9rem;
  font-weight: 560;
  cursor: pointer;
}
.admin-rules-page .btn:hover { background: var(--ad-mist, #f0f4fb); color: var(--ad-blue, #295adc); }
.admin-rules-page .btn:disabled { opacity: .48; cursor: not-allowed; }
.admin-rules-page h1 {
  margin: 0;
  font-family: inherit;
  font-size: clamp(1.75rem, 2.5vw, 2.15rem);
  font-weight: 695;
  line-height: 1.2;
  letter-spacing: -.045em;
  color: var(--ad-ink, #142340);
  overflow-wrap: anywhere;
}
.rules-head { display: grid; gap: 6px; min-width: 0; }
.rules-intro {
  margin: 0;
  max-width: 78ch;
  color: var(--ad-sub, #556680);
  font-size: .92rem;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.rules-count {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  margin: 2px 0 0;
  color: var(--ad-ink, #142340);
  font-size: .86rem;
  font-weight: 600;
  line-height: 1.45;
}
.rules-count-sep { color: var(--ad-sub, #556680); }
.rules-editable-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  max-width: 100%;
  padding: 0 12px;
  border: 1px solid var(--ad-line, #e1e7f0);
  border-radius: 999px;
  background: var(--ad-paper, #ffffff);
  color: var(--ad-ink, #142340);
  font: inherit;
  font-size: .84rem;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}
.rules-editable-toggle:hover { background: var(--ad-mist, #f0f4fb); }
.rules-editable-toggle[aria-pressed='true'] {
  border-color: var(--ad-blue, #295adc);
  background: var(--ad-shade, #e8efff);
  color: var(--ad-blue, #295adc);
  box-shadow: inset 0 0 0 1px var(--ad-blue, #295adc);
}
.rules-toggle-mark { flex: none; font-size: .95rem; line-height: 1; }

.rules-tools {
  display: grid;
  gap: 12px;
  min-width: 0;
  padding: 16px 18px;
}
.rules-search { display: grid; gap: 5px; min-width: 0; }
.rules-search label { color: var(--ad-ink, #142340); font-size: .88rem; font-weight: 650; }
.admin-rules-page .rules-search input[type='search'] {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  padding: 0 12px;
  border: 1px solid color-mix(in srgb, var(--ad-sub, #556680) 45%, var(--ad-paper, #ffffff));
  border-radius: 10px;
  background: var(--ad-paper, #ffffff);
  color: var(--ad-ink, #142340);
  font: inherit;
  font-size: .92rem;
}
.rules-search-hint { margin: 0; color: var(--ad-sub, #556680); font-size: .8rem; line-height: 1.45; }

.rules-filters-toggle {
  display: none;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  min-height: 44px;
  padding: 0 12px;
  border: 1px solid color-mix(in srgb, var(--ad-sub, #556680) 45%, var(--ad-paper, #ffffff));
  border-radius: 10px;
  background: var(--ad-paper, #ffffff);
  color: var(--ad-ink, #142340);
  font: inherit;
  font-size: .88rem;
  font-weight: 650;
  text-align: left;
  cursor: pointer;
}
.rules-filters-toggle-count { color: var(--ad-sub, #556680); font-size: .8rem; font-weight: 600; }

.rules-filters {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 10px 12px;
  align-items: end;
  min-width: 0;
}
.rules-field { display: grid; gap: 4px; min-width: 0; }
.rules-field label { color: var(--ad-ink, #142340); font-size: .8rem; font-weight: 650; }
.admin-rules-page .rules-field select {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  max-width: 100%;
  padding: 0 30px 0 10px;
  border: 1px solid color-mix(in srgb, var(--ad-sub, #556680) 45%, var(--ad-paper, #ffffff));
  border-radius: 10px;
  background-color: var(--ad-paper, #ffffff);
  background-image: linear-gradient(45deg, transparent 50%, var(--ad-sub, #556680) 50%), linear-gradient(135deg, var(--ad-sub, #556680) 50%, transparent 50%);
  background-position: calc(100% - 16px) 52%, calc(100% - 11px) 52%;
  background-size: 5px 5px;
  background-repeat: no-repeat;
  color: var(--ad-ink, #142340);
  font: inherit;
  font-size: .86rem;
  font-weight: 560;
}

.rules-summary-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  min-width: 0;
}
.rules-summary {
  margin: 0;
  color: var(--ad-ink, #142340);
  font-size: .86rem;
  font-weight: 600;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.rules-active {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  min-width: 0;
}
.rules-chip {
  display: inline-block;
  max-width: 100%;
  padding: 4px 9px;
  border: 1px solid var(--ad-line, #e1e7f0);
  border-radius: 999px;
  background: var(--ad-mist, #f0f4fb);
  color: var(--ad-ink, #142340);
  font-size: .78rem;
  font-weight: 600;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.rules-clear-all { flex: none; }

.rules-empty, .rules-state {
  display: grid;
  gap: 10px;
  min-width: 0;
  padding: 18px 20px;
}
.rules-empty p, .rules-state p { margin: 0; overflow-wrap: anywhere; }
.rules-empty-title { color: var(--ad-ink, #142340); font-size: .96rem; font-weight: 650; }
.rules-error-text { color: var(--ad-danger, #b42318); font-size: .92rem; font-weight: 600; }
.rules-state .btn, .rules-empty .btn { justify-self: start; }
.rules-busy-list {
  display: grid;
  gap: 9px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.rules-busy-list li {
  height: 48px;
  border: 1px solid var(--ad-line, #e1e7f0);
  border-radius: 10px;
  background: linear-gradient(90deg, var(--ad-mist, #f0f4fb), var(--ad-paper, #ffffff), var(--ad-mist, #f0f4fb));
}
.rules-denied { display: grid; gap: 12px; padding: 18px 20px; }
.rules-denied p { margin: 0; color: var(--ad-ink, #142340); font-weight: 600; }
.rules-denied a {
  justify-self: start;
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 0 14px;
  border: 1px solid var(--ad-line, #e1e7f0);
  border-radius: 10px;
  background: var(--ad-paper, #ffffff);
  color: var(--ad-blue, #295adc);
  font-weight: 650;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.rules-results { display: grid; gap: 10px; min-width: 0; }
.rules-group-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px 12px;
  margin: 8px 2px 0;
  min-width: 0;
}
.rules-group-head h3 {
  margin: 0;
  color: var(--ad-ink, #142340);
  font-size: 1rem;
  font-weight: 680;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.rules-group-count { color: var(--ad-sub, #556680); font-size: .8rem; font-weight: 600; white-space: nowrap; }
.rules-columns {
  display: grid;
  grid-template-columns: minmax(0, 1.8fr) minmax(110px, .9fr) minmax(130px, .95fr) minmax(110px, .8fr);
  gap: 12px;
  padding: 0 14px;
  color: var(--ad-sub, #556680);
  font-size: .76rem;
  font-weight: 650;
  letter-spacing: .02em;
}
.rule-list { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; min-width: 0; }
.rule-row {
  display: grid;
  grid-template-columns: minmax(0, 1.8fr) minmax(110px, .9fr) minmax(130px, .95fr) minmax(110px, .8fr);
  gap: 12px;
  align-items: start;
  min-width: 0;
  padding: 12px 14px;
  border: 1px solid var(--ad-line, #e1e7f0);
  border-radius: 12px;
  background: var(--ad-paper, #ffffff);
  box-shadow: var(--ad-shadow, 0 1px 2px #142c5105);
}
.rule-cell { display: grid; gap: 2px; align-content: start; min-width: 0; overflow-wrap: anywhere; font-size: .86rem; color: var(--ad-ink, #142340); }
.rule-cell-value { min-width: 0; overflow-wrap: anywhere; line-height: 1.45; }
.rule-cell-label {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  border: 0;
}
.rule-name-button {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas: 'name chevron' 'context chevron';
  gap: 2px 8px;
  width: 100%;
  min-height: 44px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ad-ink, #142340);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.rule-name {
  grid-area: name;
  color: var(--ad-ink, #142340);
  font-size: .96rem;
  font-weight: 680;
  line-height: 1.35;
  text-decoration: underline;
  text-decoration-color: color-mix(in srgb, var(--ad-ink, #142340) 45%, transparent);
  text-underline-offset: 2px;
  overflow-wrap: anywhere;
}
.rule-context {
  grid-area: context;
  color: var(--ad-sub, #556680);
  font-size: .8rem;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.rule-chevron {
  grid-area: chevron;
  align-self: center;
  color: var(--ad-sub, #556680);
  font-size: 1.25rem;
  line-height: 1;
}
.rule-name-button:hover .rule-name { color: var(--ad-blue, #295adc); }
.rule-editable {
  justify-self: start;
  display: inline-block;
  margin-top: 4px;
  padding: 2px 7px;
  border: 1px solid color-mix(in srgb, var(--ad-teal, #008472) 38%, var(--ad-paper, #ffffff));
  border-radius: 6px;
  background: var(--ad-paper, #ffffff);
  color: var(--ad-teal, #008472);
  font-size: .75rem;
  font-weight: 650;
  line-height: 1.4;
}

.rules-pagination {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  min-width: 0;
  padding-top: 2px;
}
.rules-range { margin: 0; color: var(--ad-ink, #142340); font-size: .86rem; font-weight: 600; }
.rules-page-buttons { display: flex; flex-wrap: wrap; gap: 8px; }
.rules-page-buttons .btn { min-width: 44px; }

.rules-filter-notice { margin: 0; color: var(--ad-blue, #295adc); font-size: .82rem; font-weight: 600; line-height: 1.45; overflow-wrap: anywhere; }
.rules-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  border: 0;
}

dialog.rules-drawer {
  position: fixed;
  inset: 0 0 0 auto;
  margin: 0;
  width: min(480px, 100vw);
  max-width: 100vw;
  height: 100dvh;
  max-height: 100dvh;
  padding: 0;
  border: 0;
  border-left: 1px solid var(--ad-line, #e1e7f0);
  border-radius: 0;
  background: var(--ad-paper, #ffffff);
  color: var(--ad-ink, #142340);
  box-shadow: -12px 0 32px #07183233;
  font-family: Inter, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
  font-size: 16px;
  line-height: 1.45;
  overflow: hidden;
}
dialog.rules-drawer[open] { display: flex; flex-direction: column; }
dialog.rules-drawer::backdrop { background: #07183266; backdrop-filter: blur(2px); }
.rules-drawer-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  flex: none;
  padding: 16px 18px;
  border-bottom: 1px solid var(--ad-line, #e1e7f0);
  background: var(--ad-paper, #ffffff);
}
.rules-drawer-head h2 {
  margin: 0;
  color: var(--ad-ink, #142340);
  font-size: 1.14rem;
  font-weight: 680;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.rules-drawer-head h2:focus-visible { outline: 3px solid var(--focus, #5993fa); outline-offset: 3px; }
.rules-drawer-close {
  flex: none;
  min-height: 44px;
  min-width: 44px;
  padding: 0 12px;
  border: 1px solid color-mix(in srgb, var(--ad-sub, #556680) 45%, var(--ad-paper, #ffffff));
  border-radius: 10px;
  background: var(--ad-paper, #ffffff);
  color: var(--ad-ink, #142340);
  font: inherit;
  font-size: .86rem;
  font-weight: 650;
  cursor: pointer;
}
.rules-drawer-close:hover { background: var(--ad-mist, #f0f4fb); color: var(--ad-blue, #295adc); }
.rules-drawer-body {
  display: grid;
  gap: 16px;
  flex: 1;
  min-height: 0;
  overflow: auto;
  align-content: start;
  padding: 16px 18px 24px;
}
.rules-meta {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 14px;
  margin: 0;
  min-width: 0;
}
.rules-meta div { display: grid; gap: 2px; min-width: 0; }
.rules-meta dt {
  color: var(--ad-sub, #556680);
  font-size: .75rem;
  font-weight: 650;
  letter-spacing: .04em;
  text-transform: uppercase;
}
.rules-meta dd { margin: 0; color: var(--ad-ink, #142340); font-size: .88rem; line-height: 1.45; overflow-wrap: anywhere; }
.rules-section { display: grid; gap: 6px; min-width: 0; }
.rules-section h3 { margin: 0; color: var(--ad-ink, #142340); font-size: .96rem; font-weight: 680; line-height: 1.35; }
.rules-section p { margin: 0; color: var(--ad-ink, #142340); font-size: .88rem; line-height: 1.55; overflow-wrap: anywhere; }
.rules-values { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; min-width: 0; }
.rules-value-card {
  display: grid;
  gap: 3px;
  min-width: 0;
  padding: 10px 12px;
  border: 1px solid var(--ad-line, #e1e7f0);
  border-radius: 10px;
  background: var(--ad-mist, #f0f4fb);
}
.rules-value-label { margin: 0; color: var(--ad-sub, #556680); font-size: .78rem; font-weight: 650; }
.rules-value-text { margin: 0; color: var(--ad-ink, #142340); font-size: .94rem; font-weight: 650; line-height: 1.4; overflow-wrap: anywhere; white-space: pre-wrap; }
.rules-value-state { margin: 0; color: var(--ad-sub, #556680); font-size: .82rem; font-weight: 600; }
.rules-warning {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--ad-amber, #b35210) 42%, var(--ad-line, #e1e7f0));
  border-left: 4px solid var(--ad-amber, #b35210);
  border-radius: 9px;
  background: color-mix(in srgb, var(--ad-amber, #b35210) 9%, var(--ad-paper, #ffffff));
  color: var(--ad-ink, #142340);
  font-size: .88rem;
  font-weight: 650;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.rules-no-effect { margin: 0; color: var(--ad-ink, #142340); font-size: .88rem; font-weight: 650; }
.rules-effective { margin: 0; color: var(--ad-ink, #142340); font-size: .86rem; line-height: 1.5; overflow-wrap: anywhere; }
.rules-action-link {
  justify-self: start;
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 0 14px;
  border: 1px solid var(--ad-blue, #295adc);
  border-radius: 10px;
  background: var(--ad-paper, #ffffff);
  color: var(--ad-blue, #295adc);
  font-size: .88rem;
  font-weight: 650;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.rules-action-link:hover { background: var(--ad-shade, #e8efff); }
.rules-technical { display: grid; gap: 6px; min-width: 0; padding-top: 10px; border-top: 1px solid var(--ad-line, #e1e7f0); }
.rules-technical summary {
  display: flex;
  align-items: center;
  min-height: 44px;
  color: var(--ad-ink, #142340);
  font-size: .88rem;
  font-weight: 650;
  cursor: pointer;
}
.rules-tech-list { display: grid; gap: 8px; margin: 6px 0 0; padding: 0; min-width: 0; }
.rules-tech-list div { display: grid; gap: 2px; min-width: 0; }
.rules-tech-list dt { color: var(--ad-sub, #556680); font-size: .75rem; font-weight: 650; }
.rules-tech-list dd {
  margin: 0;
  color: var(--ad-ink, #142340);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: .78rem;
  line-height: 1.5;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.rules-register-notes { display: grid; gap: 6px; min-width: 0; margin-top: 10px; padding-top: 10px; border-top: 1px dashed var(--ad-line, #e1e7f0); }
.rules-register-notes h4 { margin: 0; color: var(--ad-ink, #142340); font-size: .82rem; font-weight: 650; }

@media (max-width: 1020px) {
  .rules-filters { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .rules-columns, .rule-row { grid-template-columns: minmax(0, 1.6fr) minmax(100px, .8fr) minmax(120px, .85fr) minmax(100px, .75fr); }
}
@media (max-width: 760px) {
  .rules-tools { padding: 14px; }
  .rules-filters-toggle { display: flex; }
  .rules-filters { display: none; grid-template-columns: minmax(0, 1fr); gap: 10px; }
  .rules-filters.is-open { display: grid; }
  .rules-columns { display: none; }
  .rule-row { grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 14px; }
  .rule-cell-label {
    position: static;
    width: auto;
    height: auto;
    margin: 0;
    overflow: visible;
    clip: auto;
    white-space: normal;
    color: var(--ad-sub, #556680);
    font-size: .75rem;
    font-weight: 650;
    letter-spacing: .04em;
    text-transform: uppercase;
  }
  .rules-summary-row { align-items: flex-start; }
  .rules-meta { grid-template-columns: minmax(0, 1fr); }
  .rules-values { grid-template-columns: minmax(0, 1fr); }
  dialog.rules-drawer { inset: 0; width: 100vw; max-width: 100vw; border-left: 0; }
  .rules-drawer-head { padding: 12px 14px; }
  .rules-drawer-body { padding: 14px 14px 24px; }
}
@media (prefers-reduced-motion: reduce) {
  .admin-rules-page .btn,
  .rules-editable-toggle,
  .rule-name-button,
  dialog.rules-drawer { transition: none !important; animation: none !important; }
}
`;
