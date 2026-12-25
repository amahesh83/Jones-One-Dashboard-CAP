# Drill-down pilot contract: Open Commitment

Status: **contract for the approved pilot (decision 36). No pilot code merges before Codex has approved this sheet and its pull request has merged.** Two functions it reuses are already on `main` and change no result: `poLedgerLines` and `openOfLine`. See section 2 for the result of checks R1 and R2.
The server, screens and tests builders all work from this sheet. A change to it is a pull request, not a private agreement.

The owner approved the pilot, not this sheet item by item. Items marked **PROPOSED** are not approved by the owner or Finance.
Where the sheet hides lines with nothing open (F3), gives value and no quantity (F4) or shows the supplier code (F8), that is a pilot default on a question that is still open, not a decision. The F numbers are those of the drill-down assessment, which is a project record and not in this repository.

## 1. What the user can do

Total → View items → order lines → one line → its receipts and invoices → back to the same row.

The pilot covers Open Commitment only. It adds no table, load, rebuild or SAP field.

## 2. Before any code

| Check | Pass |
|---|---|
| R1 | The live `open-commitment` and `commitment-ageing` versions have the same `load_id` |
| R2 | For each company, on every basis, currency and category, the sum of Ageing lines equals the Open Commitment group |
| R2 | `lines_outside_window` is 0 and `lines_truncated` is false, for each company |

**Result of the DEV checks on 23 December:** R1 passed. R2 passed for 15 of 17 companies. IE01 and IE02 failed: each has exactly 5,000 stored lines. That was the most the old build kept for one company, so the cap is very likely the cause. Commit `fb0c1b5` removed the cap on 22 December, after the live load was built. An approved rebuild or load should give complete lines.

**Owner decision, 23 December 2026:** the pilot starts with the 15 complete companies. IE01 and IE02 show "Transactions not available yet" until an approved rebuild publishes complete lines. The server repeats the conditions **for the clicked company** on every request. No company code is written into the program. If a condition fails, that company returns state `WAITING` with no rows, its total stays visible, and other companies are not affected. IE01 and IE02 open by themselves once complete lines are published.

**Conditions for the clicked company.** An equal total is not enough: a missing positive line and a missing return of the same size leave the total unchanged. All of these must hold, on zero rows too, before any filter. P1 to P5 are checked on every request. P6 to P8 are proven once for a published pair (section 2.1), and every request needs that proof:

| No. | Condition |
|---|---|
| P1 | The live `open-commitment` and `commitment-ageing` versions have the same `load_id` |
| P2 | The company has a row in `jod.mart.CommitmentAgeingCoverage` at that Ageing version, with `lines_outside_window` 0 and `lines_truncated` false |
| P3 | The number of `CommitmentAgeingLines` rows stored for the company equals `included_lines` in that row. The table key makes each order line unique |
| P4 | For the clicked basis, currency and category, and for **each age band**, the number and the sum of the lines equal `lines` and `open_commitment` in `jod.mart.CommitmentAgeingGroups`. No band exists on one side only |
| P5 | The bands together equal `jod.mart.OpenCommitmentGroups.open_commitment` for the same group. Amounts only: `line_count` there also counts lines with nothing open (deleted, finally invoiced, no invoice expected, fully invoiced), so it is normally higher and is never compared with Ageing lines |
| P6 | Every line of the company has the right age and band: `age_days` is the number of days from `document_date` to the coverage row's `business_date`, never today's date, and `bucket` is the band that `srv/measures/commitmentAgeing.ts` gives for that age. The date is a real date and the age is inside the look-back (`outsideWindow`): 0 to `max_lookback_days`. A missing or invalid date, a date after `business_date` or an older age fails |
| P7 | Every line of the company matches its order in the same load, source and client: `raw.EKKO` has the same company (`BUKRS`), order date (`BEDAT`), currency (`WAERS`) and category (`BSTYP`), `raw.T001` has the same local currency, and the item exists in `raw.EKPO`. The open amounts are not above zero for a return item (`RETPO`) and not below zero for any other. Values are compared after the ledger's own mapping (`BEDAT` is `YYYYMMDD`, `BSTYP` is a code, `RETPO` is `X` or blank). A line whose order, item or company currency is missing in RAW is a failure and is counted, never lost in a join |
| P8 | **Every order line, one by one.** The stored lines of the company are exactly the lines that the shared calculation gives from the same load, with the same open amount on both bases. Section 2.1 |

