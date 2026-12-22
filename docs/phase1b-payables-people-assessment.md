# Phase 1B assessment: Payables Ageing and Procurement People

Date: 2026-12-21. Baseline: `main` at `a9ce9ae` (the reported baseline). No SAP session was used
for this assessment; it reads this repository's source contracts, measure sheets, field evidence
and the previous project's records.

> **Superseded / current-state note (updated 22 Dec 2026, `main` at `e72479a`).** This assessment is
> kept as history. Since it was written, both slices merged and later changes landed:
>
> - **Payables Ageing:** real RAW reconstruction, publisher and run-now job now exist
>   (`srv/core-payables-ageing.ts` `buildPayablesAgeingFromLoad`, `srv/payables-ageing-publish.ts`
>   `stagePayablesAgeingFromSource`, job `payables-ageing` in `load/run-now.ts`, control set
>   `payables_ageing` in `load/controls.ts`, `jod.payables.age_basis` required with no default and
>   optional `jod.payables.as_of`). Decisions 32 and 33 are recorded in `docs/decisions.md`;
>   `docs/measures/payables-ageing.md` is the current sheet. Still open from §4: Finance step 0.9
>   sign-off (`jod.payables.age_basis`, no default), an approved FBL1N control relation mapped under
>   `jod.load.controls.payables_ageing`, SAP reconciliation/live publication evidence, due-date
>   fields (not in RAW), older-year opening items (decision 19) and any export function.
> - **People:** `EKKO-ERNAM`/`EKKO-EKGRP` and `EBAN`/`T024` are now in `db/raw.cds` and
>   `load/plan.ts`; the `people` run-now job (`load/run-now.ts`) builds PO activity from RAW on the
>   `EKKO.BEDAT` document date and stages against the PO-count control. `people.show_creator`
>   defaults to false (`srv/admin-settings-registry.ts`); `PeopleService` hides/returns `creator_id`
>   accordingly. The run-now job passes only companies and year bounds (no identity map or A65
>   creator list), so `creatorSplit` still returns `not_available`: no creator classification or
>   creator ID is stored/returned, and only the per-company distinct PO header count is published.
>   `EBAN` still lacks `ERNAM`/`AFNAM`/`BUKRS`/`EBELN`/`EBELP` in RAW. D7 formal documentation/DPIA,
>   an approved identity/A65 input path, an independent PR control and any export function remain
>   open. `docs/measures/people.md` is the current sheet.
> - Statements above that the jobs are "not registered" in `load/run-now.ts` or that Payables
>   Ageing/People source builds "refuse a non-synthetic load" describe the superseded state; the
>   synthetic contract paths (`buildPayablesAgeing`, `stagePeople`/`buildPeople`) still refuse
>   non-synthetic loads as designed.
> - Not changed by the update: SAP access is still owner-run, agent read-bounded only; no live
>   publication, reconciliation or D7 approval is claimed.

## 1. Current state, reconfirmed

| Report | Measure name | Service | Publication | Run-now job |
|---|---|---|---|---|
| Finance & Payables - Payables Ageing | `payables-ageing` | `srv/payables-ageing-service.cds` | synthetic aggregate only (`srv/core-payables-ageing.ts` refuses a non-synthetic load) | **not registered** in `load/run-now.ts` `JOBS` |
| Procurement - People | `people` | `srv/people-service.cds` | synthetic aggregate only (`srv/core-people.ts` refuses a non-synthetic load) | **not registered** in `load/run-now.ts` `JOBS` |

With no active version in `jod.mart.Active`, the shared scoped read refuses with
`SourceNotPublished`, which is the HTTP 424 seen in live testing. The 424 is therefore a
publication-pipeline gap, not a missing screen.

Both measures have CORE/MART tables, services, React pages and unit tests. Both are listed in
`load/rebuild.ts` `CORE_TABLES`, so a rebuild knows their tables, but nothing builds them.

## 2. Payables Ageing - source availability

Approved basis in this repository: **posting date only**. `docs/measures/payables-ageing.md`
records that Finance decision 0.9 is still open and that the only supported value is
`posting_date`; due-date ageing is not implemented.

### 2.1 Available in this project's RAW source

`db/raw.cds` and `load/plan.ts` load `BSIK`, `BSAK`, `BKPF`, `T001`, `TCURX` for the load year.

