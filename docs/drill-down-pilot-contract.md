# Drill-down pilot contract: Open Commitment

Status: **contract for the approved pilot (decision 36). No pilot code exists yet, and none starts before Codex has reviewed this sheet and its pull request has merged.** See section 2 for the result of checks R1 and R2.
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
| R2 | For each company, on every basis, currency and category, the sum of Ageing lines equals the Open Commitment group. A missing Ageing group counts as zero |
| R2 | `lines_outside_window` is 0 and `lines_truncated` is false, for each company |

**Result of the DEV checks on 23 December:** R1 passed. R2 passed for 15 of 17 companies. IE01 and IE02 failed: each has exactly 5,000 stored lines. That was the most the old build kept for one company, so the cap is very likely the cause. Commit `fb0c1b5` removed the cap on 22 December, after the live load was built. An approved rebuild or load should give complete lines.

**Owner decision, 23 December 2026:** the pilot starts with the 15 complete companies. IE01 and IE02 show "Transactions not available yet" until an approved rebuild publishes complete lines. The server repeats the conditions **for the clicked company** on every request. No company code is written into the program. If a condition fails, that company returns state `WAITING` with no rows, its total stays visible, and other companies are not affected. IE01 and IE02 open by themselves once complete lines are published.

## 3. The figure

| Point | Rule |
|---|---|
| Rule | As `docs/measures/open-commitment.md`. The pilot changes no calculation |
| Rows | `jod.mart.CommitmentAgeingLines` at the paired version |
| Chosen basis | `DOCUMENT` uses `open_document` and `currency_document`. `LOCAL` uses `open_local` and `currency_local` |
| Zero rows | Rows whose open amount is zero on the chosen basis are left out. Ageing also keeps lines open only on the other basis |
| Currency | One currency per request. Never a total across currencies |
| Meaning | A value still to be invoiced. It is not a quantity still to be delivered and not an ME2N figure |
| Wording beside the total | **PROPOSED:** "Receipts and invoices to the end of 2025. Order status as copied from SAP." |
| Count label on the total | **PROPOSED:** "Order lines checked". The published count includes lines with nothing open, so it is never compared with the number of rows |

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
| `bucket` | String(8) | Optional. A published age band: `0-30`, `31-60`, `61-90` or `91+` with today's settings |
| `purchasing_group`, `supplier_code` | String | Optional, exact |
| `date_from`, `date_to` | Date | Optional, order date, both or neither |
| `open_min`, `open_max` | String | Optional exact decimals, chosen basis |
| `search` | String(40) | Optional. Order number or supplier code, "starts with". Letters and digits only |
| `sort` | String | `document_key` (default), `document_date`, `age_days`, `open`, each with `asc` or `desc` |
| `top` | Integer | 25, 50 (default) or 100 |
| `marker` | String | Empty for the first page |

| Output | Content |
|---|---|
| `state` | `READY`, `WAITING` or `NO_ROWS` |
| `version`, `detail_version` | The live Open Commitment and Commitment Ageing versions |
| `published_at` | When the Open Commitment version went live (`jod.mart.Active.changed_at`) |
| `parent_total` | The published group total (`jod.mart.OpenCommitmentGroups.open_commitment`) |
| `population_total`, `population_rows` | All rows of the group before filters |
| `filtered_total`, `filtered_rows` | All rows after filters, not only this page |
| `ties` | True only if `population_total` equals `parent_total` |
| `rows` | One page, see 4.2 |
| `next_marker` | Empty on the last page |

Amounts are exact decimal text. Totals are compared as decimals at six places, the stored scale, never as floating-point numbers. If `ties` is false, the state is `WAITING` and no rows are sent. Nothing is adjusted to make a total agree.

### 4.2 Row

