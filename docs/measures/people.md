# People (B11)

Status: **synthetic contract (`parity/people`) plus real-source PO activity build, publisher and `people` run-now job in code; SAP source mapping unverified; not reconciled to SAP; no live publication evidenced; creator display is admin-controlled (`people.show_creator`, default false).**

Status (real source): **supported PO header activity is built from RAW; creator classification stays `not_available` until an approved identity input is supplied.**
The supported activity is per-company distinct PO header counts on the **document-date basis**
(`EKKO.BEDAT`, explicitly not a creation date). On the owner's instruction EKKO-ERNAM (creator ID)
and EKKO-EKGRP (purchasing group) are now loaded into RAW. The run-now job calls
`buildPeopleFromLoad` with companies and year bounds only: no identity map or A65 creator list is
supplied, so `creatorSplit` returns `not_available` and no creator ID is stored or returned; only
the per-company distinct PO header count is published. The admin setting `people.show_creator`
defaults to false: while off, the creator ID is never returned by the People service or written to
the published report. When an approved identity input is supplied and an admin enables
`people.show_creator`, the People groups show `creator_id`. `EBAN` (purchase requisitions: all
requisitions with `ERDAT` in the load year, client 300, fields `BANFN`, `BNFPO`, `ERDAT`, `EKGRP`,
`PREIS`, `WAERS`, `BEDAT`, `LOEKZ`, `MENGE`; no `ERNAM`/`AFNAM`) and `T024` (purchasing-group text:
`EKGRP`, `EKNAM`, whole client-filtered table) are now in the RAW model and load plan. PR activity
and creator detail beyond the PO header remain undelivered: `EBAN-ERNAM`/`AFNAM` are not loaded,
so the requisition path stays unavailable, and SAP's `EKKO` has no `ERDAT` creation-date column
(`AEDAT` is last change, `EKKO-BEDAT` is the PO document date). The previous project's D7 privacy
decision's formal documentation (purpose, retention, DPIA, jurisdictions) is still an owner step
and is not done by this change; loading EKKO-ERNAM does not complete it.

## Definition and tooltip

For explicit companies and inclusive creation dates, count PR/PO documents and sum exact
document-currency amounts by company, document kind, creator class and currency. Classes are
technical, business and unclassified. Business is a floor; unmatched creators stay unclassified.
Without a technical key in the identity map or A65 list, make no technical or business split: with
creator display on, list every creator as unclassified; with it off, return only an unavailable
state and the in-scope document count.

Tooltip: “PR and PO documents created in the selected period, grouped by technical, business and unclassified creator. Business figures are a floor. Amounts stay in document currency.”

## Source fields

| Field | Source | Use |
|---|---|---|
| `company_code`, `document_kind`, `document_key`, `created_on` | Synthetic canonical creator ledger v1 | Scope, PR/PO, duplicate check; key is never returned |
| `currency_code`, `amount` | Synthetic canonical creator ledger v1 | Exact document-currency amount and grouping |
| `creator_id` | Synthetic canonical creator ledger v1 | Classification input; hidden by default and returned in People groups only when `people.show_creator` is on |
| `technicalUsers`, requester-alias targets | Owner identity map | Technical accounts and positive evidence that an ID is a person |
| technical/business creator keys | A65 owner list | Explicit class; internal input only, excluded from audit |

`EKKO-ERNAM` and `EKKO-EKGRP` availability is recorded in `docs/field-evidence.md` (TST 300 metadata
export, 2026-12-21); the reference code leaves the creator field (ERNAM or AFNAM) origin unverified
(`backend/creator_overview.py:16–21`).

## SAP source contract and availability

The source-aware build reads `jod.raw.EKKO`/`EKPO` for the load. `EKKO-ERNAM`, `EKKO-EKGRP`,
`EBAN` and `T024` are now in the RAW model and load plan. `EBAN` loads all requisitions with
`ERDAT` in the load year for client 300; `T024` loads the whole client-filtered configuration
table. `EKKO` has no creation-date field: `EKKO-BEDAT` is the document date and `EKKO-AEDAT` is
last change, never creation. When creator values are present the PO headers become creator rows
on the document-date basis; classification runs only when an identity map / creator list is
supplied (the run-now job supplies neither today, so coverage stays `not_available`), while
creator IDs are written only when the admin enables `people.show_creator` (default false). With
the setting off no creator ID is stored in CORE or returned by the service.