| Required field | Source | Field | Availability | Issue |
|---|---|---|---|---|
| Company code | BSIK/BSAK/BKPF | `BUKRS` | Yes | - |
| Fiscal year | BSIK/BSAK/BKPF | `GJAHR` | Yes | Load is limited to the load year (decision 19) |
| Accounting document | BSIK/BSAK/BKPF | `BELNR` | Yes | May be alphanumeric in SAP |
| Line item | BSIK/BSAK | `BUZEI` | Yes | - |
| Vendor number | BSIK/BSAK | `LIFNR` | Yes | Vendor name is in `LFA1` but is admin-only |
| Account type | BSEG | `KOART` | Partly | BSIK/BSAK are vendor items by definition |
| Posting date | BKPF | `BUDAT` | Yes | Evidence in `docs/field-evidence.md` |
| Document date | BKPF | - | **No** | Not in RAW `BKPF` |
| Baseline date | BSIK/BSAK/BSEG | `ZFBDT` | **No** | Not in RAW |
| Payment terms | BSIK/BSAK/BSEG | `ZTERM` | **No** | Not in RAW; `T052` not loaded |
| Net due date | derived | - | **No** | Needs baseline date and payment terms |
| Payment block | BSIK/BSAK | `ZLSPR`/`SPGR` | **No** | Not in RAW |
| Clearing document | BSIK/BSAK | `AUGBL` | Yes | - |
| Clearing date | BSIK/BSAK | `AUGDT` | Yes | - |
| Debit/credit indicator | BSIK/BSAK | `SHKZG` | Yes | - |
| Special G/L indicator | BSIK/BSAK | `UMSKZ` | Yes | Owner decision 33: standard SAP special G/L shown separately, not counted in the normal payable |
| Reversal reference | BKPF | `STBLG` | Yes | Reversal header must be in the load |
| Document currency | BSIK/BSAK | `WAERS` | Yes | - |
| Company currency | T001 | `WAERS` | Yes | - |
| Document amount | BSIK/BSAK | `WRBTR` | Yes | Exact decimal handling exists |
| Company-currency amount | BSIK/BSAK | `DMBTR` | Yes | Exact decimal handling exists |
| Invoice reference | BSIK/BSAK | `REBZG` | Yes | - |

### 2.2 Structural limits

1. **Only document year = load year is loaded.** `BSIK`/`BSAK` are sliced by `GJAHR` of the
   vendor item. An item posted in an earlier year and cleared in the load year is not loaded;
   an older item still open is not loaded either (decision 19). The as-of position is therefore
   reconstructable only for items whose accounting document is in the loaded year. It is not a
   complete opening balance, and supported key dates must stay inside that year.
2. **`BSIK` is a snapshot at extract time.** As-of reconstruction uses `AUGDT` from `BSAK` for
   items cleared after the key date. Items with no cleared counterpart and no clearing date are
   treated as open, which is correct only if the extract is complete for the year.
3. **No due date, no payment terms, no payment block.** Overdue, not-yet-due and blocked
   analyses cannot be delivered from the current source without an owner-approved allow-list
   change and payment-term customizing.
4. **Special G/L (owner decision 33, 21 Dec 2026):** normal vendor items form the payable,
   matching FBL1N. Standard SAP special G/L items (`UMSKZ` nonblank, e.g. `A` down payments, `F`
   down-payment requests) are shown separately in DataNotes and are not counted in the normal
   payable ageing. They are never treated as Jones down-payment chains: Jones down payments are
   the `/SAPPCE` DPC tables and their own measure (`docs/measures/down-payment-chains.md`).

Live check (2026-12-21): the pilot copy `JOD_PILOT.BSIK`/`BSAK` does carry `ZFBDT`, `ZTERM` and
`ZLSPR`, and QAS `T052` exists with 27 payment-term entries. The fields are therefore real and
reachable; they are simply not in this project's RAW model. Adding them is an allow-list change
plus Finance decision 0.9, not a new SAP table discovery.

### 2.3 What can be delivered now

An as-of, posting-age, signed AP position from real RAW data, with company/currency/basis
buckets, coverage, source-control staging and run-now registration. It is honestly labelled
posting age, not overdue. Reconciliation to FBL1N is a worksheet until the owner supplies a
control relation from SAP.

## 3. Procurement People - source availability

### 3.1 Available in this project's RAW source

| Required field | Source | Field | Availability | Issue |
|---|---|---|---|---|
| PO number | EKKO/EKPO | `EBELN` | Yes | - |
| PO item | EKPO | `EBELP` | Yes | - |
| Company code | EKKO | `BUKRS` | Yes | Header level |
| PO document date | EKKO | `BEDAT` | Yes | **Not** the creation date |
| PO type/category | EKKO | `BSART`/`BSTYP` | Yes | - |
| PO currency | EKKO | `WAERS` | Yes | - |
| PO line value | EKPO | `NETWR` | Yes | Document currency only |
| Creator identifier | EKKO/EKPO/EBAN | `ERNAM`/`AFNAM` | **No** | Not in RAW; personal data (old-project decision D7) |
| Creation date | EKKO/EBAN | `ERDAT` | **No** | `EKKO` has no `ERDAT` at all (`AEDAT` is last change, `BEDAT` the document date); `EBAN-ERDAT` exists in the pilot copy but EBAN is not loaded |
| Purchasing group | EKKO | `EKGRP` | **No** | Not in RAW |
| Purchasing group description | T024 | `EKNAM` | **No** | Table not loaded |
| Requisition number/item | EBAN | `BANFN`/`BNFPO` | **No** | EBAN not loaded in this project (QAS has 238,063 FY2025 rows) |
| Requisition creator/date | EBAN | `ERNAM`/`ERDAT`/`AFNAM` | **No** | EBAN not loaded |
| Requisition value/currency | EBAN | `PREIS`/`WAERS` | **No** | EBAN not loaded |
| Requisition-to-order link | EBAN/EKPO | `EBELN`/`EBELP` in EBAN | **No** | EBAN not loaded |

