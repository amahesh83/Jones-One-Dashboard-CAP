// Jones One library / My favourites styles. Imported by library.jsx like the other screen
// modules import their style module; all selectors are prefixed `library-` or `favourites-`
// so they stay local to this slice and follow the shared theme tokens in styles.css.
export default `
.library, .favourites { min-width: 0; }
.library-head, .favourites-head { display: flex; min-width: 0; align-items: flex-start; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 18px; }
.library-head > div, .favourites-head > div { min-width: 0; }
.library-head .eyebrow, .favourites-head .eyebrow { margin: 0 0 6px; }
.library-head h1, .favourites-head h1 { margin: 0 0 8px; color: var(--text); font-size: clamp(1.75rem, 2.5vw, 2.15rem); font-weight: 695; line-height: 1.2; letter-spacing: -.045em; }
.library-intro { max-width: 720px; margin: 0; font-size: 13px; line-height: 1.55; }
.library-find { display: inline-flex; min-height: 41px; flex: 0 0 auto; align-items: center; justify-content: center; gap: 8px; padding: 0 14px; border: 1px solid var(--border2); border-radius: 10px; background: var(--panel-solid); color: var(--text); box-shadow: var(--shadow); cursor: pointer; font: inherit; font-size: 12px; font-weight: 650; white-space: nowrap; }
.library-find:hover { border-color: var(--accent); background: var(--surface-soft); }
.library-find:focus-visible, .library-tile:focus-visible, .library-report:focus-visible, .library-star:focus-visible,
.library-status-report:focus-visible, .library-quick:focus-visible, .library-empty-link:focus-visible {
  outline: 3px solid color-mix(in srgb, var(--focus, var(--accent)) 55%, transparent);
  outline-offset: 2px;
}
.library-ico { width: 19px; height: 19px; flex: none; stroke: currentColor; stroke-width: 1.75; fill: none; stroke-linecap: round; stroke-linejoin: round; }
.library-ico-small { width: 14px; height: 14px; }

.library-tiles { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 13px; margin: 0 0 18px; }
.library-tile {
  --tile-accent: var(--accent);
  position: relative; display: flex; min-width: 0; min-height: 178px; flex-direction: column; align-items: flex-start; gap: 9px;
  overflow: hidden; padding: 18px; border: 1px solid var(--border); border-radius: var(--r-card);
  background: var(--panel-solid); color: var(--text); box-shadow: var(--shadow);
  cursor: pointer; font: inherit; text-align: left; transition: transform .2s ease, box-shadow .2s ease, border-color .2s ease;
}
.library-tile::after { position: absolute; z-index: 0; top: -52px; right: -46px; width: 132px; height: 132px; border-radius: 50%; background: repeating-radial-gradient(circle at center, color-mix(in srgb, var(--tile-accent) 16%, transparent) 0 1px, transparent 1px 8px); content: ''; pointer-events: none; }
.library-tile:hover { transform: translateY(-3px); border-color: color-mix(in srgb, var(--tile-accent) 45%, var(--border)); box-shadow: 0 8px 24px color-mix(in srgb, var(--text) 13%, transparent); }
.library-tile > * { position: relative; z-index: 1; }
.library-tile-icon { display: grid; width: 43px; height: 43px; flex: none; place-items: center; border-radius: 14px; background: color-mix(in srgb, var(--tile-accent) 14%, var(--panel-solid)); color: color-mix(in srgb, var(--tile-accent) 78%, var(--text)); }
.library-tile strong { font-size: 16px; font-weight: 650; line-height: 1.2; letter-spacing: -.02em; overflow-wrap: anywhere; }
.library-tile small { color: var(--muted); font-size: 12px; font-weight: 430; line-height: 1.45; overflow-wrap: anywhere; }
.library-tile-count { display: inline-flex; margin-top: auto; align-items: center; gap: 6px; color: color-mix(in srgb, var(--tile-accent) 52%, var(--text)); font-size: 12px; font-weight: 650; }
.library-tile-procurement { --tile-accent: var(--chart-1); }
.library-tile-payables { --tile-accent: var(--chart-2); }
.library-tile-projects { --tile-accent: var(--chart-3); }
.library-tile-suppliers { --tile-accent: var(--chart-4); }
.library-tile-group-finance { --tile-accent: var(--chart-5); }

.library-areas { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 15px; align-items: start; }
.library-area-card { min-width: 0; padding: 21px 23px; }
.library-area-heading { display: flex; min-width: 0; align-items: flex-start; gap: 12px; padding-bottom: 12px; border-bottom: 1px solid var(--border); }
.library-area-icon { display: grid; width: 34px; height: 34px; flex: 0 0 34px; place-items: center; border-radius: 10px; background: var(--accent-soft); color: var(--accent-strong); }
.library-area-title { min-width: 0; }
.library-area-heading h2 { min-width: 0; margin: 0 0 2px; color: var(--text); font-size: 18px; font-weight: 650; line-height: 1.35; letter-spacing: -.025em; overflow-wrap: anywhere; }
.library-area-blurb { margin: 0; overflow-wrap: anywhere; }
.library-area-count { margin-left: auto; flex: 0 0 auto; padding: 4px 9px; border-radius: 6px; background: var(--surface-soft); color: var(--muted); font-size: 12px; font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }

.library-status-heading { margin: 12px 0 4px; color: var(--muted); font-size: 11px; font-weight: 750; letter-spacing: .08em; text-transform: uppercase; }
.library-report-list { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; }
.library-report-row { display: grid; grid-template-columns: minmax(0, 1fr) 39px; align-items: center; gap: 6px; border-bottom: 1px solid var(--border); }
.library-report-row:last-child { border-bottom: 0; }
.library-reports { min-width: 0; }
.library-report { display: flex; width: 100%; min-width: 0; min-height: 56px; align-items: flex-start; gap: 10px; padding: 11px 4px; border: 0; border-radius: 10px; background: transparent; color: var(--text); cursor: pointer; font: inherit; text-align: left; }
.library-report:hover { background: var(--surface-soft); }
.library-glyph { display: grid; width: 32px; height: 32px; flex: 0 0 32px; place-items: center; border-radius: 10px; background: var(--surface-soft); color: var(--accent-strong); }
.library-glyph .library-ico { width: 17px; height: 17px; }
.library-report-copy { display: grid; min-width: 0; gap: 3px; }
.library-report-copy strong { color: var(--text); font-size: 14px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
.library-report-copy small { color: var(--muted); font-size: 12px; line-height: 1.45; overflow-wrap: anywhere; }
.library-report-copy .library-report-definition { font-size: 11px; }
.library-report-question { font-weight: 500; }
.library-empty { margin: 12px 0 0; }

.library-star { display: inline-flex; width: 39px; height: 39px; flex: none; align-items: center; justify-content: center; padding: 0; border: 1px solid transparent; border-radius: 10px; background: transparent; color: var(--muted); cursor: pointer; }
.library-star:hover { border-color: var(--border); background: var(--surface-soft); color: var(--text); }
.library-star .library-ico { width: 18px; height: 18px; }
.library-star.starred { color: color-mix(in srgb, var(--amber) 70%, var(--text)); }
.library-star.starred .library-ico { fill: color-mix(in srgb, var(--amber) 22%, transparent); }

.library-status-group { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--border); }
.library-status-list { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
.library-status-row { display: grid; grid-template-columns: minmax(0, 1fr) 39px; align-items: center; gap: 6px; }
.library-status-report { display: flex; width: 100%; min-width: 0; align-items: flex-start; gap: 10px; padding: 10px 4px; border: 0; border-radius: 10px; background: transparent; color: var(--text); cursor: pointer; font: inherit; text-align: left; }
.library-status-report:hover { background: var(--surface-soft); }
.library-status-copy { display: grid; min-width: 0; gap: 4px; }
.library-status-copy strong { font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
.library-status-copy small { color: var(--muted); font-size: 12px; line-height: 1.45; overflow-wrap: anywhere; }
.library-status-tag { display: inline-block; justify-self: start; padding: 2px 7px; border: 1px solid var(--line-strong); border-radius: 999px; background: var(--surface-soft); color: var(--text-muted-strong); font-size: 10px; font-weight: 700; }
.library-status-tag-held { border-color: color-mix(in srgb, var(--held) 32%, transparent); background: var(--held-bg); color: var(--held); }

.library-coming-later { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--border); }
.library-coming-later summary { cursor: pointer; color: var(--muted); font-size: 12px; font-weight: 700; }
.library-coming-later summary:focus-visible { outline: 3px solid color-mix(in srgb, var(--focus, var(--accent)) 55%, transparent); outline-offset: 2px; border-radius: 6px; }

.library-more { min-width: 0; margin-top: 15px; padding: 21px 23px; }
.library-more-head h2 { margin: 0 0 4px; color: var(--text); font-size: 18px; font-weight: 650; line-height: 1.35; letter-spacing: -.025em; }
.library-more-head p { margin: 0; }
.library-more > .library-coming-later { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--border); }
.library-more-groups { display: grid; gap: 14px; margin-top: 10px; }
.library-more-group-title { margin: 0 0 4px; color: var(--muted); font-size: 11px; font-weight: 750; letter-spacing: .08em; text-transform: uppercase; }

.favourites-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 15px; align-items: start; }
.favourites-panel { min-width: 0; padding: 21px 23px; }
.favourites-panel h2 { margin: 0 0 4px; color: var(--text); font-size: 18px; font-weight: 650; line-height: 1.35; letter-spacing: -.025em; }
.favourites-sub { margin: 0 0 6px; }
.favourites-empty { margin: 12px 0 0; font-size: 13px; }
.library-quick-row { display: grid; grid-template-columns: minmax(0, 1fr) 39px; align-items: center; gap: 6px; border-bottom: 1px solid var(--border); }
.library-quick-row:last-child { border-bottom: 0; }
.library-quick { display: flex; width: 100%; min-width: 0; align-items: flex-start; gap: 10px; padding: 13px 4px; border: 0; border-radius: 10px; background: transparent; color: var(--text); cursor: pointer; font: inherit; text-align: left; }
.library-quick:hover { background: var(--surface-soft); }
.library-quick-copy { display: grid; min-width: 0; gap: 3px; }
.library-quick-copy strong { font-size: 14px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
.library-quick-copy small { color: var(--muted); font-size: 12px; line-height: 1.45; overflow-wrap: anywhere; }
.library-empty-link { display: flex; width: 100%; min-width: 0; align-items: center; gap: 10px; margin-top: 12px; padding: 13px; border: 1px solid var(--border); border-radius: 11px; background: var(--surface-soft); color: var(--text); cursor: pointer; font: inherit; text-align: left; }
.library-empty-link:hover { border-color: var(--accent); }
.library-empty-link > span:last-child { display: grid; min-width: 0; gap: 3px; }
.library-empty-link strong { font-size: 13px; }
.library-empty-link small { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }

/* Compact spacing preference (jod-density / data-density). Colour tokens are untouched, so
   settled light and dark contrast is unaffected. */
.library-dense .library-head, .library-dense .favourites-head { margin-bottom: 12px; }
.library-dense .library-areas, .library-dense .favourites-grid { gap: 11px; }
.library-dense .library-area-card, .library-dense .favourites-panel, .library-dense .library-more { padding: 15px 16px; }
.library-dense .library-tile { min-height: 150px; padding: 14px; }
.library-dense .library-report { min-height: 48px; padding-top: 8px; padding-bottom: 8px; }
.library-dense .library-quick { padding-top: 9px; padding-bottom: 9px; }

@media (max-width: 1180px) {
  .library-tiles { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 980px) {
  .library-areas, .favourites-grid { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 700px) {
  .library-tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 9px; }
  .library-tile { min-height: 150px; padding: 14px; }
  .library-tile small { display: none; }
  .library-tile strong { font-size: 15px; }
  .library-area-card, .favourites-panel, .library-more { padding: 15px 16px; }
}
@media (max-width: 420px) {
  .library-tile { gap: 7px; padding: 12px; }
  .library-tile-icon { width: 34px; height: 34px; border-radius: 11px; }
  .library-report { gap: 8px; }
  .library-glyph { width: 28px; height: 28px; flex-basis: 28px; }
  .library-head, .favourites-head { gap: 10px; }
}
@media (max-width: 360px) {
  .library-area-heading { display: grid; grid-template-columns: 34px minmax(0, 1fr); column-gap: 8px; row-gap: 8px; }
  .library-area-count { grid-column: 2; grid-row: 2; justify-self: start; margin-left: 0; }
  .library-report-row, .library-status-row, .library-quick-row { grid-template-columns: minmax(0, 1fr) 37px; gap: 2px; }
}
@media (prefers-reduced-motion: reduce) {
  .library-tile { transition: none; }
  .library-tile:hover { transform: none; }
}
`;
