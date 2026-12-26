export default `
.recoverable-money { min-width: 0; }
.recoverable-money-intro { max-width: none; margin: 0 0 14px; padding: 9px 13px; border: 1px solid color-mix(in srgb, var(--warning, #b35210) 30%, var(--line)); border-radius: 10px; background: var(--accent-soft); }
.recoverable-money-intro p { margin: 4px 0; color: var(--text-muted-strong); font-size: 12px; line-height: 1.55; }
.recoverable-money-possible { color: var(--text) !important; font-size: 13px !important; }
.recoverable-money-possible strong { font-weight: 750; }
.recoverable-money-synthetic { color: var(--status-text); font-weight: 700; }
.recoverable-money-intro strong { color: var(--text); }
.recoverable-money-figure { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.recoverable-money-figure .eyebrow { margin: 0; color: var(--muted); font-size: 12px; font-weight: 750; letter-spacing: .08em; text-transform: uppercase; }
.recoverable-money-figure-value { margin: 0; font-size: 18px; font-weight: 700; line-height: 1.25; letter-spacing: -.02em; overflow-wrap: anywhere; }
.recoverable-money-figure p { margin: 0; font-size: 12px; line-height: 1.5; }
.recoverable-money-section { margin: 20px 0 26px; }
.recoverable-money-section h2 { margin: 0 0 9px; color: var(--text); font-size: 15px; }
.recoverable-money-hint { max-width: 960px; margin: 0 0 7px; color: var(--text-muted-strong); font-size: 12px; line-height: 1.5; }
.recoverable-money-table-wrap { max-width: 100%; min-width: 0; overflow-x: auto; overscroll-behavior-inline: contain; }
.recoverable-money-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
.recoverable-money-table { width: max-content; min-width: 100%; border-collapse: collapse; font-size: 12px; }
.recoverable-money-table th, .recoverable-money-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; white-space: nowrap; }
.recoverable-money-table thead th { color: var(--text-muted-strong); font-size: 12px; font-weight: 700; }
.recoverable-money-table tbody th { font-weight: 600; }
.recoverable-money-table .amount { text-align: right; font-variant-numeric: tabular-nums; }
.recoverable-money-table .wrap { white-space: normal; overflow-wrap: anywhere; max-width: 320px; }
.recoverable-money-status { color: var(--text-muted-strong); font-size: 12px; line-height: 1.55; }
`;
