# SAP field evidence

One row per field and source. **Proves** is one of: `exists` (field, type, key or reference in
the dictionary), `meaning` (code values or owner confirmation), `reconciled` (totals matched SAP).
A field used in code needs at least `exists` for its source system. Sources include the read-only
reference repository and dated live-system checks recorded below.

## Connection evidence: DP Agent to QAS (2026-12-14)

Owner-run, recorded from the owner's build guide
([`docs/critical/ECC_QAS_to_HANA_Cloud_Connection_Guide.md`](critical/ECC_QAS_to_HANA_Cloud_Connection_Guide.md),
sections 9, 11, 13). The owner connected **QAS**, not TST. No agent ran any of it.

| What | System, client | Proves | Evidence |
|---|---|---|---|
| Agent connected to HANA Cloud (`SYS.M_AGENTS` shows a recent connect time) | QAS 300 source | connection works | Guide section 9.1 |
| `ABAPAdapter` registered | HANA Cloud | connection works | Guide sections 8.2, 9.1 |
| Remote source `ECC_QAS` created and saved (login, client and network path accepted) | QAS 300 | connection works | Guide sections 10.2, 13 |
| `T024` visible under ABAP tables by name, one virtual table created, `SELECT` returned rows with `MANDT = 300` | QAS 300 | `exists` for `T024` and `T024-MANDT`; rows read live, nothing copied | Guide sections 11.2, 11.3, 13 |

**Counts read on QAS 300 (2026-12-14, `DB02` SQL Editor, `SELECT` only):** `T001` = 25 company codes,
FY2025 row counts for 14 transaction tables, no `BSEG` line without a `BKPF` header. See
[`docs/qas-fy2025-source-counts-2026-12-14.md`](qas-fy2025-source-counts-2026-12-14.md).

**Proven since:** the `T001` count of 25 company codes (SE16N, QAS 300, 2026-12-14) matches the 25
company codes in `docs/sap-access.md` section 5 (section 1 of the counts record above).

**Not proven by this:** any field other than `MANDT` of `T024`; any table in permission batch B1;
that a `MANDT`/company filter reaches SAP (no Explain Plan yet). Those are step 4 of
`docs/runbooks/dp-agent-readiness.md`. Streaming Read is off on
`ECC_QAS` (blank rows otherwise), consistent with decision 5 (batch only).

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
| EKKO-EKGRP, EKKO-ERNAM | TST 300 | exists | SAP metadata export, 2026-12-21 (metadata only; no business rows recorded) |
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

### Down-payment chains (DPC) — `/SAPPCE/TDPC21`

| Table-field | System, client | Proves | Evidence |
|---|---|---|---|
| `SAPPCE_TDPC21.AMT_DOCCUR_GROSS` | TST 300 | exists; meaning: “Gross Amount in Document Currency”, a separate field from `AMT_DOCCUR_NET` | `/SAPPCE/TDPC21`, TST client 300, metadata export 2026-12-21 (metadata only; no business rows or document keys recorded) |

Gross must never be substituted by net, zero or a VAT percentage.

Add rows when each measure starts. Remaining evidence gaps include QAS verification and measure
use for payment clearing fields, the EKBE receipt-to-EKET schedule-line relationship, live exchange
rate configuration and measure-specific rate dates, DPC amount reconciliation and TDPC22
currency/release relationships, and `LOEKZ` meanings (owner-confirmed only; TST `:261`). PR #693
corrected the `FAGLFLEXA` client field to `RCLNT`.

### 4.3 Received