Counts and sums cannot see two equal orders that are stored in each other's age band, date, company or currency. P6 and P7 can, because they check each line against its own date and its own order. The database groups the company's lines by these fields, and the code checks each group with the functions that built the lines. One wrong line is enough for `WAITING`.
Two orders in the same band with each other's **different** amounts pass P1 to P7, and every total stays right. An amount filter would then return the wrong order and leave out the right one. Only P8 sees this, so no list, filter result, `NO_ROWS` or "no match" is given without it.

A missing Ageing group is a real zero only if P1 to P3 and P6 to P8 hold, the company has no line in that currency and category, and the Open Commitment group is present and exactly zero. A missing coverage row, or any other missing group, is `WAITING`, never zero.
R1 and R2 did not test P3, P4 and P6 to P8 on DEV, and R2 counted a missing Ageing group as zero. The rules here are stricter. A company that fails them there shows `WAITING`, never a wrong list.

### 2.1 The line proof (P8)

**What is compared.** The server walks the order lines of the clicked company in the pinned load, source and client: every `raw.EKPO` item whose `raw.EKKO` order has that `BUKRS` and an order date in the load's year, which is the population the build used. If the load's year is not known, the proof fails. It starts from RAW and not from the stored lines, so that a line missing from the stored list is found too.

| For each order line | Must hold |
|---|---|
| Calculation | `poLedgerLines` (`srv/po-ledger.ts`), then `openOfLine` (`srv/measures/commitmentAgeing.ts`) with the `categories` and `included_states` stored in the company's coverage row. Called, never copied |
| Open on at least one basis | Exactly one stored line with that order and item. `open_document` and `open_local` both equal the calculated amounts as exact decimals, a zero on one basis included. Same currencies, category and order date |
| Not open on either basis, left out by the rules, or listed by the ledger as not valued | No stored line. The published total leaves these lines out too |
| Refused by the ledger code | The proof fails |
| At the end | The stored lines matched equal `included_lines` (P3). A stored line outside the walk fails here |

Both bases are compared for every line, so one proof covers every basis, currency and category of the company. There is no tolerance, adjustment or replacement value.

**How it runs**

| Point | Rule |
|---|---|
| Batches | At most 500 order lines, the limit of `poLedgerLines`, in order and item order, each starting after the last key. If a batch has too much history, it is halved. One line that is still over the limit fails the proof |
| When | The first request that needs it starts it, after all access and version checks. It runs outside that request, one proof at a time in the process. Requests for the same key share it. It uses only the pinned load and company, and keeps nothing about the person |
| While it runs | `WAITING`. A request may wait up to 5 seconds for the result (**PROPOSED**) |
| Time limit | 10 minutes (**PROPOSED**), then it has not finished |
| Result | Passed, failed, or not finished. Only "passed" allows `READY` or `NO_ROWS`. The parent total stays visible in every case |

P6 and P7 are checked in the same proof, because they read the same fixed rows.

**How long a result is valid**

| Point | Rule |
|---|---|
| Key | `load_id`, both versions, company, the load's `loaded_at`, and all values of the company's coverage row. Another value in any of them needs a new proof |
| Data | The rows of a published load are never changed by the app. P1 to P5 still run on every request |
| Rules | The result is kept in the memory of the running program only. A new program version, and so a changed rule, starts with none. So does a restart |
| Age | 24 hours at most (**PROPOSED**). Then it is proven again |
| Contradiction | If a page or `document` works out another open amount than the stored one, or the ledger refuses its line, the result becomes "failed" at once and the answer is `WAITING` |
| Failed or not finished | "Failed" is kept as long as "passed" would be. "Not finished" is tried again on a request after 10 minutes (**PROPOSED**) |

It needs no table and no schema change. No order number or amount is kept in the result or logged: only the key, the outcome, the number of the failed condition and counts. The answer never says which line failed.

**What it does not prove.** It proves that the list agrees with the copied SAP rows under today's rules, not that it agrees with SAP. If someone changed stored amounts by hand after the proof, without changing a count or a total, only the row check on a page or the next proof would find it.

## 3. The figure

