# Timing (B9)

These synthetic date pairs follow `tests/test_timing_overview.py::InvoiceTimingTests` in the
reference at `0446c8235969bc92adc828580976dcfe87aaba07`. Expected lags are invoice posting date
minus the caller-supplied goods-receipt posting date. Missing dates remain unknown; a negative
lag remains a signed exception. The inputs assert no invoice-to-receipt join.