- **Recorded reference evidence (TST client 300):** `EKKO-BEDAT` exists as DATS; `EKPO` key is
  `MANDT, EBELN, EBELP`; `EKPO-NETWR` is CURR referencing `EKKO-WAERS`; `EKPO-LOEKZ` and
  `EKPO-RETPO` exist; `EKBE` key is `MANDT, EBELN, ZEKKN, VGABE, GJAHR, BELNR, BUZEI` plus
  `EBELP` as recorded in the dictionary, and fields `SHKZG`, `VGABE`, `BUDAT`, `WRBTR`, `WAERS`
  are recorded. `EKBE-VGABE=1` is labelled Goods Receipt and `SHKZG=S/H` Debit/Credit in the
  TST record. `EKBE-DMBTR` references `T001-WAERS`; this is metadata evidence, not validation of
  Received valuation. See [TST first-run record at 0446c82](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-tst-first-run.md#L13-L45),
  [TST code values](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-tst-first-run.md#L99-L110),
  and [A24j PO-line fields/domain notes](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-tst-first-run.md#L250-L263).
- **Conflicting A39 evidence:** the owner decision record says `EKBE-BPMNG`, `EKBE-MENGE`,
  `EKPO-NETPR` and `EKPO-PEINH` were verified in a metadata-only TST check ([A39 decision](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/decisions/register.md#L101-L102)).
  However, the TST dictionary's A39 section calls those fields “Expected, still unverified,” says
  the mapping was pending target verification, and explicitly says `PEINH`/`BPMNG` semantics
  still await owner-run field verification and business reconciliation ([A39 evidence record](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-tst-first-run.md#L277-L291)).
  This conflict is unresolved: do not treat the A39 valuation inputs or their semantics as verified
  from these records. The PO-price formula is an approved measure rule, not by itself field metadata
  proof ([A39 rule](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/metric-definitions.md#L537-L572)).
- **QAS:** the PO pilot documents only its listed selection and explicitly says it is not a complete
  independent QAS DD03L capture. No QAS evidence was found there for Received valuation inputs
  `BPMNG`, `NETPR`, `PEINH`, nor a Received reconciliation. See [QAS pilot scope and gaps](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-qas-po-pilot.md#L49-L57).
- **Not established:** the valuation equation, local own-rate mapping, indirect-rate direction,
  rounding and reconciliation are measure rules/design, not SAP dictionary proof. `TCURR` live
  mapping/rate configuration and the required rate-date fields were searched in the reference
  dictionary notes and not verified. The synthetic dictionary is not SAP evidence.

### 4.4 Open commitment

- **Recorded reference evidence (TST client 300):** PO header/item/history keys and PO item fields
  `EKPO-ELIKZ`, `EREKZ`, `REPOS`, `RETPO`, `LOEKZ`, `NETWR`, plus history `EKBE-SHKZG`,
  `VGABE`, `BUDAT` are recorded. `BPMNG` and `MENGE` are listed in the A39 mapping, but their
  TST evidence conflicts as described in 4.3; they are not claimed as verified here. `ELIKZ`,
  `EREKZ`, `REPOS`, `RETPO` are CHAR
  fields in the XFELD domain with X=yes; `LOEKZ` has no fixed values in ELOEK. L=deleted and
  S=blocked are **owner-confirmed**, not DDIC code meanings. `EKBE-VGABE=1/2` and `SHKZG=S/H`
  have TST text evidence. See [TST PO-line field/domain notes](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-tst-first-run.md#L250-L261),
  [TST history fields and domains](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-tst-first-run.md#L34-L45),
  and [B2 rule and caveats](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/metric-definitions.md#L84-L115).
- **QAS:** pilot records `EKPO-RETPO` metadata/domain only; no independent complete QAS evidence for
  the B2 field set or code meanings was found. No open-commitment-to-SAP reconciliation is recorded.
- **Not established:** SAP metadata does not establish the B2 decision table (deleted/final/no
  invoice expected/delivery complete), per-line floor, return treatment or formula. Those are
  rule/owner inputs. No `EKBE`↔`EKET` schedule-line reference was found; see [live QAS relationship
  check recorded in the new project](#later-measures) above, which found no `EKBE-ETENR` field and
  established no such join.

### 4.5 Commitment ageing

- **Recorded fields:** ageing inherits the TST PO inputs documented for 4.4, including `EKKO-BEDAT`
  (PO document date) and `EKPO` delivery/final-invoice flags. The source record gives `EKKO-BEDAT`
  as DATS and the TST PO fields/owner-only `LOEKZ` semantics at [TST dictionary lines 257–261](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-tst-first-run.md#L257-L261).
- **Source state:** TST 300 dictionary evidence only for the stated fields; no QAS complete-field
  verification or SAP ageing reconciliation located. The 0–30/31–60/61–90/91+ buckets, 730-day
  window, out-of-window count, list cap, workspace business date and timezone are application
  controls/rules, not SAP facts ([ageing definition](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/metric-definitions.md#L116-L150),
  [D4 decision](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/decisions/register.md#L248-L250)).
- **Not found:** a SAP “age” field or a SAP source proving the app's business date/time zone or
  ageing thresholds. These were searched in the dictionary and decision notes; ageing is computed
  from PO date and the configured as-of date.

### 4.7 PO header and line counts

- **Recorded reference evidence (TST client 300):** `EKKO` key `MANDT, EBELN`, `EKKO-BEDAT`
  DATS, and `EKPO` key `MANDT, EBELN, EBELP` are in the first-run metadata record. `EKKO-BSTYP`
  exists on TST and QAS; the recorded TST value table documents `F` as Purchase Order. This
  measure's population is Committed's eligible canonical PO lines: count distinct `document_key`
  for headers and count those same lines for `po_lines`; it is not an independent count of all
  `EKKO` headers. The reference implementation confirms this in [`po_header_count.py`](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/datastore/po_header_count.py#L45-L62)
  and its [source/inclusion description](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/datastore/po_header_count.py#L1-L14),
  in line with [F07 definition](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/metric-definitions.md#L693-L710).
  TST/QAS metadata proof is not counts reconciliation. See [TST keys and dates](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-tst-first-run.md#L13-L33),
  [TST BSTYP evidence](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-tst-first-run.md#L250-L252),
  and [QAS PO pilot fields/type](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-qas-po-pilot.md#L8-L15).

### 4.8 Lifecycle statuses

- **Recorded reference evidence (TST client 300):** field presence for `EKPO-LOEKZ`, `ELIKZ`,
  `EREKZ`, `REPOS`, `RETPO`; `EKBE-VGABE`, `SHKZG`, receipt/invoice history fields; and invoice
  header/item metadata (`RBKP`, `RSEG`) is recorded in the TST dictionary. `LOEKZ` L/S meanings
  are owner-confirmed only; `ELIKZ`/`EREKZ`/`REPOS` domains say X=yes, which does not by itself
  establish lifecycle precedence. [PO-line codes and caveat](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-tst-first-run.md#L250-L261),
  [history codes](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-tst-first-run.md#L99-L110),
  [B8 lifecycle design](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/metric-definitions.md#L222-L329).
- **Payment dimension:** clearing fields `BSIK/BSAK-AUGDT` and `AUGBL` are in the old TST DD03L
  record; field presence does not prove clearing status as “paid.” The new project's current
  register separately notes these fields and missing QAS/use verification. See [old TST record](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-tst-first-run.md#L128-L141).
- **Not established:** exact lifecycle precedence/status meanings and reconciliation are proposed
  rule tables, not SAP code meanings; B8 says exact precedence remains owner input. No complete QAS
  field verification for this combined mapping was found.

### 4.9 Timing

- **Recorded fields:** TST dictionaries record `EKKO-BEDAT` (PO date), `EKBE-BUDAT` (history posting
  date) and PO/item history metadata. The old docs' timing definition also depends on schedule
  dates, but no timing-specific SAP field verification is documented. `EKET` TST SELECT/count
  evidence is recorded only as a count filtered by `EKET-BEDAT`; the field's type/meaning and
  schedule-link mapping are not established by that count. See [TST field record](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/data-dictionary-tst-first-run.md#L27-L45),
  [TST schedule-table count note](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/operations/tst-2025-source-counts-2026-11-27.md#L26-L41),
  and [B9 timing rules](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/metric-definitions.md#L330-L412).
- **Not established:** schedule-line due date/delivery-date semantics, a verified join of `EKBE`
  receipts to `EKET`, invoice-lag rule and reconciliation. The reference record explicitly says
  an EKBE-to-EKET schedule-line reference is not established. Three-day tolerance, negative-lag
  exceptions and `00000000` handling are app rules/configuration, not verified SAP values.

### 4.12 Planned allocation and saved scopes

- **Recorded reference evidence (TST client 300):** `EKKN` was SELECT-accessible and an aggregate
  count filtered by `EKKN-AEDAT` was recorded; DD03L records `AEDAT` with rollname `ERDAT` (created
  on). This proves a bounded availability/count and that field metadata was recorded, not the
  allocation fields or split semantics. See [TST aggregate/metadata note](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/operations/tst-2025-source-counts-2026-11-27.md#L26-L41).
  PO `EKKO`/`EKPO` keys and values have the TST existence evidence listed for 4.7.
- **Not found / not established:** no verified `EKKN` allocation field list (for example shares,
  percentages, account assignment number, cost object references) or allocation-to-PO join is
  documented in the TST/QAS DD03L captures located; the targeted evidence search covered
  `data-dictionary-tst-first-run.md`, `data-dictionary-qas-po-pilot.md`, the source-count note,
  and measure/decision docs. Allocation-once, largest-share remainder, half-even rounding and
  applying saved scopes after allocation are synthetic/design/owner rules, not SAP meanings or
  reconciled behavior ([B5 rule](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/metric-definitions.md#L413-L480),
  [B12 scope rule](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/metric-definitions.md#L517-L536),
  [B5/B12 decisions](https://github.com/amahesh83/Jones-Procurement-Dashboard/blob/0446c82/docs/decisions/register.md#L214-L221)).
  The later QAS client 300 observation below records the `EKKN` account-assignment fields and
  categories; allocation amounts and split behavior remain unreconciled to SAP.

#### EKKN account-assignment fields (QAS client 300, 2026-12-22)

Read-only `DB02`/`SE16` observation on QAS client 300, 22 Dec 2026: metadata and aggregate counts
only; no business row, document key or amount was recorded. `T163K`/`T163I` account-assignment
categories observed: `A` Asset, `F` Order, `K` Cost center, `N` Network, `P` Project,
`Q` Proj. make-to-order, `W` "Cost center copy", plus others. A fresh DEV client 300 load
`bb8b702f` held 140 `EKKN` rows with `SAKTO` blank or (`KOSTL` blank and `PS_PSP_PNR` blank or
`00000000`): 132 with a G/L account (HASGL) and 8 without (NOGL). `KNTTP` among those rows: `A`
55 (with `ANLN1`/`ANLN2`, `PRCTR`, `KOKRS` populated), `W` 67 (only `KOKRS`), `P` 14 (only 1 with
`NPLNR`/`PRCTR`), `Q` 4 (none populated). `EKPO` carries no assignment object. These prove the
fields exist and the assignment categories occur; they do not prove allocation amounts or
reconcile the measure to SAP. Declared RAW widths in `db/raw.cds` (String lengths from the SAP
metadata): `ANLN1` 12, `ANLN2` 4, `AUFNR` 12, `NPLNR` 12, `PRCTR` 10, `KOKRS` 4, `KBLNR` 10,
`KBLPOS` 3, `PROJN` 24, `KSTRG` 12, `FIPOS` 14, `FISTL` 16, `GEBER` 10, `GRANT_NBR` 20,
`FKBER` 16, `LSTAR` 6, `VBELN` 10, `VBELP` 6, `PRZNR` 12.

| Table-field | System, client | Proves | Evidence |
|---|---|---|---|
| `EKKN-ANLN1` String(12), `EKKN-ANLN2` String(4) | QAS 300 | exists; asset main/subnumber populated on category A | QAS client 300 read-only metadata `SYS.TABLE_COLUMNS`/SE16, 2026-12-22; aggregate counts only |
| `EKKN-AUFNR` String(12) | QAS 300 | exists; order account-assignment field | same |
| `EKKN-NPLNR` String(12) | QAS 300 | exists; network account-assignment field | same |
| `EKKN-PRCTR` String(10), `EKKN-KOKRS` String(4) | QAS 300 | exists; partner profit centre and controlling area, populated on some categories | same |
| `EKKN-KBLNR` String(10), `EKKN-KBLPOS` String(3) | QAS 300 | exists; commitment document and item fields | same |
| `EKKN-PROJN` String(24), `EKKN-KSTRG` String(12), `EKKN-PRZNR` String(12) | QAS 300 | exists; project, cost object and WBS/network hierarchy keys | same |
| `EKKN-FIPOS` String(14), `EKKN-FISTL` String(16), `EKKN-GEBER` String(10), `EKKN-GRANT_NBR` String(20), `EKKN-FKBER` String(16) | QAS 300 | exists; funds commitment, funds centre, fund, grant and functional area fields | same |
| `EKKN-LSTAR` String(6), `EKKN-VBELN` String(10), `EKKN-VBELP` String(6) | QAS 300 | exists; activity type, sales document and item fields | same |
| `T163K`/`T163I` categories `A`, `F`, `K`, `N`, `P`, `Q`, `W` (plus others) | QAS 300 | meaning of the observed account-assignment category codes | same |

`SAKTO` and an assignment object that derives the G/L account are accepted with a blank
`gl_account` and carried asset/WBS fields: an asset main number (`ANLN1` nonblank and not all
zeros; account assignment category `A` derives the G/L account from the asset master) or a WBS
element (`PS_PSP_PNR` nonblank and not all zeros; project/WBS account assignment likewise derives
it). A row with no cost centre, WBS, asset, order or network (no assignment object) is
conserved as an unassigned share and listed as `unassigned_account_line`, whether or not it has
`SAKTO`. A fresh DEV client 300 load `d2a85eeb` had 8 NOGL `EKKN` rows with no usable assignment
object (`PS_PSP_PNR`/`ANLN1` all-zero or blank; no `KOSTL`/`AUFNR`/`NPLNR`); one was in the
selected PO lines and it previously refused with `Allocation: 1 account lines have no G/L
account`. Under the owner-approved Option A extension (22 Dec 2026) such a line is conserved as
an unassigned share and listed as `unassigned_account_line`, never guessed or dropped; a NOGL row
with only a cost centre, order or network still refuses. Aggregate counts only; no row values
recorded.

## Cloud Foundry CLI v8 task output shapes (2026-12-17)

Recorded from documented CF CLI v8 behaviour (Cloud Foundry docs "Running tasks in your apps", the
CLI `run-task` command source/reference, and a 2024 SAP BTP community example cited in review of
PR #248), **not** from a live BAS run — the BAS scripts' synthetic `cf` stub is shaped to match this.
No live BTP access was made for this record.

| Output | Real shape | Consequence for the BAS scripts |
|---|---|---|
| `cf run-task <app> --name X ...` | Prints `task name:   X` and a **numeric** `task id:     3` (the task sequence id). There is no GUID / `task guid:` line. | `26-run-task.sh` parses that numeric id from the launch's own output only; nothing is scraped from a whole log that also holds an earlier `cf tasks` snapshot |
| `cf tasks <app>` | Table rows `id name state start time command`, numeric first column; the start time is **RFC1123** (`Thu, 17 Dec 2026 10:00:00 UTC` - CLI v8.7.9 `command/v7/tasks_command.go` formats it with `t.Format(time.RFC1123)`), never ISO | Rows are matched by exact first column (`awk '$1 == id'`); substring-grepping a numeric id also matches digits inside timestamps and other rows. The start window parses the RFC1123 time to epoch seconds (ISO rows still accepted) - an ISO-only parser never matches a real row |
| `cf logs <app> --recent` task lines | `<timestamp> [APP/TASK/<task-name>/0] OUT ...`, keyed by task **name**, which is not unique across launches; log timestamps carry their own UTC offset | `26-run-task.sh` launches with a unique name per attempt (`load-next-<UTC timestamp>-<pid>-<random>`); `27`/`21`/`23` scope by the exact `[APP/TASK/<name>/0]` prefix, plus the task row's RFC1123 start time as an epoch window (each log line's offset honoured), so an earlier same-name task's lines are excluded |

## Search record (CF shapes above)

Sources: Cloud Foundry task documentation and CLI v8 `run-task`/`tasks` reference output quoted in
the PR #248 reviews (comments 7793938708 and 7794639662; the latter cites CLI v8.7.9
`command/v7/tasks_command.go` `t.Format(time.RFC1123)` for the `cf tasks` start-time shape above).
Live verification in BAS is still the owner's first real run.

**Search record for this evidence slice:** checked this file first; then the reference commit's
`docs/metric-definitions.md`, `docs/data-dictionary-tst-first-run.md`,
`docs/data-dictionary-qas-po-pilot.md`, `docs/operations/tst-2025-source-counts-2026-11-27.md`,
`docs/decisions/register.md`, and `docs/open-questions.md`. Searched the applicable measure
sections and field/code terms (`BPMNG`, `NETPR`, `PEINH`, `EKBE`, `EKET`, `EKKN`, `ELIKZ`,
`EREKZ`, `REPOS`, `LOEKZ`, `AUGDT`, `AUGBL`, timing/schedule, allocation/account assignment,
`TCURR`). The old repository's `docs/data-dictionary.md` is synthetic only and is not treated as
SAP proof. No live SAP access was made for this update; only reference records and this project's
previously recorded evidence were used. No SAP amount reconciliation for these measures was found.

## Source availability checked live, 2026-12-21 (metadata only)

Checked by the owner's own already-signed-in sessions: HANA Database Explorer on `vob-hana-dev`
(schemas `JOD_PILOT`, `JOD_TESTREF` and the app's HDI container) and the QAS 300 SAP WebGUI
(`SE16` table display, capped at 200 entries). Only metadata, object names, column names and entry
counts were read; no business row, amount, vendor or person was recorded. Nothing was written to
SAP or HANA.

### Source relations in the app's HDI container

The load plan now has 24 tables. At that check `SRC_` source relations existed for 22 of them:
`BKPF`, `BSAD`, `BSAK`, `BSEG`, `BSID`, `BSIK`, `EKBE`, `EKET`, `EKKN`, `EKKO`, `EKPO`, `LFA1`,
`RBCO`, `RBKP`, `RSEG`, `SAPPCE_TDPC01`, `SAPPCE_TDPC20`, `SAPPCE_TDPC21`, `T001`, `TBSL`,
`TCURF`, `TCURX`; there was no `SRC_EBAN`, `SRC_T024`, `SRC_T052` or `SRC_LFC1`.
The load plan now also includes `EBAN` and `T024`: virtual tables `SRC_EBAN` and `SRC_T024` are added
and the owner confirmed the SAP-side grant exists for both (fields below).

### Tables and fields in the `JOD_PILOT` copy

`JOD_PILOT` holds `BKPF`, `BSAK`, `BSIK`, `EBAN`, `EKKO`, `EKPO`, `T001` and `TCURX` (checked
against a named list; it does not hold `T024`, `T052` or `LFC1`).

| Table | Fields seen (metadata) | Meaning for the measures |
|---|---|---|
| `BSIK`, `BSAK` | `ZFBDT`, `ZTERM`, `ZLSPR` | Due-date ageing, payment terms and payment-block fields exist in SAP and in the pilot copy, but are not in this project's RAW model |
| `EBAN` | `BANFN`, `BNFPO`, `ERDAT`, `ERNAM`, `AFNAM`, `EKGRP`, `PREIS`, `WAERS`, `BEDAT`, `LOEKZ`, `MENGE` | Requisition source exists in the pilot copy; now in the HDI source via `SRC_EBAN` |
| `EKKO` | `ERNAM`, `EKGRP`, `AEDAT`, `BEDAT`, `WAERS`, `LOEKZ` | **`EKKO` has no `ERDAT`**: there is no PO creation date. `AEDAT` is the last-change date; `BEDAT` is the document date |
| `EKPO` | `AFNAM`, `BANFN`, `BNFPO`, `AEDAT`, `EREKZ`, `LOEKZ` | Requester/requisition references exist at item level |

### QAS 300 SAP tables (SE16, display only)

| Table | Finding |
|---|---|
| `T052` (payment terms) | Exists; 27 entries (below the 200 display cap) |
| `T024` (purchasing groups) | Exists; 70 entries (below the 200 display cap) |
| `LFC1` (vendor balances) | Exists; the selection screen was accepted and named `BUKRS`/`LIFNR`. No rows were read |

### EBAN and T024 loaded fields (TST 300 metadata export, 2026-12-21)

`EBAN` (purchase requisitions) and `T024` (purchasing-group text) exist in the SAP source; the
owner confirmed the SAP-side grant for both. Every loaded column below was verified from the
2026-12-21 TST client 300 metadata export (metadata only; no business rows recorded).

| Table | Loaded fields | Load scope |
|---|---|---|
| `EBAN` | `MANDT`, `BANFN`, `BNFPO`, `ERDAT`, `EKGRP`, `PREIS`, `WAERS`, `BEDAT`, `LOEKZ`, `MENGE` | All requisitions with `ERDAT` in the load year, client 300 (`ERNAM` and `AFNAM` are not loaded) |
| `T024` | `MANDT`, `EKGRP`, `EKNAM` | Whole table filtered by client (purchasing-group configuration, about 70 rows in QAS) |

### Independent oracle in `JOD_TESTREF`

| Relation | Columns seen |
|---|---|
| `EXP_PAYABLES_AGEING` | `BUKRS`, `BASIS`, `CCY`, `BUCKET`, `KIND`, `ITEMS`, `AMOUNT` |
| `EXP_PEOPLE` | `BUKRS`, `CCY`, `PERIOD`, `PO_DOCS`, `PO_AMOUNT`, `DISTINCT_CREATORS` |
| `EXP_PR_COUNTS` | `PERIOD`, `PR_DOCS`, `PR_ITEMS`, `DISTINCT_CREATORS`, `DISTINCT_REQUESTERS` |
| `CTL_PO_COUNTS` | `BUKRS`, `H`, `L` |

These are oracle outputs for validation, not SAP source tables. Their column meanings still need
to be checked against the oracle SQL before a `jod.load.controls` mapping is written.

## User display names, catalog checked 2026-12-24 (metadata only)

SAP's remote catalog for `ECC_QAS` lists the view `ABAPTABLES.V_USR_NAME` with the columns `MANDT`, `BNAME`,
`NAME_FIRST`, `NAME_LAST` and `NAME_TEXT` (`GET_REMOTE_SOURCE_COLUMNS`; no row was read). The app reads `BNAME` and
`NAME_TEXT` only, client 300, for listed creator IDs. Whether the connection's SAP user may read its rows is **not yet
checked**.

## Intercompany and group-currency load, planner version 5 (2026-12-24)

"Catalog" means: the table and column names and types were reported as checked in the SAP catalog on 24 December 2026
by the thread that wrote the specification (metadata only; this change did not read SAP). "Recalled" means: a standard
SAP name from memory, **not yet checked in this system**. The loader compares every column with the source before it
copies anything: a wrong required name stops the load with nothing copied, and an optional one (`load/plan.ts`,
`OPTIONAL_COLUMNS`) loads empty and is named in the load log. Neither can give wrong figures.

| Table | Loaded fields | Load scope | Proves `exists` |
|---|---|---|---|
| `BKPF`, `BSEG`, `LFA1`, `T001` (new columns) | `XBLNR`, `BVORG`; `HKONT`, `VBUND`, `KTOSL`; `VBUND`, `LAND1`; `RCOMP`, `LAND1`, `KTOPL` | As today | Catalog |
| `CABN` | `MANDT`, `ATINN`, `ADZHL`, `ATNAM` | Client, `ATNAM = 'Z_INTERNAL_VENDOR'` | Catalog |
| `AUSP` | `MANDT`, `OBJEK`, `ATINN`, `ATZHL`, `MAFID`, `KLART`, `ADZHL`, `ATWRT`; `LKENZ`, `DATUV` | Client, class type `010`, object type `O`, the `ATINN` found in `CABN` | Catalog; `LKENZ`, `DATUV` from the design check |
| `KNA1` | `MANDT`, `KUNNR`, `NAME1`, `LAND1`, `VBUND`, `KTOKD`, `LIFNR` | Customers in the loaded `BSID` and `BSAD` | Catalog |
| `SKAT` | `MANDT`, `SPRAS`, `KTOPL`, `SAKNR`, `TXT50` | English names of the loaded companies' charts of accounts | Catalog |
| `BKPF`, `LFA1` (extras) | `BKTXT`, `BLDAT`, `TCODE`; `KTOKK`, `KUNNR` | As today | Recalled |
| `BSEG` as `BSEG_TEXT` | `SGTXT` with the `BSEG` key | Only documents of suppliers and customers that SAP or a listed account group marks as group companies | Recalled |
| `TCURR` | `MANDT`, `KURST`, `FCURR`, `TCURR`, `GDATU`, `UKURS`, `FFACT`, `TFACT` | Whole client; must not be empty | Recalled |
| `TCURV` | `MANDT`, `KURST`, `XINVR`, `BWAER`, `XBWRL`, `GKUZU`, `BKUZU` | Whole client | Recalled |
| `TCURF` (new columns) | `ABWCT`, `ABWGA` | As today | Recalled |
| `BKPF` (currency) | `WWERT` (required); `HWAE2`, `CURT2`, `KURS2` | As today | Recalled |
| `BSIK`, `BSAK` (check only) | `DMBE2`, `MWST2` | As today | Recalled |
| `USR21` | `MANDT`, `BNAME`, `PERSNUMBER`, `ADDRNUMBER` | Listed creator IDs only, in the People build, not in the load | Design check |
| `ADR6` | `CLIENT`, `PERSNUMBER`, `ADDRNUMBER`, `CONSNUMBER`, `SMTP_ADDR`, `FLGDEFAULT` | The persons of those creators only | Design check; `CONSNUMBER` recalled |

Before the load (owner, after the deploy): `cf run-task jod-srv --command "node load/check-new-tables.ts"` asks each new
table for at most one row and prints only yes or no. Load only when `CABN`, `AUSP`, `KNA1`, `SKAT`, `TCURR` and `TCURV`
say yes. A "no" for `USR21` or `ADR6` does not stop the load: creator e-mail addresses then stay empty.
Then one canary load of one company (inline execution), then the full load. Line text is read from `BSEG` itself, so
`BSEG_TEXT` has no source relation of its own.

## Recoverable money (owner decision 43, 2026-12-26)

Rules are in `docs/measures/recoverable-money.md`. No new SAP read was made for this slice; these are the existing
repository fields and recorded evidence, reused as they are.

| Table-field | Source and evidence | Proves | Use in the measure |
|---|---|---|---|
| `BKPF` key, `BUDAT`, `STBLG` | TST 300 (`docs/field-evidence.md:49`) | exists | Header join, posting date, reversal link exclusion |
| `BKPF-XBLNR` | Catalog, planner version 5, 2026-12-24 (`docs/field-evidence.md:407`) | exists (metadata catalog; uniqueness not evidenced) | Possible duplicate invoice reference; blank is excluded and counted |
| `BSIK` / `BSAK` keys, `SHKZG`, `UMSKZ`, `WAERS` | TST 300 (`docs/field-evidence.md:51`); `SHKZG` S/H meaning recorded for `RSEG` (`:45`) and used with the same payable convention as Payables ageing; `UMSKZ` A down payment / F down-payment request (`:65`) | exists; code meanings as recorded | Open/cleared split, sign, special G/L advance rule, document currency |
| `BSIK` / `BSAK-LIFNR`, `BUZEI` | Existing RAW load (`db/raw.cds`, `load/plan.ts`); key fields recorded in the old TST DD03L record (`docs/field-evidence.md:51,71`) | existing loaded field; not newly read from SAP | Supplier id and line key; no supplier name stored |
| `BSIK` / `BSAK-WRBTR` | TST 300 (`docs/field-evidence.md:52`) | exists | Exact document-currency amount |
| `BSIK` / `BSAK-AUGDT` | Old TST DD03L record (`docs/field-evidence.md:71,218-220`) | exists only; clearing meaning not certified | Open when blank or after the as-of date, following Payables ageing |
| `TCURX-CURRDEC` | TST 300; QAS 300 (`docs/field-evidence.md:57`) | exists | Currency decimal places |
| `BKPF-BLDAT` | Recalled only (`docs/field-evidence.md:412`) | not used | Supplier invoice date not used because evidence is only recalled |
| `ZFBDT`, `ZTERM`, `ZLSPR` | Exist in SAP/pilot copy but not in RAW (`docs/field-evidence.md:354`) | not loaded | Not used; no due-date or payment-block claim |

## Project cost load, planner version 6 (2026-12-25)

This change did not read SAP. "Reported" means: named by a read-only SAP check reported to the builder on 25 December
2026. "Recalled" means: a standard SAP name from memory, not yet checked in this system. The loader compares every
column with the source before it copies anything, as for version 5.

| Table | Loaded fields | Load scope | Proves `exists` |
|---|---|---|---|
| `PROJ` | `MANDT`, `PSPNR`, `PSPID`, `POST1`, `OBJNR`, `VBUKR` | Whole table by client | Reported |
| `PRPS` | `MANDT`, `PSPNR`, `POSID`, `POST1`, `OBJNR`, `PSPHI`, `PBUKR`, `STUFE`; `BELKZ`, `FAKKZ`, `LOEVM` (optional) | Whole table by client | Reported; the three indicators recalled |
| `RPSCO` | `MANDT`, `OBJNR`, `LEDNR`, `WRTTP`, `TRGKZ`, `GJAHR`, `ACPOS`, `VORGA`, `VERSN`, `ABKAT`, `GEBER`, `TWAER`, `PERBL`, `BELTP`, `WLP00`-`WLP16`, `WTP00`-`WTP16` | WBS elements, ledger 0001, version 000, value types 04, 21, 22: the load year, and every earlier year (none later) of the projects active in it | Reported (key flags not checked) |
| `SETHEADER`, `SETHEADERT`, `SETNODE`, `SETLEAF` | Key, `SETTYPE`; `DESCRIPT`; the subordinate set; `VALSIGN`, `VALOPTION`, `VALFROM`, `VALTO`, `SEQNR` | Set class 0102, by client | Reported |
| `CSKU` | `MANDT`, `SPRAS`, `KTOPL`, `KSTAR`, `KTEXT`; `LTEXT` (optional) | English, charts of accounts of the loaded companies | Reported |

How `RPSCO-ACPOS` matches a cost element is not proved for every project; the reports must allow for a value without
the leading zeros that `CSKU` and the set ranges may carry.
