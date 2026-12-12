# Incomplete invoice origin parity

The synthetic input extends the canonical invoice ledger from the reference repository at commit
`0446c8235969bc92adc828580976dcfe87aaba07`; `expected.json` is derived by running the reference
`datastore.invoiced.invoiced` and `backend.overview.InvoicedOverviewResult.from_snapshot` code on
that ledger. The contract assertion is `tests/test_overview_api.py::test_golden_currency_basis_origin_groups_exact_text_and_missing_origin`.
The fixture includes opposite missing-origin cases across EUR and USD for one company, and across
two companies for USD. Exact totals, nulls and contributing row keys ensure neither currency nor
company may be merged. `expected_origins` is explicit fixture settings only; the measure has no
runtime default because Finance's step 0.9 rule is not yet recorded. This synthetic case is not SAP
evidence and does not certify real data.
