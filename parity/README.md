# Parity

The new app must give exactly the same numbers as the reference app on the same synthetic input.

- **Reference:** `amahesh83/Jones-Procurement-Dashboard` at commit `0446c82`. A rule change made
  in the reference after that commit is recorded here before it is copied.
- **Cases:** one folder per measure: `input/` (synthetic CSV), `expected.json` (exact totals by
  basis, company, currency and origin, plus the contributing row keys), and a short `README.md`
  naming the reference tests the case came from.
- **Runner:** `npm run parity` runs each folder's `check.js`, which loads the case through the real
  load (RAW, then CORE) and compares totals and row keys exactly. Any difference fails. Publish and
  the OData service join the path when they exist. A new measure is a new folder.
- **Order:** Invoiced money, Invoiced end to end, PO and allocation, Paid and specialist rules
  (`docs/measures/` lists the reference tests for each).
- **Synthetic only.** No SAP or business values, ever.
