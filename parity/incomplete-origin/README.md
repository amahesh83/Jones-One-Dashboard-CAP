# Incomplete invoice origin parity

The synthetic input and exact expected values reuse the canonical invoice ledger from the reference
repository at commit `0446c8235969bc92adc828580976dcfe87aaba07`. The incomplete-group behavior is
from `backend/overview.py` (`InvoicedOverviewResult.from_snapshot`) and its assertions are in
`tests/test_overview_api.py::test_golden_currency_basis_origin_groups_exact_text_and_missing_origin`.
The reference expects both PO and NON_PO origins: a missing origin and combined total are null,
while the present origin retains its exact amount. `expected_origins` is supplied explicitly in
this fixture as a test case; the measure has no runtime default because Finance's step 0.9 rule is
not yet recorded. The checked-in rules are not SAP evidence and do not certify real data.
