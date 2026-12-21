export default `
.users-access-page { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
.users-access-head { margin: 0; align-items: flex-start; }
.users-access-head p { margin: 5px 0 0; color: var(--ad-sub, #556680); font-size: .875rem; line-height: 1.55; max-width: 76ch; }
.users-access-intro { max-width: 100%; margin: 0; padding: 17px 21px; }
.users-access-intro p, .users-access-status, .users-access-muted, .users-access-page-more { margin: 6px 0 0; color: var(--ad-sub, #556680); font-size: .84rem; line-height: 1.55; }
.users-access-intro p:first-child { margin-top: 0; }
.users-access-toolbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px 16px; margin: 0; padding: 16px 20px; }
.users-access-toolbar h2 { margin: 0; }
.users-access-toolbar p { margin: 3px 0 0; color: var(--ad-sub, #556680); font-size: .8rem; }
.users-access-page button:disabled { cursor: not-allowed; opacity: .48; }
.users-access-page-more { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.users-access-add { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: end; gap: 12px 16px; margin: 0; padding: 20px 22px; }
.users-access-add > div { grid-column: 1 / -1; }
.users-access-add h2 { margin: 0; }
.users-access-add p { margin: 4px 0 0; color: var(--ad-sub, #556680); font-size: .82rem; line-height: 1.5; }
.users-access-add > label:not(.users-access-toggle) { display: grid; gap: 6px; min-width: 0; color: var(--ad-sub, #556680); font-size: .8rem; font-weight: 600; }
.users-access-add input:not([type='checkbox']), .users-access-add select { width: 100%; min-width: 0; max-width: 100%; padding: 0 14px; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 10px; background-color: var(--ad-paper, #ffffff); color: var(--ad-ink, #142340); box-shadow: var(--ad-shadow); font: inherit; font-size: .9rem; }
.users-access-add > .users-access-muted, .users-access-add > [role='status'], .users-access-add > [role='alert'] { grid-column: 1 / -1; }
.users-access-error, .users-access-error-panel { color: var(--ad-danger, #b42318); font-size: .86rem; line-height: 1.55; }
.users-access-error-panel { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0; padding: 13px 16px; border: 1px solid color-mix(in srgb, var(--ad-danger, #b42318) 35%, var(--ad-line, #e1e7f0)); border-radius: 11px; background: color-mix(in srgb, var(--ad-danger, #b42318) 7%, var(--ad-paper, #ffffff)); }
.users-access-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)); gap: 14px; min-width: 0; }
.users-access-card { min-width: 0; padding: 18px 20px; }
.users-access-card-heading { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 12px; }
.users-access-card-heading > div { min-width: 0; }
.users-access-card-heading h3 { margin: 0; font-size: 1rem; overflow-wrap: anywhere; }
.users-access-card-heading p { margin: 3px 0 0; color: var(--ad-sub, #556680); font-size: .8rem; }
.users-access-state { display: inline-flex; align-items: center; gap: 6px; flex: 0 0 auto; padding: 3px 8px; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 6px; font-size: .78rem; font-weight: 600; white-space: nowrap; }
.users-access-state.is-enabled { color: var(--ad-teal, #008472); border-color: color-mix(in srgb, var(--ad-teal, #008472) 30%, var(--ad-paper, #ffffff)); background: var(--ad-paper, #ffffff); }
.users-access-state.is-disabled { color: var(--ad-amber, #b35210); border-color: color-mix(in srgb, var(--ad-amber, #b35210) 30%, var(--ad-paper, #ffffff)); background: var(--ad-paper, #ffffff); }
.users-access-summary { display: grid; gap: 4px; min-width: 0; margin-top: 14px; padding: 10px 12px; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 10px; background: var(--ad-mist, #f0f4fb); }
.users-access-summary h4 { margin: 0; color: var(--ad-sub, #556680); font-size: .77rem; font-weight: 650; letter-spacing: .09em; text-transform: uppercase; }
.users-access-summary p { margin: 0; color: var(--ad-ink, #142340); font-size: .84rem; line-height: 1.45; overflow-wrap: anywhere; }
.users-access-summary .users-access-summary-pending { color: var(--ad-amber, #b35210); font-size: .78rem; font-weight: 600; }
.users-access-editor { display: grid; justify-items: start; gap: 9px; margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--ad-line, #e1e7f0); min-width: 0; }
.users-access-editor > label:not(.users-access-toggle), .users-access-search { color: var(--ad-sub, #556680); font-size: .8rem; font-weight: 600; }
.users-access-editor select, .users-access-search input { min-height: 41px; min-width: 0; max-width: 100%; padding: 0 14px; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 10px; background-color: var(--ad-paper, #ffffff); color: var(--ad-ink, #142340); box-shadow: var(--ad-shadow); font: inherit; font-size: .9rem; }
.users-access-editor select { min-width: 140px; }
.users-access-toggle, .users-access-choice-list label { display: flex; align-items: center; gap: 9px; min-height: 30px; font-size: .86rem; color: var(--ad-ink, #142340); }
.users-access-page input[type='checkbox'] { width: 18px; height: 18px; accent-color: #2c66ed; }
.users-access-editor h4 { margin: 0; }
.users-access-grants { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; list-style: none; }
.users-access-grants li { padding: 3px 7px; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 6px; background: var(--ad-paper, #ffffff); font: .78rem ui-monospace, SFMono-Regular, Consolas, monospace; overflow-wrap: anywhere; }
.users-access-muted { margin: 0; font-size: .8rem; }
.users-access-choice-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 140px), 1fr)); gap: 3px 12px; width: 100%; min-width: 0; max-height: 260px; overflow-y: auto; margin: 0; padding: 10px; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 10px; scrollbar-width: thin; }
.users-access-choice-list legend { padding: 0 5px; color: var(--ad-sub, #556680); font-size: .8rem; font-weight: 600; }
.users-access-choice-list:disabled { opacity: .65; }
.users-access-search { display: grid; gap: 6px; max-width: 440px; min-width: 0; margin: 0; }
.users-access-search input { width: 100%; }
.users-access-feedback { margin: 8px 0 0; color: var(--ad-sub, #556680); font-size: .8rem; line-height: 1.5; overflow-wrap: anywhere; }
@media (max-width: 630px) {
  .users-access-intro, .users-access-add, .users-access-card, .users-access-toolbar { padding: 16px; }
  .users-access-toolbar { align-items: flex-start; flex-direction: column; }
  .users-access-card-heading { align-items: flex-start; flex-direction: column; }
  .users-access-choice-list { grid-template-columns: minmax(0, 1fr); }
  .users-access-add { grid-template-columns: minmax(0, 1fr); }
}
@media (prefers-reduced-motion: reduce) {
  .users-access-page button { transition: none !important; }
}
`;
