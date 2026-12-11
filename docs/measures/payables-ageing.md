# Supplier invoice ageing (Payables)

Status: **synthetic calculation only; Finance's step 0.9 age basis is undecided; SAP source
mapping and reconciliation are not certified.**

## Definition

Open vendor items are grouped by DOCUMENT/LOCAL basis, company, currency and age bucket. Age
is whole days from the date field selected by the explicit `age_basis` setting to the supplied
as-of date. The setting is required and has no default; without it, the calculation refuses
with an explanation that Finance decision 0.9 is needed. Supported synthetic choices are
`invoice_date`, `document_date` and `posting_date`; Finance must select one before use. Due-date
ageing is not implemented. Cleared items do not contribute. An absent group is absent, not zero.

Buckets default to 0-30, 31-60, 61-90 and 91+ days, following the reference's general ageing
bucket convention. Bucket ends can be configured. Amounts preserve their input sign and exact
currency precision; currencies and amount bases are never combined. This is separate from PO
commitment ageing (4.5).

## Reference and evidence

At reference commit `0446c82`, `datastore/ageing.py` and `tests/test_ageing.py` implement open PO
commitment ageing, not supplier invoice ageing. `docs/design/dev-real-data.md` says Payables
ageing is unavailable because AP due/blocked dates are not extracted and must not be relabelled
from commitment ageing. No reference invoice-age calculation or golden fixture exists. This PR
does not claim reference numeric parity; it introduces an explicit-basis synthetic calculation.
No SAP evidence was used. `docs/field-evidence.md` remains unchanged.

## Parity and checks

`parity/payables-ageing/input/open-items.csv` and `expected.json` are synthetic tests for open
versus cleared items, date-basis selection, bucket boundaries, currencies, amount bases and
contributing keys. The suite also checks that missing basis or source date, invalid amounts,
future dates and duplicates fail closed. See `parity/payables-ageing/README.md` for the reference
limitation.

## Open

- Finance must record the 0.9 invoice-age basis. There is intentionally no runtime default.
- Confirm the real source mapping and reconciliation report after bounded SAP evidence is available.
- Confirm bucket settings with Finance if they differ from the general reference ageing convention.