| Point | Rule |
|---|---|
| Rule | As `docs/measures/open-commitment.md`. The pilot changes no calculation |
| Rows | `jod.mart.CommitmentAgeingLines` at the paired version |
| Chosen basis | `DOCUMENT` uses `open_document` and `currency_document`. `LOCAL` uses `open_local` and `currency_local` |
| Clicked figure | Always one Open Commitment group: company, basis, currency and category. An age band is a filter on that group, with its own `filtered_total`. The pilot opens nothing from an Ageing total |
| Zero rows | Rows whose open amount is zero on the chosen basis are left out. Ageing also keeps lines open only on the other basis |
| Currency | One currency per request. Never a total across currencies |
| Meaning | A value still to be invoiced. It is not a quantity still to be delivered and not an ME2N figure |
| Wording beside the total | **PROPOSED:** "Receipts and invoices to the end of 2025. Order status as copied from SAP." |
| Count label on the total | **PROPOSED:** "Order lines checked". The published count includes lines with nothing open, so it is never compared with the number of rows |

### 3.1 In group currency EUR

`explore`, `document` and `history` take `currency_view` and `expected_rate_type`, as `summary` does (decisions 37 and 38).
With `currency_view` EUR:

- The figure is a company and a category, whatever the currencies of its lines. `basis` and `currency` are not read.
- `expected_rate_type` is the type on screen: another one is 409, and a request with a `marker` must send it. A marker
  belongs to one rate type. A version without EUR, or with EUR held back, is 424.
- P4 compares the age bands in EUR with the lines, and P5 the sum of the bands with the Open Commitment figure in EUR.
  The line proof (P6 to P8) is the same: it is about the lines, not about a currency.
- `parent_total`, `population_total` and `filtered_total` are sums of stored EUR amounts. A line without a rate has no
  `open`, is in the pages all the same (sorted as zero), and is counted in `lines_without_rate` and
  `filtered_without_rate`. A total of which no line has a rate is null.
- Each row and line gives `open`, `ordered`, `received` and `invoiced` in EUR at the rate of the key date, with
  `original_open`, `original_currency` and the rate used. A history record has `value_eur` at the same rate.
- `open_min`, `open_max` and sorting by `open` work on the EUR amount.

## 4. Server requests

Service path `open-commitment-detail`, `@requires: 'DASH_Viewer'`. Three unbound actions, called with POST so that searches and document numbers stay out of the address.

### 4.1 `explore`

| Input | Type | Rule |
|---|---|---|
| `companies` | String | As every other service: codes, or `all` |
| `company_code` | String(4) | The clicked company. Must be among the chosen companies |
| `basis` | String(8) | `DOCUMENT` or `LOCAL` |
| `currency` | String(3) | Required |
| `category` | String(24) | `PO` in the pilot |
| `expected_version` | Integer | Required. The Open Commitment version on screen |
| `expected_detail_version` | Integer | The Commitment Ageing version from the first answer. May be left out only on the first page of `explore`. Required with a marker |
| `bucket` | String(8) | Optional. A published age band: `0-30`, `31-60`, `61-90` or `91+` with today's settings. Anything else is 400 |
| `purchasing_group`, `supplier_code` | String | Optional, exact |
| `date_from`, `date_to` | Date | Optional, order date, both or neither |
| `open_min`, `open_max` | String | Optional exact decimals, chosen basis |
| `search` | String(40) | Optional. Order number or supplier code, "starts with". Letters and digits only |
| `sort` | String | `document_key` (default), `document_date`, `age_days`, `open`, each with `asc` or `desc` |
| `top` | Integer | 25, 50 (default) or 100 |
| `marker` | String | Empty for the first page |

| Output | Content |
|---|---|
| `state` | `READY`, `WAITING` or `NO_ROWS`, see section 5.2 |
| `version`, `detail_version` | The live Open Commitment and Commitment Ageing versions |
| `published_at` | When the Open Commitment version went live: `jod.mart.Active.changed_at`, from the same read as the version |
| `parent_total` | The published group total (`jod.mart.OpenCommitmentGroups.open_commitment`) |
| `population_total`, `population_rows` | All rows of the group before filters |
| `filtered_total`, `filtered_rows` | All rows after filters, not only this page |
| `ties` | True only if conditions P1 to P8 in section 2 all hold |
| `rows` | One page, see 4.2 |
| `next_marker` | Empty on the last page |

`open` is sorted as a number, never as text. Amounts are exact decimal text. Totals are compared as decimals at six places, the stored scale, never as floating-point numbers. If `ties` is false, the state is `WAITING` and no rows are sent. Nothing is adjusted to make a total agree.

### 4.2 Row

