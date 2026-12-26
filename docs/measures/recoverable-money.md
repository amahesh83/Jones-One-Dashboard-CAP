# Recoverable money

Status: **RAW build, run-now job, read-only service and report page; synthetic tests only; field mapping partly evidenced, not reconciled to SAP and no external source control totals yet. Every listed item is possible and Finance must check it.**

## Definition

One page listing possible duplicate supplier invoices and possible unused supplier credits and advances, so the business can see where money might be saved. The list is indicative only: a candidate duplicate is never a confirmed duplicate and an open debit or down-payment item is never a confirmed credit, advance or saving. Finance must check each item in SAP before trusting it or acting on it.

The measure is an as-of snapshot in document currency only. Items and accounting documents posted after the as-of date are excluded. A normal vendor item is open when it is not cleared on or before the as-of date (`AUGDT` blank, `00000000` or after the as-of date). Duplicate candidates are normal vendor invoice documents with the same company, supplier, trimmed upper-case `BKPF-XBLNR` invoice reference, currency and exact signed document total, with posting dates inside an inclusive 90-day window from the first document of the cluster; at least two distinct documents are required.

## Tooltip

"Possible duplicate supplier invoices and unused supplier credits and advances, for Finance to check. Document currency only; indicative, never confirmed duplicates or savings, and not certified to SAP."

## Source fields

Only fields already present in the repository RAW model and load (`db/raw.cds`, `load/plan.ts`) are used. No new SAP table or field is invented.

| Field | Source | Use |
|---|---|---|
| `BUKRS`, `BELNR`, `GJAHR` | `BKPF`, `BSIK`, `BSAK` | Company and accounting document identity; the supplier item joins its header by company, fiscal year and document number |
| `BUDAT` | `BKPF` | Posting date: as-of cutoff, duplicate window and published dates |
| `XBLNR` | `BKPF` | Supplier invoice reference for duplicate matching, trimmed and upper-cased; blank is excluded and counted |
| `STBLG` | `BKPF` | Reversal link; any document naming or named by another document's reversal link is excluded from duplicate matching and counted |
| `LIFNR` | `BSIK`, `BSAK` | Supplier id used for matching and shown; no supplier name is stored or shown |
| `BUZEI` | `BSIK`, `BSAK` | Item line key shown for credits and advances |
| `UMSKZ` | `BSIK`, `BSAK` | Special G/L indicator: blank is a normal item; `A` (down payment) is a possible advance; `F` (down-payment request) and every other code are excluded |
| `SHKZG` | `BSIK`, `BSAK` | Debit/credit indicator; `H` positive and `S` negative for document totals; `S` marks a possible credit or advance |
| `WAERS` | `BSIK`, `BSAK` | Document currency; blank or malformed stops the build, never defaulted |
| `WRBTR` | `BSIK`, `BSAK` | Exact document-currency amount via the shared decimal helpers |
| `AUGDT` | `BSIK`, `BSAK` | Clearing date: open when blank or after the as-of date |
| `CURRDEC` | `TCURX` | Currency decimal places for exact amounts; a missing row under an incomplete extract stops the build |

Not loaded or not used: payment terms, baseline date, due date and payment block (`ZFBDT`, `ZTERM`, `ZLSPR`, `T052`) are not in RAW; `BKPF-BLART` document-type meanings and `BKPF-BLDAT` (evidence only "Recalled") are not used; no supplier name, invoice line text or clearing link to a specific invoice is used.

## Rules

