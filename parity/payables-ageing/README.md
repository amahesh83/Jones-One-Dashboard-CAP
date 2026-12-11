# Supplier invoice ageing parity

The pinned reference at `0446c82` has commitment ageing (`datastore/ageing.py`) but no
supplier invoice ageing calculation or parity fixture. Its design notes explicitly keep
Payables ageing unavailable while AP due/blocked dates are not extracted. This synthetic
case therefore translates the available open-vendor-item concept only; it does not claim
reference numeric parity. The 0.9 invoice-age basis is deliberately required at runtime
and absent from fixture metadata until Finance selects it. Rows are synthetic, with open
and cleared states, explicit candidate dates, currencies and amounts. Due-date logic is
not implemented.