| Field | Source |
|---|---|
| `document_key`, `line_key`, `document_date`, `age_days`, `bucket` | `CommitmentAgeingLines` |
| `row_key` | Not stored. Built from company code, `document_key` and `line_key` |
| `open`, `currency` | Same line, chosen basis |
| `supplier_code`, `purchasing_group` | `raw.EKKO` `LIFNR`, `EKGRP`, same load, source and client |
| `supplier_name` | `raw.LFA1` `NAME1`, same load, source and client. Only for roles in `names_roles` |
| `ordered`, `received`, `invoiced` | The PO ledger code in `srv/po-ledger.ts` (`net_*`, `received_*`, `invoiced_*` of the chosen basis), run for the order lines on this page only |
| `delivery_completed`, `final_invoice`, `invoice_expected`, `return_item` | Same ledger result |
| `row_check` | True if the open amount worked out from the ledger line equals the stored one. Empty if the other amounts are left out because of too much history. Never false in an answer |

- The ledger rules are called, never copied. Making them callable for a list of order lines (order and item) must not change any existing result.
- The page call reads only the items and history of those lines. The checks that need the whole load (orphan rows, source control totals) ran when the version was built and are not repeated on a page.
- Received and invoiced need every history row of a line, so that read is never cut. If one page needs more than 10,000 history rows (**PROPOSED** technical limit), its rows show the open amount only and say "Too many receipts and invoices to show the other amounts here". A part of a sum is never shown.
- A ledger line holds no open amount. `row_check` uses the same calculation Commitment Ageing uses (`srv/measures/commitmentAgeing.ts`), including the return sign and the rules that leave a line out. Only the calculation for one line becomes a shared function. `calculateCommitmentAgeing` itself is not run on a page, because it checks the whole ledger against whole-load totals.
- `row_check` is a second check, not a replacement for P8. If a line on the page does not agree, or the ledger code refuses it, no rows are sent: the answer is `WAITING` and the proof becomes "failed" (section 2.1). A wrong amount is never shown with a warning beside it.
- The supplier name follows decision 14 and is never a filter, sort or search field.
- Not returned: creator, purchasing group name, item text, quantities.

### 4.3 `document` and `history`

Both take `companies`, `company_code`, `basis`, `currency`, `category`, `expected_version`, `expected_detail_version`, `document_key` and `line_key`, all required. `history` also takes `type` (optional: `1` receipts, `2` invoices, empty both), `top` and `marker`.

**The line must be part of the clicked figure.** Holding the company is not enough. Before the server reads any RAW detail for the requested keys, it finds the line in `CommitmentAgeingLines` at the pinned version, with the same company, currency and category, and an open amount on the clicked basis that is not zero. If it is not there, the answer is 404 with one text, whether the line does not exist, belongs to another company, or is not part of this figure. Every RAW read then uses the load, source, client, order and item of that line, and `raw.EKKO` `BUKRS` must be the clicked company.

| Action | Returns |
|---|---|
| `document` | The row above on both bases, with `row_check` for each basis under the same rule, delivery dates (`raw.EKET` `EINDT`), and one entry per account assignment with cost centre, G/L account and WBS (`raw.EKKN` `KOSTL`, `SAKTO`, `PS_PSP_PNR`) |
| `history` | One row per `raw.EKBE` record of type 1 or 2 (`VGABE`): type, posting date, fiscal year, document number, and the value **posted in SAP** in document and local currency |

- Delivery dates and account assignments: at most 100 each, in key order, with the full count. If there are more, the screen says "First 100 of 240 shown".
- History sorts by `BUDAT`, `VGABE`, `GJAHR`, `BELNR`, `BUZEI`, `ZEKKN`, so that pages neither repeat nor skip a row. With order and item, that contains the whole key of `raw.EKBE`.
- **Posted and counted values are different things.** `history` shows posted values: `WRBTR` in `WAERS` and `DMBTR` in `HSWAE`, with the currency's decimal places from `TCURX`, and the sign from `SHKZG` applied once. `document` shows the counted `received` and `invoiced` amounts, which the open amount uses.
- Counted receipts are quantity times order price at the order's own rate, not the posted receipt value (`srv/po-ledger.ts`). Counted totals also turn the sign for a return item and are never below zero. So the history rows can add up to a different amount.
- The history tabs therefore show no total, and say: "Values as posted in SAP. The open amount counts receipts at the order price, so these rows can add up to a different amount."
- A posted value that is missing is shown as "Not available", never as zero.
- Order, network, asset, project and profit centre (`AUFNR`, `NPLNR`, `ANLN1` and `ANLN2`, `PROJN`, `PRCTR`): when the stored value is null, the load did not copy the field (loads made before commit `edb17a5`), and the screen says "Not copied in this load". An empty value means SAP holds none.
- History is never added to the order line. One line can have many rows.
- Reversals and returns are shown as signed rows. The pair is not linked, because that link is not proven.
- History holds the rows of the pinned load, of the same two types that the ledger counts. Today's loader copies `EKBE` for fiscal year 2025 only. The screen names the fiscal years the load holds and never claims there is nothing outside them. If a later load holds reversals from a later year (decision 30), they appear with their own posting date.
- The Accounting tab says "Link not available from the data we hold" for accounting documents and payments.

