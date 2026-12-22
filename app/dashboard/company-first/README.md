# Company First component library (foundation)

This folder holds the isolated, prop-driven Phase 2 Company First presentation
library. This foundation PR provides the scoped `.jo-cf` stylesheet, pure
Node-testable helpers and the state/KPI/table/filter primitives. Charts, the
company hierarchy and the full component guide follow in the stacked chart and
table PR; no shared shell, router, route, page or package file is edited here.

## Flags: authorised metadata only

The `.cf-flag-*` swatch rules in `styles.js` are additive presentation only.
A flag is rendered only when the caller supplies explicit, trusted metadata in
`row.flagClass` and `authorisedFlagClass(row)` accepts it. ISO currency,
country text and company code never infer a flag, and an unvetted `row.name`
is never displayed or searchable: `permittedCompanyName(row)` returns only an
explicitly supplied `permittedName` (and returns empty when `nameWithheld` is
true or `permittedName` is null).

## Formatter and authority

Money arrives as exact decimal strings and is formatted only through the
injected `formatValue` / `formatExact` functions; defaults keep source strings
verbatim. Display props are not authority: callers resolve access, scope,
version and compatible units/time bases before rendering. State primitives
render loading, empty, unpublished, error, denied, unsupported, ready, partial,
stale and truncated distinctly, with skeletons reserving dimensions and polite
live announcements for settled changes.
