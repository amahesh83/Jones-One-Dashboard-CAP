export default `
.snapshots-page { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
.snapshots-head { margin: 0; align-items: flex-start; }
.snapshots-head p { margin: 5px 0 0; color: var(--ad-sub, #556680); font-size: .875rem; line-height: 1.55; max-width: 76ch; }
.snapshots-intro { max-width: 100%; padding: 17px 21px; }
.snapshots-intro p, .snapshots-hint, .snapshots-status { margin: 6px 0 0; color: var(--ad-sub, #556680); font-size: .84rem; line-height: 1.55; }
.snapshots-intro p:first-child { margin-top: 0; }
.snapshots-intro strong { color: var(--ad-ink, #142340); font-weight: 650; }
.snapshots-section { min-width: 0; margin: 0; padding: 21px 23px; }
.snapshots-section-heading { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 10px 16px; margin-bottom: 10px; }
.snapshots-section-heading h2 { margin: 0; }
.snapshots-table-wrap { max-width: 100%; min-width: 0; overflow-x: auto; overscroll-behavior-inline: contain; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 10px; scrollbar-width: thin; }
.snapshots-table-wrap:focus-visible, .snapshots-section .btn:focus-visible, .snapshots-error .btn:focus-visible { outline: 3px solid var(--focus, #5993fa); outline-offset: 3px; }
.snapshots-table { width: max-content; min-width: 100%; border-collapse: separate; border-spacing: 0; font-size: .84rem; color: var(--ad-ink, #142340); }
.snapshots-table th, .snapshots-table td { padding: 10px 14px; border-bottom: 1px solid var(--ad-line, #e1e7f0); text-align: left; vertical-align: top; cursor: default; }
.snapshots-table thead th { position: sticky; top: 0; z-index: 2; background: var(--ad-mist, #f0f4fb); color: var(--ad-sub, #556680); font-size: .79rem; font-weight: 600; text-transform: none; letter-spacing: 0; }
.snapshots-table th:first-child, .snapshots-table td:first-child { position: sticky; left: 0; z-index: 1; background: var(--ad-paper, #ffffff); }
.snapshots-table thead th:first-child { z-index: 3; background: var(--ad-mist, #f0f4fb); }
.snapshots-table tbody th { color: var(--ad-ink, #142340); font-size: .84rem; font-weight: 650; letter-spacing: 0; text-transform: none; }
.snapshots-table tbody tr:last-child th, .snapshots-table tbody tr:last-child td { border-bottom: 0; }
.snapshots-table tbody tr { cursor: default; }
.snapshots-table tbody tr:hover th, .snapshots-table tbody tr:hover td { background: color-mix(in srgb, var(--ad-mist, #f0f4fb) 55%, var(--ad-paper, #ffffff)); }
.snapshots-table td { white-space: nowrap; }
.snapshots-status-pill { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; }
.snapshots-status-pill .dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; background: currentColor; flex: none; }
.snapshots-error { margin: 10px 0 0; color: var(--ad-danger, #b42318); font-size: .86rem; line-height: 1.55; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.snapshots-rollback-dialog { box-sizing: border-box; width: min(34rem, calc(100vw - 28px)); max-height: calc(100dvh - 28px); overflow: auto; margin: auto; padding: 20px; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 14px; background: var(--ad-paper, #ffffff); color: var(--ad-ink, #142340); }
.snapshots-rollback-dialog::backdrop { background: rgb(10 14 28 / .58); }
.snapshots-rollback-dialog h2 { margin: 0 0 12px; }
.snapshots-dialog-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 18px; }
@media (max-width: 630px) {
  .snapshots-intro, .snapshots-section { padding: 16px; }
  .snapshots-section-heading { align-items: flex-start; flex-direction: column; }
}
@media (prefers-reduced-motion: reduce) {
  .snapshots-section .btn { transition: none !important; }
}
.snapshots-actions { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
`;
