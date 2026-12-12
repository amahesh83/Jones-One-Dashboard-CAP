# Timing (B9)

Status: synthetic calculation only; no SAP reconciliation or invoice-to-GR link is established.

## Definition

Invoice lag is invoice posting date minus the goods-receipt posting date in days. The caller supplies
the date pairs. The calculation does not infer an invoice-to-receipt join or choose among multiple
receipts. Missing dates are unknown, not zero. Negative lags remain signed exceptions.

The separate overdue predicate is true only when the delivery date is more than the configured
tolerance before today. The shipped setting is `timing-v1` with a three-day tolerance.

## Rules

| # | Rule | Reference |
|---|---|---|
| T1 | Lag is invoice date minus GR date in calendar days; a negative lag stays negative and is an exception. | Reference `datastore/timing.py:192-201`; `tests/test_timing_overview.py::InvoiceTimingTests` |
| T2 | A pair missing either date is UNKNOWN and counted outside the median; it does not become zero days. No measured pairs means `no_data` with a null median. | Reference `backend/timing_overview.py::invoice_timing` |
| T3 | Dates must be valid `YYYY-MM-DD` calendar dates. Date subtraction uses whole UTC calendar days, independent of daylight-saving time. | Synthetic input contract and regressions in `test/timing.test.js` |
| T4 | The median keeps half days for even sample sizes. Negative exception count and both signed extremes are reported. | Reference `backend/timing_overview.py::_median` and `invoice_timing` |
| T5 | More than 100,000 pairs is refused. The caller owns the date-pair selection; this calculation invents no GR-to-invoice link. | Reference `backend/timing_overview.py::MAX_PAIRS` and `invoice_timing` |
| T6 | A delivery is overdue only if `(today - delivery date) > overdue_tolerance_days`; equality is not overdue. Tolerance is a whole number from 0 through 30 and comes from `config/timing-settings.json`. | Reference `datastore/timing.py::TimingSettings`, `is_overdue`; `config/timing-settings.json` |

## Output

Invoice timing returns its own `invoice-timing-v1` result: `status`, measured and unknown counts,
exact median-day text, and negative-exception count and extremes. It has no delivery amount, currency,
or schedule-line fields. Delivery timing remains separate.

## Parity

`parity/timing/` uses made-up date pairs and the expected result from the pinned reference tests at
`0446c8235969bc92adc828580976dcfe87aaba07`. `test/timing.test.js` also covers invalid dates,
leap-day and year-boundary subtraction, exact tolerance boundaries, missing inputs, negative lags,
even medians, and the pair limit.

## Open points

- The multi-GR invoice matching rule is unresolved; no canonical GR-to-invoice link is assumed.
- Delivery schedule aggregation and delivery performance remain outside this calculation slice. Their
  source date basis and GR-to-schedule-line mapping require separate evidence and decisions.
- The module is synthetic only and has not been reconciled to SAP.
