export default `
.snapshots-page { min-width: 0; }
.snapshots-intro { max-width: 920px; margin: 0 0 var(--s4); }
.snapshots-intro p, .snapshots-hint, .snapshots-status { color: var(--muted); font-size: 13px; line-height: 1.55; }
.snapshots-section { min-width: 0; margin: var(--s4) 0; }
.snapshots-section-heading { display: flex; align-items: center; justify-content: space-between; gap: var(--s3); margin-bottom: var(--s2); }
.snapshots-section-heading h2 { margin: 0; font-size: 18px; }
.snapshots-table-wrap { max-width: 100%; min-width: 0; overscroll-behavior-inline: contain; border: 1px solid var(--border); border-radius: var(--r-card); }
.snapshots-table { width: max-content; min-width: 100%; }
.snapshots-table th { cursor: default; }
.snapshots-table thead th { color: var(--muted); }
.snapshots-table td { white-space: nowrap; }
.snapshots-table tbody tr { cursor: default; }
.snapshots-table tbody th { color: var(--text); background: transparent; font-size: 12px; font-weight: 650; letter-spacing: 0; text-transform: none; }
.snapshots-error { color: var(--error-text); font-size: 13px; line-height: 1.55; }
@media (max-width: 520px) {
  .snapshots-section-heading { align-items: flex-start; flex-direction: column; }
}
`;