| Field | Source |
|---|---|
| `document_key`, `line_key`, `document_date`, `age_days`, `bucket` | `CommitmentAgeingLines` |
| `row_key` | Not stored. Built from company code, `document_key` and `line_key` |
| `open`, `currency` | Same line, chosen basis |
| `supplier_code`, `purchasing_group` | `raw.EKKO` `LIFNR`, `EKGRP`, same load, source and client |
| `supplier_name` | `raw.LFA1` `NAME1`, same load, source and client. Only for roles in `names_roles` |
| `ordered`, `received`, `invoiced` | The PO ledger code in `srv/po-ledger.ts` (`net_*`, `received_*`, `invoiced_*` of the chosen basis), run for the orders on this page only |
| `delivery_completed`, `final_invoice`, `invoice_expected`, `return_item` | Same ledger result |
| `row_check` | True if the open amount worked out from the ledger line equals the stored one |

- The ledger rules are called, never copied. Making them callable for a list of orders must not change any existing result.
- A ledger line holds no open amount. `row_check` uses the same calculation Commitment Ageing uses (`srv/measures/commitmentAgeing.ts`), including the return sign, made callable without changing it.
- If `row_check` is false, the row shows its open amount, hides the other amounts and says "Details do not agree yet".
- The supplier name follows decision 14 and is never a filter, sort or search field.
- Not returned: creator, purchasing group name, item text, quantities.

### 4.3 `document` and `history`

Both take `companies`, `expected_version`, `document_key` and `line_key`. `history` also takes `type` (optional: `1` receipts, `2` invoices, empty both), `top` and `marker`.

| Action | Returns |
|---|---|
| `document` | The row above on both bases, delivery dates (`raw.EKET` `EINDT`), and one entry per account assignment with cost centre, G/L account and WBS (`raw.EKKN` `KOSTL`, `SAKTO`, `PS_PSP_PNR`) |
| `history` | One row per `raw.EKBE` record of type 1 or 2 (`VGABE`): type, posting date, document number, sign (`SHKZG`), and value and currency on both bases |

- History sorts by `BUDAT`, `VGABE`, `GJAHR`, `BELNR`, `BUZEI`, `ZEKKN`, so that pages neither repeat nor skip a row.
- Order, network, asset, project and profit centre (`AUFNR`, `NPLNR`, `ANLN1` and `ANLN2`, `PROJN`, `PRCTR`): when the stored value is null, the load did not copy the field (loads made before commit `edb17a5`), and the screen says "Not copied in this load". An empty value means SAP holds none.
- History is never added to the order line. One line can have many rows.
- Reversals and returns are shown as signed rows. The pair is not linked, because that link is not proven.
- History covers the load's fiscal year only (2025 in the live load), and the screen says so.
- The Accounting tab says "Link not available from the data we hold" for accounting documents and payments.

## 5. Checks each action must make itself

The shared checks in `srv/scoped-service.ts` run on `READ` only. **An action gets none of them automatically.** Order of work:

| Step | Check | Answer if it fails |
|---|---|---|
| 1 | `chosenCompanies`, on every request | 403 or 400, as other services |
| 2 | Input allow-list, and `expected_version` is present (`checkVersion` accepts a missing one) | 400 |
| 3 | `liveVersion` and `checkVersion`. For `explore`, only the clicked company is passed to `liveVersion` | 424 or 409 |
| 4 | Company of the group or document is among the chosen ones | 404, same text as "not found" |
| 5 | Pairing conditions in section 2, for that company | `WAITING` |
| 6 | Marker matches | 400, or 409 if only the version changed |
| 7 | Names withheld | The name field is left out. No name is accepted as an input (step 2) |
| 8 | Audit row written before the answer | No audit row, no data |

**Marker:** holds the last sort values and row key, plus a fingerprint of version, companies, group, filters, search, sort and page size. Every `explore` sort ends with `document_key, line_key`. The marker grants no access: steps 1 to 5 run first every time.

**Audit row:** action name, companies, version, and the names of the filters used. No document number, supplier, search text, amount or marker, and no hash of them, because a short number can be found again from a hash (AUD-37, pull request 457). Error messages and logs follow the same rule.