Live check (2026-12-21): the HDI container has `SRC_EKKO` and `SRC_EKPO` but no `SRC_EBAN`,
`SRC_T024`, `SRC_T052` or `SRC_LFC1`. The pilot copy `JOD_PILOT` does hold `EBAN` (with
`ERDAT/ERNAM/AFNAM/BANFN/BNFPO/EKGRP/PREIS/WAERS`) and `EKKO.ERNAM/EKGRP`, but not `T024`. QAS
`T024` exists with 70 entries. `EKKO` has no `ERDAT`.

### 3.2 Why the source cannot yet answer the report's questions

- **Creator activity and classification** need `ERNAM`/`AFNAM`, which are personal data. The
  previous project's decision D7 keeps them restricted until the owner/DPO approves purpose,
  retention, jurisdictions and DPIA. This repository records no decision approving them.
- **Purchase requisitions** need `EBAN`. It exists in QAS but is not in this project's load
  plan; adding it is an SAP source/allow-list change.
- **Purchasing group** needs `EKGRP` and `T024`.
- `EKKO.BEDAT` is a document date, not a creation date. Counting it as "creation activity"
  would mislabel the measure.

### 3.3 What can be delivered now

A source-aware publication that reports the supported PO activity (distinct PO headers, on an
explicitly labelled document-date basis) and visibly marks creator classification as not
available, naming the missing fields and the owner approvals. No creator ID is extracted,
stored or published. The existing PO-count control is the independent check for that activity.

## 4. Decisions and owner actions required

| # | Owner action | Blocks |
|---|---|---|
| 1 | Finance decision 0.9: payment-age basis (posting date is the only implemented one) | Any change from posting age to due-date ageing |
| 2 | Approve adding `ZFBDT`, `ZTERM`, payment-block fields and `T052` to the source allow-list | Due-date ageing, overdue, blocked amount |
| 3 | Settled by owner decision 33: Payables Ageing matches FBL1N; standard SAP special G/L is shown separately, not in the payable, and never treated as Jones down-payment chains | — |
| 4 | Decide whether pre-FY2025 open items may be loaded (would change decision 19) | Complete as-of opening balance |
| 5 | D7 privacy approval for `ERNAM`/`AFNAM` and creator classifications | People creator activity |
| 6 | Approve adding `EKKO-ERNAM/EKGRP`, `EBAN` and `T024` to the source allow-list (EKKO has no creation date) | People requisitions, creators, purchasing groups |
| 7 | Provide an approved FBL1N control extract relation for `jod.load.controls.payables_ageing` | SAP reconciliation of AP ageing |

None of these can be executed by an agent: SAP access changes and personal-data decisions are
owner-only under `AGENTS.md`.

## 5. Implementation summary

Two additive slices are being built on `opencode/phase1b-payables-people`:

- Payables Ageing: real RAW reconstruction (`BSIK`/`BSAK`/`BKPF`/`T001`/`TCURX`), as-of
  posting-age buckets, coverage, source-control staging, run-now job registration and tests.
- People: source-aware build that publishes the supported PO activity with
  `not_available` creator coverage, names the missing source fields, stages against the
  existing PO-count control, and never writes creator IDs.

Neither slice fabricates data, and neither claims SAP reconciliation.

## 6. Demonstration readiness verdict

| Report | Verdict | Reason |
|---|---|---|
| Payables Ageing | **Conditional**: code can be operational; live numbers need controls | Real RAW path is implementable; an approved source control and a QAS load are required before publishing. Due-date/overdue/blocked views remain out of scope. |
| Procurement People | **Not ready for full demonstration** | Creator, requisition and purchasing-group sources are absent, and creator IDs need owner/DPO approval. Only PO-count activity can be shown honestly. |

## 7. How this stays inside the rules

- No business row, name, document number or credential is recorded here; only table, field and
  aggregate count evidence.
- The owner's already-signed-in SAP WebGUI, BAS and HANA Database Explorer sessions were used for
  metadata-only checks on 2026-12-21 (QAS client 300, display/read only, bounded to at most 200
  entries). Nothing was written to SAP or HANA and no credential was typed, read or stored. The
  findings are in `docs/field-evidence.md`.
- No synthetic fixture is used as a live publication.
- The last valid publication is preserved when a build fails: staging records a failed version
  and only a checked version can move `jod.mart.Active`.
