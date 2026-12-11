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
| EKKO key MANDT, EBELN | TST 300 | exists | TST `:15,159` |
| EKKO-BSTYP | TST 300; QAS 300 | exists | TST `:24`; QAS `:12` |
| EKKO-BSTYP = F Purchase Order | QAS 300 | meaning | QAS `:12` |
| BSIK / BSAK-EBELN, EBELP (PO reference on down-payment lines) | TST 300 | exists | TST `:159` |
| BSIK / BSAK-UMSKZ A (down payment), F (down-payment request) | TST 300 | meaning | TST `:192-193` |

**Not yet evidenced for Invoiced:** any `reconciled` row; QAS `exists` for most fields (QAS
covered the PO pilot selection only, `docs/data-dictionary-qas-po-pilot.md:49-57`); `PRD` anything.

**Partly evidenced in the reference repository (counts, observations and recorded field lists):**
- `EKET`, `EKKN`, `BSEG`: SELECT granted on TST 300, with 2025 row counts filtered by `EKET-BEDAT`,
  `EKKN-AEDAT` and `BSEG-GJAHR` respectively, recorded in
  `docs/operations/tst-2025-source-counts-2026-11-27.md:32-37`. A count is not field meaning. Their entries in `docs/data-dictionary.md` are synthetic, `EKET-ETENR` is
  unverified (`docs/data-dictionary-notes.md:59-70`), and the TST first run did not read `BSEG`
  (`docs/data-dictionary-tst-first-run.md:125`).
- Down-payment chains (`/SAPPCE/TDPC01`, `TDPC20`, `TDPC21`, `TDPC22`). The reference sources
  disagree, so treat the fields as recorded, not confirmed. Decision A48 records `DPCPT`, `SUBC`
  and `DIDPC` observed in the TST GUI, and A49 records the four tables' keys and field names as
  verified in TST `DD03L` on 2026-11-16 (`docs/decisions/register.md:109-110`). The design says
  its field list comes from the data dictionary rather than a live read, some of it recalled
  (`docs/a44-dpc-design.md:266-281`). The failed automated discovery came from the synthetic
  dictionary run (`docs/data-dictionary.md`). Still open, needing live confirmation: that the
  types and currency references (`docs/operations/sap-field-read-2026-11-18.md`, prepared, not
  run). FI special G/L A and F (above) are a different thing from these subcontract chains.

**Additional live evidence, QAS client 300 (DB02 SQL Editor, 2026-12-11):**
- `T003T` English texts: `YA` = Vendor Invoice SUB.; `YB` = Customer Invoice SUB.
- In 2025, 44,305 `/SAPPCE/TDPC20` rows with `OBJ_TYPE = DIDPC` joined to `BKPF` on client,
  company code and `TDPC20.OBJ_KEY = BKPF.AWKEY`, with `BKPF.AWTYP = TDPC20.OBJ_TYPE`:
  37,494 were `BLART=YA`, `KOART=K`, `DPCTP=SUBC`, `DPCDT=IN`; 1,638 were `BLART=YB`,
  `KOART=D`, `DPCTP=R001`, `DPCDT=DR`; 5,173 were the same YB/customer group with `DPCDT=IN`.
  Bounded transaction-level samples (10 vendor invoice rows, 5 customer invoice rows) all had
  the described BKPF match. A separate bounded sample of 5 payment rows (`DPCDT=PA`,
  `OBJ_TYPE=BKPF`) all matched BKPF by `OBJ_KEY=AWKEY` and `AWTYP=BKPF`; their FI document type
  was `ZP` in this sample only. These results establish observed links and sample code meanings,
  not amount reconciliation or universal document-type rules.
- In the same 2025 parent/segment check, the selected `/SAPPCE/TDPC20` parent rows had no orphan
  `/SAPPCE/TDPC21` segments. There were 181,797 selected `TDPC21` segments and zero matching
  `/SAPPCE/TDPC22` currency rows using the table key relationship; whether this means the
  currency table is unused or reflects a QAS data gap remains unresolved.
- Live `EKET` dictionary metadata confirms key `MANDT, EBELN, EBELP, ETENR`; `ETENR` is NUMC(4).
  `EKBE` key metadata includes `MANDT, EBELN, EBELP, GJAHR`; no `EKBE-ETENR` field was found.
  Thus no direct EKBE-to-EKET schedule-line key is evidenced. In a bounded 2025 QAS aggregate,
  222,460 `EKET` schedule lines with nonblank `BANFN/BNFPO` all matched `EBAN` on
  `MANDT/BANFN/BNFPO`; no unmatched lines were counted. This confirms the requisition reference
  join, not an EKBE schedule-line join.

## Later measures

Add rows when each measure starts. Known gaps: `BSIK/BSAK` AUGDT, AUGBL, REBZG, WSKTO and
`BKPF-BLART` meaning for Paid (TST `:264-276`); `EKET` schedule links; `TCURR` rate types and
`TFACT/FFACT` direction; `/SAPPCE/TDPC*` down-payment tables; `LOEKZ` L and S are owner-confirmed
only (TST `:261`). PR #693 corrected the `FAGLFLEXA` client field to `RCLNT`.
