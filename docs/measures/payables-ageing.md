# Supplier invoice ageing (Payables)

Status: **synthetic grouping only; Finance's step 0.9 setting is undecided; SAP source mapping
and reconciliation are not certified.** This does not yet implement full as-of reconstruction.

## Definition

ADR-0023 (`docs/adr/0023-report-date-semantics.md`, AP / AR ageing row in its report-date table)
defines ageing as an as-of position: open items at the as-of date, aged from invoice posting date,
net of cash and credits through that date, in 0–30, 31–60, 61–90 and 91+ day buckets. The old
reference has no executable Payables ageing calculation or golden fixture. This implementation
only groups synthetic rows already supplied as open as-of positions; it does not reconstruct the
position from cash, credits or clearing events.

Age is whole days from `posting_date` to the supplied as-of date, following ADR-0023. Finance's
step 0.9 age-basis setting remains required at runtime and has no default; `posting_date` is the
only supported setting for now. If Finance selects another basis, record that decision and update
the code and tests before using it. Without the 0.9 setting, calculation refuses with an
explanation. Due-date ageing is not implemented. Cleared items do not contribute. An absent
group is absent, not zero.

Buckets are 0–30, 31–60, 61–90 and 91+ days, following ADR-0023. Amounts preserve their input
sign and exact currency precision; currencies and amount bases are never combined. This is
separate from PO commitment ageing (4.5).

## Reference and evidence

At reference commit `0446c82`, `datastore/ageing.py` and `tests/test_ageing.py` implement open PO
commitment ageing, not supplier invoice ageing. Reference ADR-0023 records the AP/AR position
semantics and posting-date basis, but no runnable Payables calculation or golden fixture exists.
`docs/design/dev-real-data.md` says Payables ageing is unavailable while AP due/blocked dates are
not extracted and must not be relabelled from commitment ageing. This PR does not claim reference
numeric parity or full as-of reconstruction. The implementation is
`srv/measures/payablesAgeing.ts`. No SAP evidence was used. `docs/field-evidence.md` remains
unchanged.

## Parity and checks

`parity/payables-ageing/input/open-items.csv` and `expected.json` are synthetic tests for open
as-of rows, posting-date age, bucket boundaries, currencies, amount bases and contributing keys.
The suite also checks that missing basis or source date, unsupported basis, invalid amounts,
future dates and duplicates fail closed. See `parity/payables-ageing/README.md` for the reference
limitation.

## Open

- Finance must record the 0.9 invoice-age basis. There is intentionally no runtime default.
- Reconstruct the as-of position from cash, credits and clearing events before claiming full
  ADR-0023 behavior or reference parity.
- Confirm the real source mapping and reconciliation report after bounded SAP evidence is available.
