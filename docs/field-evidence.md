# SAP field evidence

One row per field and source. **Proves** is one of: `exists` (field, type, key or reference in
the dictionary), `meaning` (code values or owner confirmation), `reconciled` (totals matched SAP).
A field used in code needs at least `exists` for its source system. Sources include the read-only
reference repository and dated live-system checks recorded below.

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
| EKKO key MANDT, EBELN | TST 300 | exists | [TST DD03L notes, pinned to `0446c82`](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-tst-first-run.md#L13-L24) |
| EKKO-BSTYP | TST 300; QAS 300 | exists | [TST DD03L notes](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-tst-first-run.md#L19-L27); [QAS DD03L notes](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-qas-po-pilot.md#L8-L13) |
| EKKO-BSTYP = F Purchase Order | QAS 300 | meaning | [QAS DD03L notes, pinned to `0446c82`](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-qas-po-pilot.md#L8-L13) |
| BSIK / BSAK-EBELN, EBELP (PO reference on down-payment lines) | TST 300 | exists | TST `:159` |
| BSIK / BSAK-UMSKZ A (down payment), F (down-payment request) | TST 300 | meaning | TST `:192-193` |

**Not yet evidenced for Invoiced:** any `reconciled` row; QAS `exists` for most fields (QAS
covered the PO pilot selection only, `docs/data-dictionary-qas-po-pilot.md:49-57`); `PRD` anything.

**Partly evidenced in the reference repository (counts, observations and recorded field lists):**
- Paid fields: the old TST DD03L record includes `BSIK/BSAK-AUGDT` and `AUGBL` in their keys
  and confirms their types. The later Paid mapping lists `REBZG` (invoice reference) and `WSKTO`
  (cash discount), but explicitly labels that mapping pending TST verification. See the [pinned
  first-run record](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-tst-first-run.md#L128-L141)
  and [Paid mapping notes](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-tst-first-run.md#L264-L274).
- `EKET`, `EKKN`, `BSEG`: SELECT was granted on TST 300, with 2025 counts filtered by
  `EKET-BEDAT`, `EKKN-AEDAT`, and `BSEG-GJAHR`. The reference records `EKKN-AEDAT` with DD03L
  rollname `ERDAT`; it is a created-on field. See the [pinned count and metadata record](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/operations/tst-2025-source-counts-2026-11-27.md#L26-L41).
  A count is not a measure validation. Old notes marked `EKET-ETENR` width unverified, but live
  QAS metadata below confirms `NUMC(4)`. The old TST first run did not read BSEG
  (`docs/data-dictionary-tst-first-run.md:125`).
- Down-payment chains (`/SAPPCE/TDPC01`, `TDPC20`, `TDPC21`, `TDPC22`). The reference sources
  disagree, so treat the fields as recorded, not confirmed. Decision A48 records `DPCPT`, `SUBC`
  and `DIDPC` observed in the TST GUI, and A49 records the four tables' keys and field names as
  verified in TST `DD03L` on 2026-11-16 (`docs/decisions/register.md:109-110`). The design says
  its field list comes from the data dictionary rather than a live read, some of it recalled
  (`docs/a44-dpc-design.md:266-281`). The failed automated discovery came from the synthetic
  dictionary run (`docs/data-dictionary.md`). The old prepared check lists DPC DDIC types and
  currency references as open (`docs/operations/sap-field-read-2026-11-18.md`, prepared, not run).
  FI special G/L A and F (above) are a different thing from these subcontract chains.

**Additional live evidence, QAS client 300 (DB02 SQL Editor, 2026-12-11):**
All SQL was read-only and scoped to client 300 and FY2025; aggregate query output and bounded
`TOP 5`/`TOP 10` samples only were inspected. No SAP document keys or business-row values were
retained here.
- `T003T` English texts: `YA` = Vendor Invoice SUB.; `YB` = Customer Invoice SUB.
- For FY2025, the `/SAPPCE/TDPC20` to `BKPF` join in QAS client 300 used client and company
  code plus `TDPC20.OBJ_KEY = BKPF.AWKEY` and `BKPF.AWTYP = TDPC20.OBJ_TYPE`. The grouped result
  summed to 44,305 join rows for `OBJ_TYPE=DIDPC` (not a distinct-document count), grouped by
  `BLART/KOART/DPCTP/DPCDT`: 37,494 `YA/K/SUBC/IN`; 1,638 `YB/D/R001/DR`; 5,173 `YB/D/R001/IN`.
  Bounded transaction-level samples (10 vendor invoice rows, 5 customer invoice rows) all had
  the described BKPF match. A separate bounded sample of 5 payment rows (`DPCDT=PA`,
  `OBJ_TYPE=BKPF`) all matched BKPF by `OBJ_KEY=AWKEY` and `AWTYP=BKPF`; their FI document type
  was `ZP` in this sample only. These results establish observed links and sample code meanings,
  not amount reconciliation or universal document-type rules.
- In a separate QAS client 300 FY2025 check, the child-to-parent anti-join found zero
  `/SAPPCE/TDPC21` segment rows without a matching `/SAPPCE/TDPC20` document under the tested
  relationship. There were 181,797 selected `TDPC21` segments and zero matching `/SAPPCE/TDPC22`
  currency rows under the tested table-key relationship. Whether this means the currency table is
  unused or reflects a QAS data gap remains unresolved.
- Live `EKET` dictionary metadata confirms key `MANDT, EBELN, EBELP, ETENR`; `ETENR` is NUMC(4).
  `EKBE` key metadata includes `MANDT, EBELN, EBELP, GJAHR`; no `EKBE-ETENR` field was found.
  Another EKBE-to-EKET schedule-line reference is not established. In a bounded 2025 QAS aggregate,
  222,460 `EKET` schedule lines with nonblank `BANFN/BNFPO` all matched `EBAN` on
  `MANDT/BANFN/BNFPO`; no unmatched lines were counted. This confirms the requisition reference
  join, not an EKBE schedule-line join.

## Later measures

Add rows when each measure starts. Remaining evidence gaps include QAS verification and measure
use for payment clearing fields, the EKBE receipt-to-EKET schedule-line relationship, live exchange
rate configuration and measure-specific rate dates, DPC amount reconciliation and TDPC22
currency/release relationships, and `LOEKZ` meanings (owner-confirmed only; TST `:261`). PR #693
corrected the `FAGLFLEXA` client field to `RCLNT`.