| Needed for | SAP table-field | Availability in this project's RAW | Approval needed |
|---|---|---|---|
| Company scope | `EKKO-BUKRS` | Loaded | None (already in source) |
| Supported PO activity date basis (document date, not creation) | `EKKO-BEDAT` | Loaded | None for a document-date-labelled PO count |
| Standard PO eligibility | `EKKO-BSTYP = 'F'` | Loaded | None (existing PO eligibility rule) |
| Distinct PO header | `EKKO-EBELN` | Loaded | None |
| PO currency and line value (future amounts) | `EKKO-WAERS`, `EKPO-NETWR`, `EKPO-EBELP` | Loaded | None |
| Creator ID | `EKKO-ERNAM` | Loaded; hidden by default through `people.show_creator` (off). While the setting is on, listed row by row in `People/Creators` (classified where an identity map / creator list is supplied, else unclassified). | Owner instructed loading; formal D7 privacy documentation (purpose, retention, DPIA, jurisdictions) remains an owner step. |
| Creator name | `V_USR_NAME` (`BNAME`, `NAME_TEXT`), client 300 | Read when People is built, only for the listed creator IDs and only while the setting is on; see "Creator names" | Owner approved the read on 23 December 2026 |
| Purchasing group | `EKKO-EKGRP` | Loaded | Owner instructed loading |
| Purchasing-group description | `T024` (`EKNAM`) | Loaded (`T024` whole table, client-filtered) | Owner confirmed SAP grant; metadata export 2026-12-21 |
| Requisition document and item | `EBAN-BANFN`, `EBAN-BNFPO` | Loaded (all requisitions with `ERDAT` in the load year, client 300) | Owner confirmed SAP grant; metadata export 2026-12-21 |
| Requisition creation date and creator | `EBAN-ERDAT`, `EBAN-ERNAM` (also `AFNAM` if approved) | `EBAN-ERDAT` loaded; `ERNAM`/`AFNAM` not loaded | Owner confirmed EBAN SAP grant; D7/DPIA owner approval for personal fields still required before `ERNAM`/`AFNAM` loading |
| Requisition value and currency | `EBAN-PREIS`, `EBAN-WAERS` | Loaded (all requisitions with `ERDAT` in the load year, client 300) | Owner confirmed SAP grant; metadata export 2026-12-21 |
| Requisition-to-order link (independent PR reconciliation) | `EBAN-EBELN`, `EBAN-EBELP` | Table loaded, but `EBELN`/`EBELP` are not in RAW | Owner model/allow-list addition if needed |

`EKKO-ERDAT` does not exist in SAP EKKO. `EKKO-AEDAT` is the last-change date, not creation, and is
never used as one; PO activity stays on the `EKKO-BEDAT` document date.

## Owner steps to unblock

1. Owner deploys the new `SRC_EBAN` and `SRC_T024` virtual tables and runs the normal bounded QAS
   reload (the SAP-side grant for `EBAN` and `T024` is confirmed; EKKO-ERNAM and EKKO-EKGRP are
   already loaded on the owner's instruction; owner-only SAP access; TST, QAS or DEV client 300,
   display/read only, bounded reads per `docs/sap-access.md` and `docs/field-evidence.md`; no PRD
   and no SAP writes).
2. Owner/DPO records the formal D7 privacy documentation for `ERNAM`/`AFNAM` creator IDs: purpose,
   permitted roles, jurisdictions, DPIA/works-council applicability, retention/erasure and approval
   of the creator list/identity map. This is still an owner step and was not done by loading
   EKKO-ERNAM; the People creator display is admin-controlled and off by default meanwhile.
3. Owner runs the normal bounded QAS reload and rebuilds People: creator rows are classified when
   the identity inputs are supplied, and `creator_id` is shown only when `people.show_creator` is
   on; the requisition path stays unavailable unless `EBAN` is loaded with `ERNAM` (not currently
   in RAW) and D7 approval.

