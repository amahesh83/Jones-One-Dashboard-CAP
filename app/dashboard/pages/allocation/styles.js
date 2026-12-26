export default `
.allocation {
  container-type: inline-size;
  min-width: 0;
  max-width: 100%;
  color: var(--text, var(--ink, inherit));
  font-variant-numeric: tabular-nums lining-nums;
  overflow-wrap: anywhere;
}
.allocation *,
.allocation *::before,
.allocation *::after { box-sizing: border-box; }
.allocation :focus-visible { outline: 3px solid var(--focus, var(--accent, #235eeb)); outline-offset: 2px; }
.allocation .allocation-intro {
  display: grid;
  gap: 5px;
  margin: 0 0 14px;
  padding: 14px 18px;
  border-radius: 14px;
  font-size: 13px;
  line-height: 1.5;
}
.allocation .allocation-intro p { margin: 0; }
.allocation .allocation-synthetic {
  font-weight: 700;
  color: var(--warning, #b35210);
}
.allocation .allocation-scope-line { color: var(--text, var(--ink, inherit)); }
.allocation .allocation-scope-line strong { font-weight: 700; }
.allocation .allocation-version {
  color: var(--text-muted-strong, var(--sub, var(--muted)));
  font-size: 12px;
}
.allocation .allocation-status {
  margin: 8px 0;
  color: var(--text-muted-strong, var(--sub, var(--muted)));
  font-size: 13px;
  line-height: 1.55;
}
.allocation .allocation-error {
  margin: 8px 0 14px;
  padding: 11px 13px;
  border: 1px solid color-mix(in srgb, var(--bad, var(--error, #b42318)) 40%, var(--line, var(--border, #e1e8f2)));
  border-radius: 10px;
  color: var(--bad, var(--error, #b42318));
  font-size: 13px;
  line-height: 1.55;
}
.allocation .allocation-error button {
  margin-left: 6px;
  min-height: 34px;
  padding: 0 10px;
  border: 1px solid var(--line-strong, var(--border2, var(--border, #dce4f1)));
  border-radius: 8px;
  background: var(--surface, var(--panel-solid, var(--paper, #ffffff)));
  color: var(--text, var(--ink, inherit));
  cursor: pointer;
  font: inherit;
  font-weight: 600;
  text-decoration: underline;
}
.allocation .allocation-section { margin: 0 0 22px; min-width: 0; }
.allocation .allocation-section > h2 {
  margin: 0 0 5px;
  font-size: 18px;
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: -.45px;
  color: var(--text, var(--ink, inherit));
}
.allocation .allocation-section > h3 { margin: 0 0 4px; font-size: 15px; font-weight: 700; }
.allocation .allocation-section-note {
  margin: 0 0 10px;
  color: var(--text-muted-strong, var(--sub, var(--muted)));
  font-size: 12px;
  line-height: 1.55;
}
.allocation .allocation-conservation {
  margin: 0 0 8px;
  padding: 9px 12px;
  border: 1px solid var(--line, var(--border, #e1e8f2));
  border-radius: 10px;
  background: var(--surface-soft, var(--mist, var(--panel2)));
  font-size: 12px;
  line-height: 1.55;
}
.allocation .allocation-scroll-cue {
  margin: 0 0 6px;
  color: var(--text-muted-strong, var(--sub, var(--muted)));
  font-size: 12px;
  line-height: 1.45;
}
.allocation .allocation-table-block { min-width: 0; max-width: 100%; }
.allocation .allocation-table-wrap {
  position: relative;
  max-width: 100%;
  min-width: 0;
  overflow-x: auto;
  overscroll-behavior-inline: contain;
  border: 1px solid var(--line, var(--border, #e1e8f2));
  border-radius: 12px;
  background: var(--surface, var(--panel-solid, var(--paper, #ffffff)));
}
.allocation .report-rows-table-wrap { position: relative; }
.allocation .allocation-table-wrap:focus-visible {
  outline: 3px solid var(--focus, var(--accent, #235eeb));
  outline-offset: 2px;
}
.allocation .allocation-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  line-height: 1.45;
}
.allocation .allocation-table th,
.allocation .allocation-table td {
  padding: 9px 12px;
  border-top: 1px solid var(--line, var(--border, #e1e8f2));
  text-align: left;
  vertical-align: top;
}
.allocation .allocation-table thead th {
  border-top: 0;
  color: var(--text-muted-strong, var(--sub, var(--muted)));
  font-size: 12px;
  font-weight: 700;
  background: var(--surface-soft, var(--mist, var(--panel2)));
  white-space: nowrap;
}
.allocation .allocation-table tbody th { font-weight: 600; }
.allocation .allocation-table .amount { text-align: right; }
.allocation .allocation-value { white-space: normal; }
.allocation .allocation-num {
  display: inline-block;
  max-width: 100%;
  white-space: nowrap;
  font-variant-numeric: tabular-nums lining-nums;
}
.allocation .allocation-missing { color: var(--text-muted-strong, var(--sub, var(--muted))); }
.allocation .allocation-notes { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.allocation .allocation-note {
  padding: 11px 13px;
  border: 1px solid var(--line, var(--border, #e1e8f2));
  border-radius: 10px;
  background: var(--surface-soft, var(--mist, var(--panel2)));
  font-size: 12px;
  line-height: 1.55;
}
.allocation .allocation-note.warn {
  border-color: color-mix(in srgb, var(--warning, #b35210) 45%, var(--line, var(--border, #e1e8f2)));
}
.allocation .allocation-note-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 8px;
  margin-bottom: 3px;
}
.allocation .allocation-note-head strong { font-weight: 700; }
.allocation .allocation-note code {
  font-size: 12px;
  color: var(--text-muted-strong, var(--sub, var(--muted)));
}
.allocation .allocation-note p { margin: 0; }
.allocation .allocation-exports { display: grid; gap: 10px; min-width: 0; }
.allocation .allocation-export-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  padding: 12px 14px;
  border: 1px solid var(--line, var(--border, #e1e8f2));
  border-radius: 12px;
  background: var(--surface, var(--panel-solid, var(--paper, #ffffff)));
}
.allocation .allocation-export-group > span { min-width: 90px; font-weight: 600; }
.allocation .allocation-export-actions { display: flex; flex-wrap: wrap; gap: 8px; min-width: 0; }
.allocation .allocation-export-group button,
.allocation .allocation-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 40px;
  max-width: 100%;
  padding: 8px 13px;
  border: 1px solid var(--line-strong, var(--border2, var(--border, #dce4f1)));
  border-radius: 9px;
  background: var(--surface, var(--panel-solid, var(--paper, #ffffff)));
  color: var(--text, var(--ink, inherit));
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  text-align: center;
}
.allocation .allocation-export-group button:hover,
.allocation .allocation-button:hover {
  border-color: var(--accent, var(--blue, #295adc));
  background: var(--shade, var(--mist, #eef4ff));
  color: var(--accent, var(--blue, #295adc));
}
.allocation .allocation-primary {
  border-color: transparent;
  background: var(--accent, var(--blue, #295adc));
  color: #ffffff;
}
.allocation .allocation-primary:hover {
  border-color: transparent;
  background: var(--accent-strong, var(--blue, #1f4fc4));
  color: #ffffff;
}
:root[data-theme='dark'] .allocation .allocation-primary { color: #0b1425; }
.allocation .allocation-dialog-backdrop {
  position: fixed;
  inset: 0;
  z-index: 40;
  background: rgb(8 20 40 / 48%);
}
.allocation .allocation-dialog {
  position: fixed;
  top: 50%;
  left: 50%;
  z-index: 41;
  width: min(560px, 94vw);
  max-height: 92dvh;
  overflow: auto;
  transform: translate(-50%, -50%);
  padding: 20px 22px;
  border: 1px solid var(--line, var(--border, #e1e8f2));
  border-radius: 16px;
  background: var(--panel-solid, var(--surface, var(--paper, #ffffff)));
  color: var(--text, var(--ink, inherit));
  box-shadow: 0 25px 90px rgb(8 31 76 / 27%);
}
.allocation .allocation-dialog:focus { outline: none; }
.allocation .allocation-dialog h2 {
  margin: 0 0 6px;
  font-size: 18px;
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: -.45px;
}
.allocation .allocation-dialog-facts {
  display: grid;
  gap: 9px;
  margin: 12px 0 16px;
}
.allocation .allocation-dialog-facts > div {
  display: grid;
  gap: 2px;
  padding: 0 0 9px;
  border-bottom: 1px solid var(--line, var(--border, #e1e8f2));
}
.allocation .allocation-dialog-facts > div:last-child { border-bottom: 0; padding-bottom: 0; }
.allocation .allocation-dialog-facts dt {
  color: var(--text-muted-strong, var(--sub, var(--muted)));
  font-size: 12px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: .06em;
}
.allocation .allocation-dialog-facts dd { margin: 0; font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }
.allocation .allocation-dialog-facts code { font-size: 12px; overflow-wrap: anywhere; }
.allocation .allocation-dialog-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}
@container (max-width: 850px) {
  .allocation .allocation-intro { padding: 12px 14px; }
  .allocation .allocation-section > h2 { font-size: 17px; }
}
@container (max-width: 590px) {
  .allocation .allocation-intro { padding: 11px 12px; }
  .allocation .allocation-export-group { align-items: stretch; }
  .allocation .allocation-export-group > span { min-width: 100%; }
  .allocation .allocation-export-actions { width: 100%; }
  .allocation .allocation-export-group button { flex: 1 1 auto; min-height: 44px; }
  .allocation .allocation-button { min-height: 44px; }
  .allocation .allocation-dialog { padding: 16px 14px; }
  .allocation .allocation-dialog-actions { justify-content: stretch; }
  .allocation .allocation-dialog-actions .allocation-button { flex: 1 1 140px; }
  .allocation .allocation-table th,
  .allocation .allocation-table td { padding: 8px 9px; }
}
@media (prefers-reduced-motion: reduce) {
  .allocation *,
  .allocation *::before,
  .allocation *::after { transition: none; animation: none; }
}
.allocation .allocation-figure p { margin: 0; }
.allocation .allocation-figure .allocation-eur-value { font-size: 26px; font-weight: 700; }
.allocation-eur-value .eur-amount > span:first-child { font-size: inherit; }
.allocation .allocation-eur-value .eur-detail { font-size: 12px; }
`;