## 5. Checks each action must make itself

The shared checks in `srv/scoped-service.ts` run on `READ` only. **An action gets none of them automatically.**

### 5.1 Order of checks

| Step | Check | Answer if it fails |
|---|---|---|
| 1 | `chosenCompanies`, on every request, and `company_code` is among them | 403 or 400, as other services |
| 2 | Input allow-list. Both expected versions are present, except as 4.1 allows (`checkVersion` accepts a missing one, so the action checks this itself) | 400 |
| 3 | Read both live versions, their loads and `published_at` once. The Open Commitment version holds the clicked company | 424 |
| 4 | Both expected versions are still the live ones | 409 |
| 5 | Conditions P1 to P5 in section 2, then a valid passed proof of P6 to P8 (section 2.1). For all three actions, and before any filter, sort, marker or count is used. `liveVersion` answers 424 when Ageing is not published for the company; here that becomes `WAITING` | `WAITING` |
| 6 | `document` and `history`: the line is part of the clicked figure (section 4.3) | 404 |
| 7 | Marker matches | 400, or 409 if only a version changed |
| 8 | Names withheld | The name field is left out. No name is accepted as an input (step 2) |
| 9 | After the last read: the person still holds the companies and the role, and both versions are still live. Access is checked by the same rule as the export (`checkStillAllowed` in `srv/export.ts`) | 403 or 409 |
| 10 | Audit row written before the answer | No audit row, no data |

**Two versions, pinned together.** Every read uses the versions and the load found in step 3, never "the live one" again. The screen sends both versions with every later page, `document`, `history` and Back. The server never moves a view to a newer version by itself.

**Marker:** holds the last sort values and row key, plus a fingerprint of both versions, companies, clicked company, basis, currency, category, filters, search, sort and page size. Every `explore` sort ends with `document_key, line_key`. A `history` marker is separate: it holds all six sort values, and its fingerprint also covers the order, item and `type`. A marker that cannot be read, or belongs to another action, is 400. The marker is not signed, because it grants nothing: all checks run first every time, and its values are only used as query parameters inside the rows the person may already see.

**Audit row:** action name, companies, both versions, and the names of the filters used. No document number, supplier, search text, amount or marker, and no hash of them, because a short number can be found again from a hash (AUD-37, pull request 457). `recordQuery` stores the text it is given, so the action builds that text itself from names only and never passes the request. Error messages and logs follow the same rule.

### 5.2 What each answer means

| Answer | When | Screen says |
|---|---|---|
| `READY`, rows | Rows found | The rows |
| `READY`, `filtered_rows` 0 | The group has rows, none match the filters | No match, with "Clear filters" |
| `NO_ROWS` | `explore`: conditions hold and the group has no open line. `history`: the line has no receipt or invoice | Nothing open here, or no receipts or invoices in this load |
| `WAITING` | A condition in section 2 fails, or the line proof is running, failed or did not finish | Transactions not available yet |
| 400 | Input or marker not accepted | Could not show this. Start again from the total |
| 401 | Session expired | Sign in again |
| 403 | No access, or access changed | You do not have access |
| 404 | Line not part of this figure | This item is not available |
| 409 | One of the two versions changed | The data has changed. Refresh |
| 424 | Open Commitment not published for the company | Not published |
| 5xx, timeout | Failure | Could not load. Try again |

An answer that failed is never shown as zero or as an empty list.

## 6. Limits