## Reconciliation

The control (`people_orders`) is the source's own count of standard-PO headers (`EKKO`, `BSTYP = 'F'`, `BEDAT` in the
load year) and the value of their lines not marked for deletion (`EKPO-NETWR`), per company and document currency, read
from a table of totals kept with the reference copy (`CTL_PEOPLE_ORDERS` in `docs/runbooks/oracle-control-views.sql`).
The counts are compared with CORE `PeopleCoverage.documents` and, where creators are classified or listed, the counts and
amounts with CORE `PeopleGroups` per company and currency. An exact match stages `checked`; any difference,
including a company the control leaves out, stages `failed`, and a failed version can never
move `jod.mart.Active`. It is not the PO-count control: PO counts shows orders with an eligible line (`ACTIVE` or
`DELETED`), People every order created, so the two screens can differ by the held, blocked, unreleased, unvaluable and
empty orders. No SAP reconciliation is claimed.

Scope rule: an order with a blank company code is left out of the control. The load reads orders company by company
(`T001`), so it can never hold one. In the FY2025 copy this leaves out **1 order** (found 2026-12-23); every company is
still matched exactly. It is a scope rule, not a tolerance.

An order with no currency (`EKKO-WAERS` blank) is **not counted and has no amount**: owner decision D4
(`docs/blank-source-values.md`, section 12: they are test documents). Each is listed in the exception report
(`blank_po_currency`), the page shows their number per company, and the control has to match that number exactly. In the
FY2025 copy these are 3 orders (IE01 2, IE02 1; type `ZB`, category `F`). D4 names 4: the fourth also has a blank
company code, is in the reference copy only (2025, category `F`), and is already outside by the scope rule above.

There is no independent PR control yet; `EBAN` is now loaded, but no per-company requisition
control is built yet. An independent PR control would need `EBAN` loaded (company, `BANFN`/`BNFPO`,
an approved creation/posting date basis and scope flags), its own per-company requisition header
count as source control, and a bounded reconciliation to the PR population; People could then
stage PO and PR counts side by side.

## Rules

| # | Rule | Reference |
|---|---|---|
| 1 | Require company scope and ordered inclusive dates; preserve printable, unpadded company/document keys exactly and treat `r1` and `R1` as distinct. Bound and validate the complete ledger and reject duplicates/invalid values. | `backend/creator_overview.py:282–305,429–438`; `datastore/imports.py:54–65` |
| 2 | Limit A65 text to 256 KiB of UTF-8 with no row-count cap; accept CR, LF or CRLF. Audit stores counts only. Invalid/duplicate rows are count-rejected; conflicting classes for one key are refused. | `backend/creator_list.py:32–35,100–115,137–218` |
| 3 | Technical comes from the A65 technical list or identity-map technical users. Business comes from the A65 business list or requester-alias targets. Input disagreement in either direction is refused. | `backend/creator_overview.py:151–210` |
| 4 | Keep unmatched creators separate. Without any technical key, make no technical or business split and emit no zero class figures. With `people.show_creator` on, the source build lists every creator as unclassified with its document count and amounts, and coverage says that no list was supplied; with it off, report state, reason and document count only. (Project decision, to revisit once a list exists; the synthetic contract keeps the unavailable state.) | `backend/creator_overview.py:20–38,445–473` |
| 5 | Group by company, kind, currency and class; add exact decimals only within a group, supporting 80-digit operands and bounded exponents. Parse Decimal-compatible whitespace/Unicode digits and serialize like Python Decimal. Business is a floor; other class totals are exact. | `backend/creator_overview.py:211–237,317–417` |
| 6 | With `people.show_creator` off (default), creator keys never enter aggregate, published report or audit output; when on, `creator_id` appears only in People groups per admin opt-in. A collision with an output dimension fails closed. | `backend/creator_overview.py:381–427`; `backend/creator_list.py:12–20` |

## Sign and currency

