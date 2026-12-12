# Supplier invoice ageing synthetic contract case (not reference parity)

The pinned reference at `0446c82` has commitment ageing (`datastore/ageing.py:1,68-107`;
`tests/test_ageing.py:1,26-45`) but no supplier-invoice ageing calculation or golden fixture.
The proposed ADR-0023 AP/AR row records an as-of position aged from invoice posting date,
net of cash and credits, with 0–30, 31–60, 61–90 and 91+ buckets (`docs/adr/0023-report-date-semantics.md:1-3,100`).
Its reconstruction window and whether AR is in the first finance pack remain open (`:154-155`).
Owner Q5 option A permits posting date only when labelled `Invoice age` or `Open since posting date`,
not as a due date or payment deadline (`docs/decisions/register.md:401-418`).

`input/open-items.csv` and `expected.json` contain synthetic values written for this case; they
are not reference outputs. The case groups rows already supplied as open as-of positions and does
not reconstruct those positions from cash, credits or clearing events. It does not claim reference
numeric parity or full ADR-0023 behavior. Finance's step 0.9 age-basis setting is required at
runtime with no default. Due-date logic is not implemented. The module path is
`srv/measures/payablesAgeing.ts`.