## 6. Limits

| Limit | Value |
|---|---|
| Rows in one answer | 100 |
| Database reads | A fixed number per request, never one per row |
| Totals and counts | Added by the database |
| Goal, **PROPOSED**, not measured | First page 2 seconds, next page 1 second, 95th percentile, largest company |

## 7. Screen

| Part | Rule |
|---|---|
| Reuse | `report-rows.jsx`, `report-frame.jsx`, `report-slice.js`, `router.js`, `focus-trap.js`, `preferences.js`. The shell, the 18 routes and the design tokens do not change |
| Address | `#/report/open-commitment/rows?slice=` with `company`, `basis`, `currency` and `ageGroup` only. Never a document number, supplier or search text. `bucket` is not used: it already means Category. `ageGroup` accepts `0-30` today but drops a plus sign, so the page writes `91+` as `91-plus` and shows it as `91+` |
| Table | Order and item stay visible when scrolling sideways. The table scrolls inside its own box |
| Numbers | The shared formatter for every amount. Order, item and supplier codes are never formatted and keep leading zeros |
| 390 px | Stacked rows, full-screen detail |
| Drawer tabs | Items, History, Receipts, Invoices, Accounting |
| Back | Restores filters, search, sort, page, scroll and focus, then asks the server again |
| All companies | Totals for every company as today. Each complete company has "View items". The others say "Transactions not available yet". No mixed list of companies |
| States | Loading, no match, waiting, not published, restricted, session expired, version changed, service failure. Each has its own words |
| Export | Not in the pilot. The page says "Export of these rows is not available yet". It never exports a different set of rows |

## 8. Tests

Synthetic data only. Each regression test must fail on the wrong behaviour.

| Area | Must prove |
|---|---|
| Totals | `population_total` equals `parent_total` for each basis. All pages together equal `filtered_total`, at every page size and sort |
| Rows | Zero on the chosen basis is left out. No row repeats or goes missing when sort values are equal |
| Cases | Return, credit, over-invoiced, final invoice, delivery completed, no invoice expected, split account, foreign currency, zero group with no rows |
| Pairing | Different loads, a line outside the window, truncated lines or a changed total each give `WAITING` for that company only. A company with more than 5,000 lines shows all of them |
| Access, for each action | Company not held, document of another company, access removed between pages |
| Version, for each action | Old version gives 409. Missing version gives 400 |
| Names, for each action | A viewer never receives, sorts, filters or searches a name |
| Audit, for each action | One row before the answer, no values in it. If it cannot be written, no data is sent |
| Marker | Changed company, filter, sort, search or page size gives 400. Changed version gives 409 |
| CSRF | `approuter/xs-app.json` keeps `csrfProtection` on the `/odata` route |
| Browser | Total to history and back to the same row, by mouse and by keyboard, at 390 and 1440 px |

What these tests cannot show, or need first:

- That the approuter refuses a POST without a token can only be checked on DEV. The browser suite uses a stand-in approuter.
- The current build never truncates, so the truncated case is made by changing the stored coverage row in the test database.
- The browser test needs a synthetic Open Commitment and Commitment Ageing pair from one load, with PO rows behind it. The browser test server publishes Invoiced only today.
- The speed goal in section 6 needs DEV volume.

## 9. Who changes what

| Lane | Files | Starts |
|---|---|---|
| Server | New `srv/open-commitment-detail-service.cds` and `.ts`, small changes in `srv/po-ledger.ts` and `srv/measures/commitmentAgeing.ts` | After Codex has reviewed this sheet and its pull request has merged |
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
| Codex's review of the pilot itself | Later, by the owner's decision. Codex reviews this sheet first, before any pilot code |

**Two separate gates.** Rows that agree with the total prove internal agreement only. Agreement with SAP is a separate check, and the page never claims it.
