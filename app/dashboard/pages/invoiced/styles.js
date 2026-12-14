export default `
.invoiced-applied-scope { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 22px; margin: 0 0 14px; padding: 11px 14px; }
.invoiced-applied-scope p { margin: 0; color: var(--text); font-size: 12px; line-height: 1.5; }
.invoiced-applied-scope strong { font-weight: 700; }
.invoiced-applied-scope .invoiced-scope-basis { color: var(--text-muted-strong); }
@media (max-width: 520px) { .invoiced-applied-scope { align-items: flex-start; flex-direction: column; gap: 4px; padding: 10px 12px; } }
`;