| # | Rule | Reference file and lines |
|---|---|---|
| 1 | Build from one load's `BSIK`, `BSAK`, `BKPF` and `TCURX`; every vendor item must have a header in the load and a non-blank valid `BUDAT`; items posted after the as-of date are excluded and counted. | `srv/core-recoverable-money.ts:219-349` |
| 2 | Document currency only, exact decimal via shared helpers; `SHKZG` must be `H` or `S`; blank or malformed currency or amount stops the build. | `srv/core-recoverable-money.ts:336-359` |
| 3 | As-of openness: `AUGDT` blank or after the as-of date. Special G/L items are never normal items: only open `UMSKZ=A` with `SHKZG=S` and non-zero amount is a possible advance; `F` and all other codes are excluded. | `srv/core-recoverable-money.ts:361-387` |
| 4 | Possible credit: open normal item (`UMSKZ` blank) with `SHKZG=S` and non-zero amount; amount is its positive debit magnitude. Cleared items, credit-sign items and zero amounts are never listed. | `srv/core-recoverable-money.ts:389-416` |
| 5 | Duplicate candidate documents: normal items summed per accounting document signed (`H` positive, `S` negative); documents with mixed supplier or currency, a reversal link in either direction, non-positive document total, or blank `XBLNR` are excluded and counted. | `srv/core-recoverable-money.ts:418-433` |
| 6 | Group documents by company, supplier, trimmed upper-case invoice reference, currency and exact document amount; sort by posting date and document number; a cluster needs at least two distinct documents and each document within the inclusive window of the cluster's first document. `duplicate_amount` is one document amount per extra document. Truncated document lists stop on a space boundary so no document number is cut in half. | `srv/core-recoverable-money.ts:435-494` |
| 7 | Server totals are exact sums per company, category (`DUPLICATE`, `CREDIT`, `ADVANCE`) and currency; currencies and companies are never added together; an absent total is absent, not zero. `item_count` counts the listed candidate rows behind each total: duplicate candidate groups for `DUPLICATE`, and individual items for `CREDIT` and `ADVANCE`; the report labels the column "Rows counted" with the counted row named per category. | `srv/core-recoverable-money.ts:496-518` |
| 8 | A load can be built once; CORE stores no supplier names. | `srv/core-recoverable-money.ts:525-536` |
| 9 | Staging checks stored CORE rows exactly against the built publication and per-company coverage markers; mismatch refuses staging and leaves the live version unchanged. This is an integrity check, not a reconciliation to SAP. | `srv/recoverable-money-publish.ts:44-93` |
| 10 | Wired into the run-now job list (`load/run-now.ts`), built from the same load at 31 December of the load year with the default inclusive 90-day window, staged by rule 9's integrity check and published through the shared version pointer. Its CORE tables are listed in `load/rebuild.ts` for rebuild clean-up, and its rollback wrapper uses the shared pointer. | `load/run-now.ts` recoverable-money job; `load/rebuild.ts:27` |

## Sign and currency basis

Amounts are exact signed decimal strings in document currency only for invoice documents; possible credit and advance amounts are shown as positive debit magnitudes. `H` is positive and `S` negative for document totals. No company-local currency basis, no Group EUR conversion and no exchange rate are used in this slice; a missing rate cannot occur and nothing is reported as 0 or 1 in place of a rate. Currencies and companies stay separate; the browser never adds, converts or nets amounts.

## Parity cases

This measure has no reference-app parity case or golden fixture. Synthetic tests in `test/recoverable-money.test.js` cover duplicate grouping within and outside the inclusive 90-day window, case/trimmed invoice references, split document lines, same-document equal lines, reversal links, blank references, mixed supplier documents, net-zero documents, open and cleared credits, cleared and future-cleared items, advance `A` versus request `F`, credit-sign special G/L, items after the as-of date, two companies and currencies including zero-decimal JPY, truncated document lists kept on document boundaries, and malformed source rows. `test/recoverable-money-service.test.js` covers company scope, live version pinning, 409/424, audit and read-only metadata; `test/run-now.test.js` covers the run-now job wiring (build, stage, publish, rollback); `test/recoverable-money-page.test.js` covers the presentation helpers and per-category count labels; browser tests are in `e2e/recoverable-money.spec.js`.

## Reconciliation test

There are no external SAP or source control totals for this measure yet. Staging compares every stored CORE row with the publication produced by the build and checks a per-company coverage marker (`source_items`), recording a failed stage problem without publishing when they differ. A failed or refused staging leaves any previously published version Active. No SAP reconciliation is claimed. Tests also assert the coverage identity `source_items = items_after_as_of + normal_items + special_gl_items` and that totals equal the exact sum of the listed rows per company, category and currency.

## Open points

- **Finance rule confirmation:** the 90-day window, the duplicate matching keys and treating open normal debit items as possible credits and open `UMSKZ=A` debit items as possible advances are built rules, not Finance-approved or reconciled definitions. Finance must confirm them and check every listed item.
- **Not delivered:** company-local currency basis, Group EUR conversion, export functions, paging beyond the first 200 rows per list, an external source control-total mapping or SAP reconciliation, configurable key dates in the run-now job (it uses 31 December of the load year), and any credit-memo document-type rule (BLART meanings are not evidenced).
- **Source evidence gaps:** `BKPF-XBLNR` is recorded as present from a metadata catalog check only; `AUGDT` has old DD03L existence evidence only; `XBLNR` uniqueness and `STBLG` reversal semantics need SAP evidence. `BLDAT` is loaded only as "Recalled" and is not used.
- No SAP or load reconciliation has been run; the page is labelled possible and Finance must check.