Keep the supplied sign and exact decimal precision; do not invert, round, convert, or add across
currencies. Amounts use document currency. SAP stores amounts with two decimals, so the source build
shifts each by the currency's own places (`TCURX`) before adding; a currency whose places cannot be
told stops the build. **The amounts are to be confirmed**: the build compares them with the source
order lines, but Finance has not agreed the definition, and the page says so.

## Creator rows

While `people.show_creator` is on, the service serves one row per creator and group (`People/Creators`), with its
own counts and paging, and the page lists them by company and creator ID; no sort by count or amount is offered.
While it is off the entity is refused and the page neither asks for nor shows creator IDs. `People/Groups` carries
totals by class and never a creator ID.

## Creator names

A People build that lists creators also reads their display names from SAP (`V_USR_NAME` through the virtual table
`SRC_V_USR_NAME`): the user ID and the name, for the creator IDs of that load and no one else, client 300. The build also reads one e-mail
address for each of them (see below). Nothing else about a person is read (no telephone, postal address or HR data). The names are kept in `jod.core.PeopleCreatorNames`,
outside RAW, and joined to `People/Creators` when it is read.

A name is served only while `people.show_creator` is on **and** to a role that may see names (`names_roles`, the same
permission as company names): for any other role the column is left out, and a read that asks for, filters or sorts by
it is refused. Logs carry counts only. If the names cannot be read (for example the SAP user of the connection lacks the
authorisation for `V_USR_NAME`), People is still published with creators listed by ID, and the log says why. Turning the
setting on after a build lists no one: creators and names appear with the next build.

## Creator e-mail addresses

The same build reads one e-mail address for each listed creator: `USR21` (`SRC_USR21`) gives the person and address
numbers of the user ID, and `ADR6` (`SRC_ADR6`) their addresses, client 300. The address SAP marks as standard is
taken, else the first. It is kept in `jod.core.PeopleCreatorEmails`, outside RAW. No service or screen serves it yet.
While `people.show_creator` is off no creator is listed, so nothing is read. Logs carry counts only; if a table cannot
be read, People is published without addresses and the load is not affected.

## Group currency EUR

- Purchase orders only, for the orders and classes of the company currency totals. Each order line is converted at its
  order date by the rule of Committed. A company with books in EUR keeps its books amount. Returns are not negated, as
  in the other People amounts.
- `People/GroupsEur` gives the totals by class and `People/CreatorsEur` by creator, at the administrator's rate type,
  with the lines that have no rate counted. A group with no rate at all has no amount. `CreatorsEur` is refused while
  creator display is off, and names follow the same permission as in `Creators`.
- The lines behind the totals (`jod.core.PeopleEurLines`) hold a company, a class, amounts and a date: no order number
  and no person.
- Requisitions have no EUR figure: what the load holds for them is a price per unit, not a line value.
- A failed EUR check holds back EUR for that rate type only. A load without rates gives no EUR figure.

## Parity and reconciliation

`parity/people/input/ledger.csv` uses synthetic identifiers and reference commit
`0446c8235969bc92adc828580976dcfe87aaba07`. `test/people.test.js` checks the exact output against
`parity/people/expected.json`. Group document counts reconcile to the in-scope document count;
each document lands in one class and currency group. Duplicate documents and class disagreements
refuse the split. No SAP reconciliation is claimed.

## Open points

- Verify the creator field before real-data use. Owner maintains the list and identity map; real keys and mappings stay out of fixtures and audit.
- With `people.show_creator` off (default), publication stores only aggregate groups and per-company coverage and returns no creator ID; when on, creators are listed in `People/Creators`. Real creator-source mapping for requisitions, role-restricted serving beyond that, requester display, release timing, per-person reports, cycle times and fiscal periods remain out of scope; no technical key means unavailable, not zero.

## Reference-sheet correction

Reference `docs/metric-definitions.md:481–516` describes `datastore.people` activity, requester and
release-coverage functions. B11's creator classification and aggregate behavior are implemented
in `backend/creator_overview.py`: outputs are class/currency aggregates without person keys, and
business is labelled a floor. This sheet follows that code where the rule sheet differs.
