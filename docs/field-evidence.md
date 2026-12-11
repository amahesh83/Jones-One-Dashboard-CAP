# SAP field evidence

One row per field and source. **Proves** is one of: `exists` (field, type, key or reference in
the dictionary), `meaning` (code values or owner confirmation), `reconciled` (totals matched SAP).
A field used in code needs at least `exists` for its source system. Sources are files in the
reference repository.

## Invoiced (first milestone)

| Table-field | System, client | Proves | Evidence |
|---|---|---|---|
| RBKP key MANDT, BELNR, GJAHR | TST 300 | exists | `docs/data-dictionary-tst-first-run.md:72` |
| RBKP-BUKRS, LIFNR, BUDAT, WAERS | TST 300 | exists | same file `:80-83` |
| RBKP-RBSTAT = 5 Posted | TST 300; QAS 300 | meaning | TST `:106`; `docs/data-dictionary-qas-po-pilot.md:17,24` |
| RBKP-XRECH = X | TST 300; QAS 300 | meaning (X = Yes only) | TST `:107`; QAS `:15` |
| RBKP-STBLG | TST 300; QAS 300 | exists | TST `:86`; QAS `:16` |
| RSEG key MANDT, BELNR, GJAHR, BUZEI | TST 300 | exists | TST `:73` |
| RSEG-EBELN, EBELP, SHKZG, PSTYP | TST 300 | exists | TST `:91-95` |
| RSEG-WRBTR, currency from RBKP-WAERS | TST 300 | exists | TST `:94` |
| RSEG-SHKZG = S / H | TST 300 | meaning | TST `:108` |
| RSEG-TBTKZ | QAS 300 | exists; no fixed values | QAS `:18,29` |
| EKBE-VGABE = 2 Invoice Receipt | TST 300 | meaning | TST `:104` |
| EKBE-DMBTR, currency T001-WAERS | TST 300 | exists | TST `:236` |
| BKPF key, BLART, BUDAT, WAERS, AWTYP, STBLG | TST 300 | exists | TST `:131,138` |
| BKPF-AWTYP = RMRP | TST 300 | meaning (TTYP) | TST `:186` |
| BSIK / BSAK keys and BSCHL, SHKZG, UMSKZ, WAERS | TST 300 | exists | TST `:132-139` |
| BSIK / BSAK-WRBTR, WMWST | TST 300 | exists | TST `:140-141` |
| BSIK / BSAK-DMBTR, MWSTS, currency T001-WAERS | TST 300 | exists | TST `:238-239` |
| TBSL posting keys 21, 22, 31, 32 (account type K) | TST 300 | meaning | TST `:174-181` |
| T074U special G/L indicators | TST 300 | meaning | TST `:188-197` |
| RBCO-WRBTR, currency DRSEG-WAERS | TST 300 | exists | TST `:143-145` |
| TCURX decimals (62 rows; keys 7-14 outside 0-6) | TST 300; QAS 300 | exists | TST `:49`; QAS `:36` |
| T001-WAERS | TST 300 | exists | TST `:240` |
| EKBE key MANDT, EBELN, EBELP, ZEKKN, VGABE, GJAHR, BELNR, BUZEI | TST 300 | exists | TST `:17` |
| EKKO key MANDT, EBELN; EKKO-BSTYP | TST 300; QAS 300 | exists | TST `:24,159`; QAS `:12` |
| EKKO-BSTYP = F Purchase Order | QAS 300 | meaning | QAS `:12` |
| BSIK / BSAK-EBELN, EBELP (PO reference on down-payment lines) | TST 300 | exists | TST `:159` |
| BSIK / BSAK-UMSKZ A (down payment), F (down-payment request) | TST 300 | meaning | TST `:192-193` |

**Not yet evidenced for Invoiced:** any `reconciled` row; QAS `exists` for most fields (QAS
covered the PO pilot selection only, `docs/data-dictionary-qas-po-pilot.md:49-57`); `PRD` anything.

**Searched in the reference repository and not found as real evidence:** `EKKN`, `EKET` (only
`EKET-ETENR` is noted, as unverified: `docs/data-dictionary-notes.md:59-70`) and `BSEG` (never
read: TST `:125`). Their dictionary entries there are synthetic. The down-payment chain names
`DPCPT`, `DPCDT`, `DOC_STAT`, `DPCTP`, `AMT_DOCCUR_NET`, `DIDPC` and `SUBC` are "pending TST"
(`docs/down-payment-chains-pending-tst.md`), and `/SAPPCE/TDPC*` failed discovery.

## Later measures

Add rows when each measure starts. Known gaps: `BSIK/BSAK` AUGDT, AUGBL, REBZG, WSKTO and
`BKPF-BLART` meaning for Paid (TST `:264-276`); `EKET` schedule links; `TCURR` rate types and
`TFACT/FFACT` direction; `/SAPPCE/TDPC*` down-payment tables; `LOEKZ` L and S are owner-confirmed
only (TST `:261`). PR #693 corrected the `FAGLFLEXA` client field to `RCLNT`.
