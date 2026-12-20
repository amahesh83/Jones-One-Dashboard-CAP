# Jones One Dashboard: every measure explained in plain English
**FY2025 QAS pilot | 20 December 2026**
All examples below are made up. No supplier names, document numbers or live money amounts.

## Did the audit cover everything?

**Yes for the inventory: 12 of 12 current Run Now jobs. No for full financial certification.** The [Run Now job list](../load/run-now.ts#L67-L237) is the source of truth for this count. The [QAS evidence register in issue #58](https://github.com/amahesh83/Jones-One-Dashboard-CAP/issues/58#issuecomment-7879409259) contains a row for each one and lists future features separately. The chat highlighted four because they had the most important recent fixes or unresolved problems; it was not a four-measure audit.

| What “covered” means | Result |
|---|---|
| Cross-checked every current job name against the repository | **12 of 12** |
| Matched each job to a read-only FY2025 SAP QAS probe or shared source check | **12 of 12 represented**, with different depths and scopes. Some checks were source flags or counts, not independent monetary reconciliation. |
| Recalculated every CAP total against SAP for every company, period and currency | **Not done.** A source check is not a kept-load comparison or an end-to-end sign-off. |
| Checked which versions are published | **OpenCode reported 10 live and 2 held** in the handover. This guide does not claim a fresh deployed-state check. “Live” means a published version exists, not every selection is populated or certified. |
| Certified all future measures | **No.** Their QAS prerequisites were reviewed; some need data rules, a complete copy, an independent SAP benchmark or app wiring. |

### The simple idea

Imagine SAP is the school's original register. JOD copies the register, calculates a result, then compares it against a separate check before posting it on the noticeboard. Three different things can go wrong:

1. **Copy problem:** the original has a record but our copy is missing it or includes it twice.
2. **Rule or benchmark problem:** we compared different things, such as invoices posted in January versus invoices paid in January.
3. **Real business exception:** a receipt reverses the wrong line or an account assignment is unclear. Show it for investigation; never invent a match.

An exception on the list does not by itself stop publication. An **unexplained difference in counted money** does. If the new version fails its check, JOD keeps the last good version where one exists. **Held does not mean zero.** If a measure has never published, there is no last-good result for it.

## The 12 current measures

| # | Measure: what question does it answer? | Made-up example | What the QAS audit found, and what it did not prove |
|---|---|---|---|
| 1 | **Invoiced** (`invoiced`): What did suppliers charge us? | Supplier invoices €100 and later issues a €20 credit. Think €80 invoiced, not €100 paid. | 53,316 MM invoice headers in an IE01 posting-date sample. That does not cover every FI-only invoice route, reversal or split. **Reported live.** |
| 2 | **Fiscal periods** (`fiscal-periods`): Which accounting period contains those invoices? | The goods arrive in March, but the invoice posts in April. It appears in the April accounting bucket for a calendar-month company. | Five sampled companies use K4. This checks the fiscal calendar setup, not all companies or special periods. The current job verifies calendar-month results against Invoiced and does not silently support other variants. **Reported live.** |
| 3 | **Committed** (`committed`): What value did we order? | You order €1,000. The PO is later deleted after €300 was consumed; deleting it does not erase that €300. Returns also need their sign, not just a positive value. | In the IE01 sample, 4,251 deleted PO lines, 636 with same-year receipt or invoice history, and one return. That proves the edge cases exist, not that each amount reconciles. **Reported live.** |
| 4 | **Received** (`received`): What arrived, valued at PO price? | Receive 10 units at €5, then reverse two: estimated receipt value €40. That is not the same as an FI amount SAP posted. | Five SA01 reversal lines in the source sample had zero SAP-posted document and local amounts. The receipt-history local currency differed from company local currency. Earlier controls removed the same exception twice, then disagreed on its estimated local value. Prior fixes addressed those problems. **Reported live (v5).** |
| 5 | **Open commitment** (`open-commitment`): What PO value remains open under the purchasing rules? | An ordinary €1,000 line with €400 invoiced has €600 remaining; a final-invoiced line is a different case. When delivery is complete, the rule uses received value minus invoiced rather than the original order value. | Delivery-complete, final-invoice and no-invoice-expected flags all occur in QAS; they are separate cases. Proving their presence does not validate the net/progress/open money totals. **Reported live.** |
| 6 | **Commitment Ageing** (`commitment-ageing`): How old are orders with remaining commitment? | €600 is still open on an order raised 100 days ago. It goes into the 91+ days bucket; that does not mean delivery or payment is overdue. | The shared IE01 PO-history probe found 44,008 FY2025 history rows attached to POs dated before 2025. This proves older parents matter, not the amount or bucket of each open order. **Reported live.** |
| 7 | **PO counts** (`po-counts`): How many orders and how many order lines? | An order for gloves and boots is **one PO and two lines**. Three receipts against the boots do not turn it into three POs. | IE01 had 35,707 distinct PO headers and 154,888 lines before CAP-specific filters. Reconciliation needs the same population and key on both sides. **Reported live.** |
| 8 | **Allocation** (`allocation`): Which projects or cost centres get each share of an order? | A €100 line is assigned €60 to Site A and €40 to Site B. If the order is later deleted after partial consumption, we still need evidence for how the consumed amount was split. | One BE01 deleted-item candidate still has a zero-quantity/zero-value account row and GR/invoice history. The positive rows cover the ordered net but that doesn't prove the consumed split. **Held under strict Option A:** don't remove the row, make up a split or rebuild unchanged. A narrow zero-value exception was merged in PR #345 on 20 December; that merge is not proof of deployment, reconciliation or publication, and this BE01 observation does not establish that a separate IE01 line qualifies. |
| 9 | **Lifecycle** (`lifecycle`): How far has this PO line progressed? | A line can be received but not invoiced, or invoiced with no receipt visible in that period. “No receipt in this window” is not “no receipt ever”. | IE01 had 14,703 PO items with invoice history but no same-year GR history. The live job is the PO-line delivery/invoice half. It does not prove or guess payment status. **Reported live (PO-line half).** |
| 10 | **Invoice Timing** (`invoice-timing`): How long between a receipt and its invoice? | One receipt on day 5 and its invoice on day 15 gives 10 days. If there are two candidate receipts and neither can be matched, mark it unscored rather than picking one. | 3,440 IE01 PO items had multiple 101 receipts and at least one invoice-history row in the tested year. These are candidates, not the measure's exact unscored invoice count. **Reported live.** |
| 11 | **Down-payment chains** (`down-payment-chains`): What is the position on a subcontract, including what is awaiting release and what is held as retention? | A certified amount may contain €10 retained until sign-off. A technical clearing can close an accounting line, but it does not mean the bank paid €10. A January clearing can also leave an item open at the December close. | The FI link and K/J meanings matched for one selected chain. A housekeeping comparison explained all 13 IE01 gaps, but the wider QAS check still had **128 differences** across 5,349 groups. Zero chain balances without FI evidence aren't certified matches. **Held:** keep the real FI-open balance separate from the chain-status explanation and resolve the wider gaps. |
| 12 | **Paid** (`paid`): Which eligible payment or clearing events happened in the period? | An invoice raised in December 2024 can be paid in January 2025. Paying a 2025 invoice in 2026 does not move that payment into 2025. An accounting clearing is not always cash. | IE01 had 20,664 raw prior-year vendor items clearing in 2025 and 13,666 FY2025-document-year items clearing later. These are not all Paid transactions. Prior app/reference classification parity was reported separately. **Reported live (v1).** |

### What happened in the rebuilds?

The first FY2025 run crashed; there was no retained crash detail to establish that cause. Some later rebuilds ran successfully as a process but **held individual measures for failed controls**. Several PO measures shared PO-line controls, so one mismatch could block several at once. Matching row counts were never enough to prove that the same rows or the same money were counted. The [technical record](https://github.com/amahesh83/Jones-One-Dashboard-CAP/issues/58#issuecomment-7879409259) separates what was checked in this audit from prior fixes reported by OpenCode.

**At this 20 December 2026 audit snapshot, the next priority was:** investigate the 128 remaining DPC differences and prove BE01’s consumed-value allocation. A later narrow Allocation exception merge (#345) is not a deployment, reconciliation or publication. There is no reason to run all 12 jobs again simply because two are held.

## Upcoming questions: not extra Run Now jobs

| Planned area | Example that explains why it exists | Evidence or blocker |
|---|---|---|
| **Payables Ageing / FBL1N-style supplier account / AP worklist** | On 31 Dec an invoice was unpaid. It cleared on 5 Jan. A report for 31 Dec must still show it, even though today's open-items list does not. Invoice age is also not the same as “days overdue”. | SAP QAS confirms substantial later-clearing and prior-year populations. Reconcile ordinary invoices, opening unpaid items, credits, special G/L and due-date rules against FBL1N. A screen can be wired without the historical position being certified. |
| **Requisitions / POs without a PR** | A site requests boots; purchasing raises a PO. Show requests still waiting, and POs with no request, without assuming every no-PR case is wrong. | Source links and a populated-but-unmatched link were observed in IE01. Benchmark the backlog and release rules in ME5A. |
| **Overdue deliveries / supplier delivery performance** | An order is due on Friday. Half comes early and half late. Which half counts as late? | Schedules exist, but the IE01 cohort did not give a multi-schedule PO example. Prove schedule-to-receipt matching, partials, cancellations and the comparison date with an independent example. |
| **Contracts and renewals** | A €100,000 contract is used by release orders. “Used” should follow those releases, not count every purchase from that supplier. | SAP contract-release table exists; this PO sample had no usable contract link under the tested convention. Prove real linked examples, denominator and period. |
| **Vendor 360 / supplier classes / Spend analysis** | One supplier has 30 orders, €20,000 invoiced and €3,000 open. Show these as different facts, not one combined amount. | Supplier master links were present in the sample; this doesn't prove all activity facts, company permission or named supplier coverage. Default spend follows the Invoiced definition; class totals must add back to it. |
| **WBS / G/L / accruals / accounting reports** | A project planned €1,000 of materials, but only €700 has been posted. The plan and posted cost should not be added together. | WBS references resolve in the checked scope; actuals and commitments still need independent ledger and split reconciliation. |
| **Incomplete Origin / Needs You / exception reports** | An invoice has no PO link. It may be a legitimate non-PO invoice, a missing reference, or a process error. Show the reason when proven and “unknown” otherwise. | Missing links in the sampled MM path were not observed. That does not cover FI-only invoices, the full non-PO route, or unlinked receipts. Show exceptions without inventing a mapping. |
| **People / process health / document flow** | Follow a request to an order, receipt, invoice and clearing. If one arrow cannot be verified, leave that arrow unresolved. | SAP sources exist, but stage linkage, historical data, privacy, and user/company access need separate proof. |
| **Group EUR** | Compare €100 and £100 only after applying a verified SAP exchange rate. Do not add the raw numbers or label company currency as EUR. | Rate tables exist; the checked GBP/EUR sample found P/EURX rates but no M row newly effective in FY2025 in either direction. That is not approval to substitute a rate or use a stale direct record. Prove one approved conversion against SAP first. |
| **Data Quality / alerts / saved views / technical query / other app-only features** | An alert can say “new receipts need checking”; it cannot manufacture a receipt total. | Verify these in the app for permissions, version and honest status. They are not additional SAP measure jobs. |

## How to finish the full financial audit

Do it in three passes, on one **named** FY2025 snapshot. A check on today's SAP source is useful, but it cannot on its own prove what was in the kept load on a previous day.

1. **Compare the copy to SAP.** For each company, use the same client, source keys, posting or document date, and signs on both sides. Record counts, duplicates and records present on only one side. Verify older-parent and opening-item coverage separately. Equal counts can still hide two swapped records.
2. **Check the winning calculation, not just its input.** Compare the result and the independent benchmark at the same grouping: company, period, currency, amount basis and any class or status that changes the result. Keep missing versus zero distinct. Explain every legitimate exclusion once; keep unexplained money mismatches held. The check names below come from the current Run Now code; they describe what the job requests, not proof that the currently configured benchmark is independent or correct.
3. **Check publication.** Record each measure’s exact run, source load and published version; retain the prior published version on failure. Verify the report reads that version, shows the same scope, and says Held, No data or Upcoming appropriately. No full rebuild is required just to inspect existing versions.

| Job | Control inputs requested by code | What an auditor should check before marking it reconciled |
|---|---|---|
| Invoiced | `invoiced` | Separate FI and MM populations; reconcile signed posting-period totals after exclusions; no repeated postings. |
| Fiscal periods | `invoiced` | Calendars and company-period grouping reconcile to the validated Invoiced baseline; unsupported variants and special periods are explicit. |
| Committed | `committed_build`, `committed` | Compare source line population first, then signed period totals for returns, deleted-but-consumed lines and eligible types. |
| Received | `received` | Pre-exclusion PO-category baseline; exactly one subtraction of the proven excluded contribution for each amount basis. |
| Open commitment | `open_build`, `open_progress`, `open` | Check order net and receipt/invoice progress separately, then final remaining value using final/delivery/invoice flags. |
| Commitment Ageing | `open_build`, `open_progress`, `open` | The buckets add back to that same Open Commitment result at the same as-of date; older rows and line-list cap visibly accounted for. |
| PO counts | `open_build`, `po_counts` | Exact header and item membership; vendor-count parity separately, since the current job lacks an independent vendor count. |
| Allocation | `committed`, `allocation_accounts` | Check counts and source value, then separately prove the split's conservation and BE01 consumed-value assignment. |
| Lifecycle | `open_build`, `open_progress`, `lifecycle_statuses` | Status group counts match, including genuine unknowns; does not certify the separate payment-status surface. |
| Invoice Timing | `timing_invoices` | Check invoice and ambiguous counts; validate a sample of uniquely paired lags independently rather than summing medians. |
| Down-payment chains | `dpc_counts`, `dpc_fi` | Kept-document population, independent K/J FI balances and explicit historical-cutoff bridge; resolve the wider residual, not just IE01. |
| Paid | `paid`, `paid_classes` | Reconcile event month and the full class breakdown on the kept load, with reversal and legitimate non-cash exclusions. |

Once these three passes agree, mark the tested company/period/basis as reconciled, not the entire product or historical archive. For new features, start with one approved SAP example and a repeatable benchmark before expanding. The audit can proceed on unblocked measures while held cases are investigated separately.

Related: [Build plan](build-plan.md) · [Measure rule sheets](measures/) · [SAP field evidence](field-evidence.md) · [Full QAS evidence and OpenCode handoff](https://github.com/amahesh83/Jones-One-Dashboard-CAP/issues/58#issuecomment-7879409259)