| Limit | Value |
|---|---|
| Rows in one answer | 100. For `document`, 100 of each list, with the full count |
| History rows read for the counted amounts of one page | 10,000 (**PROPOSED**), then the amounts are left out, never cut |
| Database reads | A fixed number per request, never one per row, always limited to the clicked company or to the order lines on the page. The line proof is apart from the requests: a fixed number per batch, at most 500 lines in memory |
| Totals and counts | Added by the database |
| Goal, **PROPOSED**, not measured, once the line proof has passed | First page 2 seconds, next page 1 second, 95th percentile, largest company. The CSRF token request counts too |

## 7. Screen

| Part | Rule |
|---|---|
| Reuse | `report-rows.jsx`, `report-frame.jsx`, `report-slice.js`, `router.js`, `focus-trap.js`, `preferences.js`. The shell, the 18 routes and the design tokens do not change |
| Address | `#/report/open-commitment/rows?slice=` with `company`, `basis`, `currency` and `ageGroup` only. Never a document number, supplier or search text. `bucket` is not used: it already means Category. `ageGroup` accepts `0-30` today but drops a plus sign, so the page writes `91+` as `91-plus` and shows it as `91+`. The page accepts only `0-30`, `31-60`, `61-90` and `91-plus`. Any other value is removed from the address and is not shown or sent. The shared pattern in `report-slice.js` stays, because PO Overview uses the same key for its own group keys |
| Requests | Through `actionWithCsrf` in `app/dashboard/api.js` |
| Private data | Document numbers, supplier, search text, filters, rows, scroll position and markers stay in the memory of the page. Never in the address, `history.state`, local or session storage, saved preferences or layouts, console or error text. They are cleared on sign-out, expired session, lost access, a version change and a change of companies |
| Table | Order and item stay visible when scrolling sideways. The table scrolls inside its own box |
| Numbers | The shared formatter for every amount. Order, item and supplier codes are never formatted and keep leading zeros |
| 390 px | Stacked rows, full-screen detail |
| Drawer tabs | Items, History, Receipts, Invoices, Accounting |
| Back | From the detail to the list: restores filters, search, sort, page, scroll and focus from memory, then asks the server again with both versions. After a browser reload only the address remains, so the list opens on its first page without search |
| All companies | Totals for every company as today. Each complete company has "View items". The others say "Transactions not available yet". No mixed list of companies |
| States | Loading, and each answer in section 5.2. Each has its own words |
| Export | Not in the pilot. The page says "Export of these rows is not available yet". It never exports a different set of rows |

## 8. Tests

Synthetic data only. Each regression test must fail on the wrong behaviour.

