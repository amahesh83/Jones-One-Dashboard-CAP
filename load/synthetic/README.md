# Synthetic SAP data

Made-up rows shaped like SAP ECC tables. No SAP or business values. Companies are `S001`-`S004`,
suppliers `00009000nn`, client `300` (rows in client `100` must never be read).

One CSV per table, SAP field names as headers, amounts as SAP stores them (two implied decimals,
shifted by `TCURX`: `1001.25` BHD means 100.125; `10.00` JPY means 1000). One folder is one load;
every load adds `masters/`. `/SAPPCE/TDPC01` is the file `SAPPCE_TDPC01.csv`.

| Folder | Parity case (`docs/lessons.md`) | Expected, as the reference app computes it |
|---|---|---|
| `invoiced` | 1, 2: Invoiced money and its exclusions | Totals of `parity/invoiced/expected.json`; one row each excluded for: parked, no header, foreign-company header, other local currency, RMRP, payment key, special G/L; client 100 ignored |
| `non-po` | 1: non-PO, including RBCO (`test_first_run_non_po`) | `S003`: PO 175.00; FI +100.00 and -10.00; RBCO type B +35.00 and -7.00; 4.00 G/L on a PO invoice kept apart. `S004`: PO 7.00, FI 20.00 flagged possibly gross |
| `purchasing` | 3: PO, allocation, schedule, ageing, timing | The 12 lines of `canonical-po-line-ledger-v2.csv` and its progress controls; one foreign-currency PO without a rate excluded; allocation and schedule lines of the canonical account and schedule ledgers |
| `payments` | 4: Paid, lifecycle | Cash and down-payment totals of `canonical-payment-golden.json` (gross); reversal on its own date; `ZR` excluded |
| `down-payments` | 4: down-payment chains (`test_dpc_rules`) | Chain 10: certified 1000, payable 950, retention 50, paid 950. Chain 11: reversal pair cancels, parked document ignored, still to pay 950 |
| `refused` | Rows that must stop a run | Unknown `LOEKZ`; posting date `00000000` |

Parity case 2's publish behaviour (versions, access, failed load) needs no extra rows: it uses
`invoiced` with two companies.

**Evidence:** these files are test data, not proof that a field exists. Fields missing from
`docs/field-evidence.md` (for example `EKKN`, `EKET`, `BSEG`, `AWKEY`, `/SAPPCE/TDPC*`) are assumed
shapes until verified.
