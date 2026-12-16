# Synthetic SAP data

Made-up rows shaped like SAP ECC tables. No SAP or business values. Companies are `S001`-`S004`,
suppliers `00009000nn`, client `300`. Every table with a client also holds client `100` rows, which
must never be read.

One CSV per table, SAP field names as headers, amounts as SAP stores them (two implied decimals,
shifted by `TCURX`: `1001.25` BHD means 100.125; `10.00` JPY means 1000). One folder is one load;
every load adds `masters/`. Folders reuse document numbers, so load one at a time. `/SAPPCE/TDPC01` is
the file `SAPPCE_TDPC01.csv`.

| Folder | Parity case (`docs/lessons.md`) | Expected, as the reference app computes it |
|---|---|---|
| `invoiced` | 1, 2: Invoiced money and its exclusions | Totals of `parity/invoiced/expected.json`; one row each excluded for: parked, no header, foreign-company header, other local currency, RMRP, payment key, special G/L; client 100 ignored |
| `non-po` | 1: non-PO, including RBCO (`test_first_run_non_po`) | `S003`: PO 175.00; FI +100.00 and -10.00; RBCO type B +35.00 and -7.00; 4.00 G/L on a PO invoice kept apart. `S004`: PO 7.00, FI 20.00 flagged possibly gross |
| `purchasing` | 3: PO, allocation, schedule, ageing, timing | The 12 lines of `canonical-po-line-ledger-v2.csv` and its progress controls; one foreign-currency PO without a rate excluded; `4500000011`, dated on a rate's first day and not in the canonical ledger, is 0.100 BHD; allocation and schedule lines of the canonical account and schedule ledgers |
| `payments` | 4: Paid, lifecycle | Gross cash and down-payment totals of `canonical-payment-golden.json`; reversal on its own date; `ZR` excluded. Net Paid is **not** reproduced: payment `1500000008` is unattributed, so `S001` net is 158.900 BHD where the golden file has 150.000 |
| `down-payments` | 4: down-payment chains (`test_dpc_rules`) | Chain 10: certified 1000, payable 950, retention 50, paid 950. Chain 11: reversal pair cancels, parked document ignored, still to pay 950 |
| `committed` | Committed RAW/CORE wiring | SAP-shaped EKKO/EKPO rows, same-currency EUR only; the load adapter refuses foreign-currency and deleted-line rows until the WKURS/TCURF and EKBE mapping is finished |
| `refused` | Rows that must stop a run | Unknown `LOEKZ` on PO `4900000001`; posting date `00000000` on invoice `5900000001`. Stands alone: load it by itself |
| `blank-fields` | F4-F7 blank-source acceptance | Shared pack. Control rows: PO `4500000020` (a BHD→JPY rate is valid on its date, and both lines have a receipt in company currency `JPY`), vendor line `5100000042` and payment `1500000040`. Then one planted blank each: PO `WAERS` (DQ-1), PO `LIFNR` (DQ-6), `BEDAT` `00000000` and `''` (DQ-7), `EKBE-HSWAE` blank and mismatched on PO `4500000027` (DQ-3), vendor-line `WAERS` (DQ-2), payment `BLART` (DQ-8), currency `SEK` absent from TCURX (DQ-4), and a blank `EKPO-NETWR` amount (DQ-9) |

In `blank-fields`, a blank in a SAP text column stays `''` after the load (`WAERS`, `BEDAT`, `LIFNR`,
`HSWAE`, `BLART`), while a blank amount is a Decimal column and becomes `null` (`EKPO-NETWR` of
`4500000026`). The loader is not changed: the literal `''` amount the STOP tests need is made later by
direct SQL mutation. `SEK` is a valid 3-letter currency with a `TCURF` rate but no `TCURX` row (the
masters hold only `BHD` and `JPY`), so PO `4500000025` is valid except for that missing row.

`EKBE` receipt amounts are the receipt at `BPMNG × NETPR ÷ PEINH`, rounded at the document
currency's places, converted at `WKURS` with the TCURF factors, and stored with SAP's two implied
decimals shifted by `TCURX`: the control receipts are `WRBTR` 100.00 / `DMBTR` 1.00 (10.000 BHD =
100 JPY) and 50.00 / 0.50 (5.000 BHD = 50 JPY). The DQ-3 rows keep the 100.00 / 1.00 amounts and vary
only `HSWAE`; a `VGABE=1` receipt is valued from `BPMNG` and `NETPR`, so those amounts are
documentation there.

Parity case 2's publish behaviour (versions, access, failed load) needs no extra rows: it uses
`invoiced` with two companies.

**Evidence:** these files are test data, not proof that a field exists. Fields missing from
`docs/field-evidence.md` (for example `EKKN`, `EKET`, `BSEG`, `AWKEY`, `/SAPPCE/TDPC*`) are assumed
shapes until verified.
