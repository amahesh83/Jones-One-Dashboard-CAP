export default `
.business-areas { min-width: 0; color: var(--text); }
.business-areas-intro { max-width: 760px; margin: 0 0 20px; }
.business-areas-intro > p:last-child { margin: 0; color: var(--text-muted-strong); font-size: 13px; line-height: 1.55; }
.business-areas-intro .business-areas-eyebrow { margin: 0; color: var(--accent-strong); font-size: 10px; font-weight: 750; letter-spacing: .16em; }
.business-areas-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); align-items: stretch; gap: 14px; }
.business-area-card { display: flex; min-width: 0; flex-direction: column; padding: 16px; }
.business-area-heading { display: flex; min-width: 0; align-items: center; gap: 9px; padding-bottom: 11px; border-bottom: 1px solid var(--line); }
.business-area-heading h2 { min-width: 0; margin: 0; font-size: 15px; font-weight: 750; }
.business-area-icon { display: grid; width: 29px; height: 29px; flex: 0 0 29px; place-items: center; border-radius: 8px; background: var(--accent-soft); color: var(--accent-strong); font-size: 15px; font-weight: 750; }
.business-area-status { margin-left: auto; padding: 4px 7px; border-radius: 999px; background: var(--surface-soft); color: var(--text-muted-strong); font-size: 10px; font-weight: 700; white-space: nowrap; }
.business-area-status.is-available { background: var(--accent-soft); color: var(--accent-strong); }
.business-area-reports { display: grid; gap: 3px; margin: 9px -5px 12px; }
.business-area-report { display: flex; min-width: 0; min-height: 34px; align-items: center; justify-content: space-between; gap: 8px; padding: 5px 7px; border: 0; border-radius: 7px; background: transparent; color: var(--text); cursor: pointer; font-size: 12px; font-weight: 600; text-align: left; }
.business-area-report:hover { background: var(--surface-soft); color: var(--accent-strong); }
.business-area-report:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.business-area-arrow { color: var(--text-muted-strong); font-size: 20px; line-height: 1; }
.business-area-empty { min-height: 49px; margin: 13px 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.55; }
.business-area-planned { margin-top: auto; padding-top: 11px; border-top: 1px solid var(--line); }
.business-area-planned h3 { margin: 0 0 5px; font-size: 12px; font-weight: 750; }
.business-area-planned p { margin: 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.6; }
.business-area-planned .business-area-no-data { margin-top: 6px; color: var(--text-muted-strong); font-size: 11px; }
@media (max-width: 1100px) { .business-areas-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 680px) { .business-areas-grid { grid-template-columns: minmax(0, 1fr); gap: 10px; }.business-area-card { padding: 14px; } }
@media (max-width: 360px) { .business-area-heading { display: grid; grid-template-columns: 29px minmax(0, 1fr); column-gap: 9px; row-gap: 9px; }.business-area-icon { grid-column: 1; grid-row: 1; }.business-area-heading h2 { grid-column: 2; grid-row: 1; }.business-area-status { grid-column: 2; grid-row: 2; justify-self: start; margin-left: 0; } }
`;
