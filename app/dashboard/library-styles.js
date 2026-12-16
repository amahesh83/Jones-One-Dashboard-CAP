// Unique styles for the Reports library, imported by library.jsx like area-page.jsx imports
// area-page-styles.js. Layout tokens and the panel / report-card / upcoming-link classes come
// from styles.css; everything prefixed `library-` here is local to this screen.
export default `
.library-intro { max-width: 720px; margin: 0 0 var(--s5); }
.library-areas { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s4); align-items: start; }
.library-area-card { min-width: 0; padding: var(--s5); }
.library-area-heading { display: flex; min-width: 0; align-items: flex-start; gap: var(--s3); padding-bottom: var(--s3); border-bottom: 1px solid var(--border); }
.library-area-icon { display: grid; width: 29px; height: 29px; flex: 0 0 29px; place-items: center; border-radius: 8px; background: var(--accent-soft); color: var(--accent-strong); font-size: 15px; font-weight: 750; }
.library-area-heading h2 { min-width: 0; margin: 0 0 2px; font-size: 15px; font-weight: 750; overflow-wrap: anywhere; }
.library-area-blurb { margin: 0; }
.library-area-count { margin-left: auto; flex: 0 0 auto; padding: 4px 7px; border-radius: 999px; background: var(--surface-soft); color: var(--muted); font-size: 10px; font-weight: 700; white-space: nowrap; font-variant-numeric: tabular-nums; }
.library-reports { display: grid; gap: var(--s2); margin: var(--s3) 0 0; padding: 0; list-style: none; }
.library-report { width: 100%; }
.library-report-copy { display: grid; min-width: 0; gap: 5px; }
.library-report-copy small { overflow-wrap: anywhere; }
.library-empty { margin: var(--s3) 0 0; }
.library-coming-later { margin-top: var(--s3); padding-top: var(--s3); border-top: 1px solid var(--border); }
.library-coming-later summary { cursor: pointer; font-size: 12px; font-weight: 700; color: var(--muted); }
.library-more { margin-top: var(--s4); }
.library-more .library-coming-later { margin-top: 0; }
@media (max-width: 980px) {
  .library-areas { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 680px) {
  .library-area-card { padding: var(--s4); }
}
@media (max-width: 360px) {
  .library-area-heading { display: grid; grid-template-columns: 29px minmax(0, 1fr); column-gap: var(--s2); row-gap: var(--s2); }
  .library-area-count { grid-column: 2; grid-row: 2; justify-self: start; margin-left: 0; }
}
`;
