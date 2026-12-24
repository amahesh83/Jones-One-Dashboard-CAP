# Intercompany parity case

The reference app has no intercompany report, so this case is this app's own: synthetic companies (`ZA01`,
`ZB01`, `ZC01`), numbers and documents, with the result worked out by hand from the rules in
`docs/measures/intercompany.md`.

`ZC01` has no posting in the load. Currencies: EUR 2 decimals, BHD 3, JPY 0. Amounts in `input/` are already in
their currency's units (the TCURX shift is the build's job). `paid_events.csv` stands for what the Paid measure
gives for the same lines; `on_account` marks a payment line that Paid leaves out as not yet cleared.

`check.js` checks that the hand-worked result is complete and adds up: every vendor and customer item is in one
figure or one exclusion, each figure is the signed sum of its rows, the account groups of a figure equal it, and
each pair and link agrees with its figures and rows. Figures are split by nature, and a pair compares goods and
services. `account_list.csv`, `account_groups.csv` and
`migration_document_types.csv` hold invented values: the real lists are admin data. Each calculation step adds its comparison with `expected.json`
to the same file.