| Area | Must prove |
|---|---|
| Totals | `population_total` equals `parent_total` for each basis. All pages together equal `filtered_total`, at every page size and sort |
| Completeness | Each gives `WAITING`: a positive line and an equal return both missing, a line stored in the wrong age band, one band too high and another too low by the same amount, a missing coverage row, a missing Ageing group with a non-zero total. A real zero gives `NO_ROWS` |
| Swapped lines | Two lines of equal value with their **age bands swapped** give `WAITING`, although every count and sum is unchanged. The same for swapped band and age, swapped band, age and date, swapped company, swapped currency, and equal amounts swapped between an order and a return. Unchanged lines give `READY`. The answer is the same on a later day |
| Swapped amounts | P1 to P7 all hold in each case, and the answer is `WAITING`: two **different** amounts swapped inside one band. The same with `open_min` between the two amounts, where the stored rows would return the wrong order and leave out the right one: no row, no count, no "no match". A zero and a non-zero amount swapped on the clicked basis only, and on the other basis only. A line and an equal return missing from the lines, the counts and the groups alike. A stored line that the rules leave out |
| Line proof | A fault, a refused line, or a line with too much history in the **last** batch gives `WAITING` on the first page already. An unchanged group with several batches gives `READY` with the same rows and totals as before, also when most lines of the company have nothing open and the Open Commitment `line_count` is far above the number of Ageing lines. No `READY`, `NO_ROWS` or "no match" while it runs, after a time-out or after an error. Two pages use one proof. A new version of either measure, another load, a changed coverage row, 24 hours or a restart needs a new one. Two requests at once start one. A person without access starts none. A row that does not agree on a page turns "passed" into "failed". Nothing kept or logged holds an order number or amount |
| Dates and mapping | Age 0, 30, 31, 60, 61, 90, 91 and `max_lookback_days` pass in their own band. One day older, a date after `business_date`, and a missing or invalid date fail. A missing order, item or company currency in RAW fails. A row of another load, source or client never fills the gap |
| Membership | 404 with the same text for a guessed order, an order of another company, a deleted or finally invoiced line, a line of another year, another currency, and a line open only on the other basis. No RAW row is read for the requested keys in these cases. Conditions P7 and P8 read only the order lines of the clicked company |
| Rows | Zero on the chosen basis is left out. No row repeats or goes missing when sort values are equal |
| Cases | Return, credit, over-invoiced, final invoice, delivery completed, no invoice expected, split account, foreign currency, zero group with no rows |
| Pairing | Different loads, a line outside the window, truncated lines or a changed total each give `WAITING` for that company only. A company with more than 5,000 lines shows all of them |
| Access, for each action | Company not held, document of another company, several companies chosen and a line of one that was not clicked, access removed between pages and during a request |
| Version, for each action | An old version of either measure gives 409. A missing one gives 400. Only Ageing changes between two pages, during a request, or before `history`: 409, never mixed rows. The same after a rollback and a new publication |
| Posted and counted | Receipt price different from the order price, a currency with 0 and with 3 decimal places, return item, reversal, total below zero, missing posted value. Local and document amounts are checked separately |
| Large lines | One order with many items reads only the items on the page. More than 100 delivery dates or assignments shows the full count. More history rows than the limit hides the amounts. History pages neither repeat nor skip a row |
| Names, for each action | A viewer never receives, sorts, filters or searches a name |
| Audit, for each action | One row before the answer, no values in it. If it cannot be written, no data is sent |
| Marker | Changed company, basis, filter, sort, search, page size, order, item or type gives 400. So do an unreadable marker and one from another action. A changed version gives 409 |
| Answers | Each row of section 5.2, for each action |
| CSRF | `approuter/xs-app.json` keeps `csrfProtection` on the `/odata` route. The screen sends the token through the shared helper |
| Private data | With marked test values for order, supplier and search: none appears in the address, `history.state`, local or session storage, console, error text, logs or audit rows. A changed `ageGroup` in the address is removed |
| Existing exports | The Commitment Ageing line export still refuses a cut list (`LineListIncomplete`), and the Open Commitment export gives the same file as before |
| Browser | Total to history and back to the same row, by mouse and by keyboard, at 390 and 1440 px |

What these tests cannot show, or need first:

- That the approuter refuses a POST without a token can only be checked on DEV, as a separate approved step. The browser suite uses a stand-in approuter.
- The current build never truncates, so the truncated case is made by changing the stored coverage row in the test database.
- The browser test needs a synthetic Open Commitment and Commitment Ageing pair from one load, with PO rows behind it. The browser test server publishes Invoiced only today.
- The speed goal in section 6 needs DEV volume.

## 9. Who changes what

| Lane | Files | Starts |
|---|---|---|
| Server | New `srv/open-commitment-detail-service.cds` and `.ts`, new `srv/open-commitment-detail-check.ts` (conditions P1 to P8 and the line proof), small changes in `srv/po-ledger.ts`, `srv/measures/commitmentAgeing.ts` and `srv/export.ts` (`checkStillAllowed` made callable) | After Codex has approved this sheet and its pull request has merged |
| Screens | `app/dashboard/pages/open-commitment/`, `report-rows.jsx`, `report-rows.js`, `registry.js`, `report-notes.js` | After Codex has reviewed this sheet and its pull request has merged |
| Tests | New `test/open-commitment-detail*.test.js`, new `e2e/open-commitment-detail.spec.js`, `e2e/server.js` and new `e2e/open-commitment-detail-data.js` | With the server work |

One open pull request at a time on each shared file. `srv/po-ledger.ts` is also held by AUD-01, 02 and 03.

## 10. Still open

| Question | Who |
|---|---|
| Date wording for the pilot, and the balance date for production | Owner, then Finance |
| Orders dated before 2025. They stay out under decision 19 | Finance and owner |
| "Order lines checked", and showing lines with nothing open | Finance |
| Quantities, item text, plant, service entry sheets | Need SAP fields that are not copied |
| Finance decisions F2 to F11 of the drill-down assessment | Finance and owner |
| How long the line proof takes on HANA for the largest open company. Not measured. Until it passes, the company shows "Transactions not available yet" | Server builder, on DEV, before the pilot opens |
| Codex's review of the pilot itself | Later, by the owner's decision. Codex reviews this sheet first, before any pilot code |

**Two separate gates.** Rows that agree with the total prove internal agreement only. Agreement with SAP is a separate check, and the page never claims it.
