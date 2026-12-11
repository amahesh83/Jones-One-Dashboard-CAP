# Supplier invoice ageing parity

The pinned reference at `0446c82` has commitment ageing (`datastore/ageing.py`) but no
supplier invoice ageing calculation or parity fixture. ADR-0023
(`docs/adr/0023-report-date-semantics.md`) defines AP/AR ageing as an as-of position from
invoice posting date, net of cash and credits through the as-of date, with 0–30, 31–60,
61–90 and 91+ buckets. This synthetic case groups rows already supplied as open as-of
positions; it does not reconstruct those positions and does not claim reference numeric
parity. The 0.9 setting remains required at runtime with no default. The module path is
`srv/measures/payablesAgeing.ts`. Due-date logic is not implemented.
