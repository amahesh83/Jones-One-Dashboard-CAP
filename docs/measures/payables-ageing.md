# Supplier invoice ageing (Payables)

Status: **real RAW rebuild (BSIK, BSAK, BKPF, T001, TCURX) wired into the run-now job, alongside the unchanged synthetic contract path; posting-age only, labelled "Invoice age" / "Open since posting date", never "overdue". Owner decisions 32 and 33 recorded; Finance's step 0.9 age-basis setting is still required with no default. SAP mapping uncertified; no SAP reconciliation or live publication; read-only Coverage/Groups service, no export.**

## Definition

The pinned reference's ADR-0023 is **proposed, not final** (`docs/adr/0023-report-date-semantics.md:1-3`).
Its AP/AR ageing row describes a position at the as-of date, aged from invoice posting date, net of
cash and credits through that date, in 0–30, 31–60, 61–90 and 91+ day buckets
(`docs/adr/0023-report-date-semantics.md:100`). The same ADR leaves the reconstruction window and
whether AR is in the first finance pack open (`:154-155`).

Owner decision Q5 option A permits invoice posting date only when labelled `Invoice age` or
`Open since posting date`; it forbids presenting that date as due, overdue or a payment deadline
(`docs/decisions/register.md:401-418`). The 4.18 build-plan row also depends on Finance batch 0.9
(`docs/build-plan.md:122,203`); per the Stage 2 task, `age_basis` is a required runtime setting with
no default. The only supported value here is `posting_date`; if Finance chooses another basis, this
code and its tests must change before use. Without the 0.9 setting, the calculation refuses with
an explanation.

Age is whole calendar days from `posting_date` to the supplied as-of date, following ADR-0023.
Cleared items do not contribute. Normal vendor items form the payable (matching FBL1N); standard
SAP special G/L items are shown separately and never counted in the payable total. An absent
ageing group is absent, not zero; explicitly controlled empty company/basis/currency slices remain
coverage only. Publication stores aggregate buckets and count coverage, never invoice-item keys,
vendor numbers or vendor names. Amounts preserve their input sign and exact currency precision;
currencies and amount bases are never combined.

**Posting age is not due date.** Due-date ageing, the word "overdue", and payment-blocked amount
are **not delivered**. SAP payment-terms, baseline-date, net-due-date and payment-block fields
(ZFBDT, ZTERM, T052 and the payment block) are not in the RAW allow-list, so net-due-date ageing
is unavailable until the owner approves a wider source allow-list and Finance confirms the rule.

## Migration items

Old items taken over from the former system are booked as document type `ZZ` (`BKPF-BLART`). Their posting date is
the day of the upload, not an invoice date. They stay in the payable, in a group of their own with the bucket value
`MIGRATED` instead of an age bucket (owner's decision, 24 December 2026). The report total and the source control
count them like any other item.

## Group currency EUR

Server only (decision 37; `docs/measures/group-currency.md`); no screen shows it yet. Built from a load that holds rates.

- Every item the age groups count is converted at the **key date** (`rate at key date`), from the company currency
  amount where the books are in EUR, and the document currency amount otherwise.
- `GroupsEur` holds one row for each company, age group and rate type: the converted amount, the number of items and how
  many have no rate. An item without a rate is missing, never zero.
- `totalsEur` gives one figure for each published company and one over the chosen companies. A published company with
  nothing open is 0.00.
- The items are stored for the checks E1 to E5 as amounts only, with no document, vendor or item number.
- Before publication the items are also compared with the report's own age groups, by number and amount in both currency
  views, so that an item lost on the way to EUR holds EUR back.
- Special G/L items stay outside, as above, and have no EUR figure. There is no export, as for the other currencies.

## What is now implemented from real RAW

`srv/core-payables-ageing.ts` adds `buildPayablesAgeingFromLoad(db, load_id, { settings, as_of,
run_id })`; the existing `buildPayablesAgeing(db, load_id, rows, controls, options)` remains for
the synthetic contract tests. The source build:

- Reads `jod.raw.Loads` for the load's client, then `BSIK`, `BSAK`, `BKPF`, `T001` (filtered by
  `MANDT = load.client`) and `TCURX` (by `load_id`).
- Reconstructs the position **at the key date**, not today's population relabelled:
  - Posting date is `BKPF.BUDAT` of the item's header (`BUKRS/GJAHR/BELNR`). A vendor item with no
    header is a `RunProblem('orphan_item', ...)` and stops the build; nothing is silently dropped.
  - An item with posting date after `as_of` did not exist at the key date: it is left out of the
    aged rows and counted separately in `jod.core.DataNotes` (`reason = posted_after_as_of`,
    `outcome = LIST`).
  - Clearing date is `BSIK/BSAK.AUGDT`. Present and `<= as_of`: the item was cleared by the key
    date and is excluded from the open buckets. Present and `> as_of`, or blank: it was still open
    at the key date and is included.
  - Whether an item is open is decided by its clearing date alone, as the vendor line item report
    (FBL1N) does: SAP clears the items of a reversal itself. **To be confirmed by Finance.** The
    reversal links of `BKPF.STBLG` (matched by company and document number, preferring the same
    `GJAHR`) change no figure. They are read so that nothing about them is silent:
    - Links that contradict each other (chained, a document naming itself, one document named by
      two) stop the build when any document joined to them has a supplier item. Otherwise the
      documents are counted as `reversal_links_conflicting` (LIST).
    - An open item whose link names a document the load does not hold, or not only one, is counted
      in the payable and noted as `reversal_target_missing` (BUCKET).
    - Any other open item with a reversal link is counted and noted as `open_with_reversal_link`
      (BUCKET).
  - Standard SAP special G/L items (`UMSKZ` nonblank) are excluded from the normal payable ageing
    to match FBL1N; their count and signed document-currency amount stay in `jod.core.DataNotes`
    (`measure = payables-ageing`, `reason = special_gl_item`, `outcome = BUCKET`,
    `currency_document` and `amount_document`) and they never enter coverage, buckets or control
    totals. They are standard SAP special G/L, not the Jones down-payment chains: those are the
    `/SAPPCE` DPC tables and their own measure (`docs/measures/down-payment-chains.md`).
  - Sign: `SHKZG = 'H'` (credit) is a positive outstanding payable; `SHKZG = 'S'` (debit) is
    negative. A debit balance therefore shows as a negative total and stays visible. Any other or
    blank `SHKZG` is a `RunProblem('unknown_code', ...)`.
  - Amounts use the same exact helpers as `srv/core-paid.ts`: `parseRawAmount`,
    `rawCurrencyPlaces`, `shiftDecimal`, `toFixedDecimal`. Basis `DOCUMENT` uses `WRBTR` with the
    item's `WAERS`; basis `LOCAL` uses `DMBTR` with `T001.WAERS`. A blank document currency is a
    `RunProblem('blank_document_currency', ...)`; a blank amount is a
    `RunProblem('blank_amount_text', ...)`; a missing company currency is
    `company_currency_missing`. `Number()` is never used for amounts and a missing currency is
    never defaulted.
- Builds one `PayablesAgeRow` per basis per posted vendor item, with `document_key = GJAHR+BELNR`
  (must fit 20 characters), `line_key = BUZEI`, `item_state = 'OPEN'` for items open at `as_of`
  and `'CLEARED'` otherwise, `dates.posting_date`, and the signed `open_amount`.
- Calls `calculatePayablesAgeing` on the rows posted on or before `as_of`, then writes
  `jod.core.PayablesAgeGroups` and `jod.core.PayablesAgeCoverage` in one transaction (insert with
  `load_id`). A load with an existing coverage row is refused as already built. CORE stores
  aggregates only; FI item keys, vendor numbers and names stay out of CORE.
- Coverage per company/basis/currency is over **normal items only** (`UMSKZ` blank):
  `source_rows` (all normal items posted `<= as_of` with a header), `open_rows`, `cleared_rows`
  (`open_rows + cleared_rows = source_rows`), `eligible_rows` (open rows that produced a group
  line; zero-amount open rows do not) and `zero_open_rows = open_rows - eligible_rows`. Special
  G/L items are excluded from coverage counts.

`srv/payables-ageing-publish.ts` adds `stagePayablesAgeingFromSource(db, load_id, expected)`.
It reads CORE groups and coverage, derives actual controls
`{ company_code, period: 'ALL', basis, currency, lines: open_rows, total }` where `total` is the
exact decimal sum of the group `total_text` rows for that company/basis/currency, and calls
`stageMeasure(db, 'payables-ageing', load_id, expected, async () => actual, { mode: 'all' })`.
Exact decimal addition comes from `srv/measures/decimal.ts`, never `Number()`. It refuses a group
without a matching coverage row, and refuses empty CORE when expected controls are present. A
control mismatch stages the version as `failed`, publishes nothing, and leaves any previously
published version Active.

The run-now job `payables-ageing` is registered in `load/run-now.ts`, with control set
`payables_ageing` in `load/controls.ts` (required columns `company_code`, `basis`, `currency`,
`lines`, `total`). Deployment settings `jod.payables.age_basis` and optional `jod.payables.as_of`
are passed through `RunConfig`; there is no default age basis. The job refuses when `age_basis` is
absent (Finance decision 0.9 message) or when the source controls are empty
(`No Payables Ageing control totals from the source`). `as_of` defaults to `${year}-12-31` of the
load's fiscal year and is always visible in the publication.

## Supported key dates and reconstruction limits

- `as_of` must be a valid `YYYY-MM-DD` **inside the load's fiscal year** (from
  `jod.load.LoadHeader`, or the single `GJAHR` in the loaded rows when no header is present). The
  source holds only documents whose `GJAHR` is the load year, so supported key dates are therefore
  within that year. Any other date is refused with a plain message naming the limit.
- Only items whose accounting document year is the loaded year are present. Under decision 19,
  nothing from later years and no older open items are loaded, so **opening balances from earlier
  years cannot be reconstructed** and a key date outside the loaded year is not supported.
- A reversal's other document may be absent from the load (a different year). Its visible items are
  open or cleared by their own clearing date; open ones are noted as `reversal_target_missing`.
- `BKPF-STJAH` (fiscal year of the reversed document) is not in RAW. A link is resolved by company
  and document number, preferring the same `GJAHR`; it affects the notes only, never a figure.
- Standard SAP special G/L items (`UMSKZ` nonblank) are excluded from the normal payable ageing
  to match FBL1N and are never treated as Jones down-payment chains (`docs/measures/down-payment-chains.md`);
  `DataNotes` exposes their count and signed document-currency amount per company and currency.

## Source-to-field mapping

| Required field | Actual source | Actual field | Transformation | Availability | Issue | Approval needed |
|---|---|---|---|---|---|---|
| Posting date (age basis) | BKPF | `BUDAT` | SAP DATS `YYYYMMDD` → ISO date; item keyed to header `BUKRS/GJAHR/BELNR` | Available (TST/QAS recorded field evidence; `docs/field-evidence.md`) | Only posting age is approved; remains labelled "Invoice age", not a due date | Finance 0.9 basis (`posting_date`) required at runtime, no default |
| Clearing date / clearing document | BSIK, BSAK | `AUGDT`, `AUGBL` | `AUGDT <= as_of` excludes the item; `AUGDT > as_of` or blank keeps it open at the key date | Available (old TST DD03L record; existence only) | Field existence does not certify clearing/payment meaning; no QAS use reconciliation | Confirm clearing-date rule with Finance/SAP evidence |
| Vendor | BSIK, BSAK | `LIFNR` | Used in memory only for identity/processing; **no vendor key or name stored in CORE** | Available | CORE is aggregate only; supplier detail needs a separate approved design | None for aggregate publication; supplier detail design separate |
| Document amount | BSIK, BSAK | `WRBTR` | `parseRawAmount` + `rawCurrencyPlaces` + shift to currency places; sign from `SHKZG` (`H` +, `S` −) | Available | Blank amount stops (`blank_amount_text`); malformed stops | None |
| Local amount | BSIK, BSAK | `DMBTR` | Same exact helpers; currency is company currency (`T001-WAERS`) | Available | Blank amount stops; missing company currency stops | None |
| Document currency | BSIK, BSAK | `WAERS` | Three-letter currency code; blank stops (`blank_document_currency`) | Available | Never defaulted from company currency | None |
| Company/local currency | T001 | `WAERS` | Keyed by company `BUKRS`; missing/blank stops (`company_currency_missing`) | Available (TST 300 exists; QAS 25 company codes) | Present but malformed stops | None |
| Currency decimals | TCURX | `CURRDEC` | `rawCurrencyPlaces`; missing row defaults to 2 only when the load's TCURX extract is complete | Available (TST/QAS recorded; keys 7–14 outside 0–6 ignored) | Incomplete extract stops (`reference_table_incomplete`) | None |
| Special G/L indicator | BSIK, BSAK | `UMSKZ` | Nonblank items are excluded from the normal payable ageing to match FBL1N; count/signed amount recorded as `special_gl_item` BUCKET DataNote; standard SAP special G/L, not Jones down-payment chains | Available (TST `A`, `F` recorded; meaning `A`/`F` known) | Shown separately, not in payable total; `/SAPPCE` DPC tables are a separate measure | None (owner decision 33) |
| Reversal reference | BKPF | `STBLG` | Changes no figure; openness comes from `AUGDT`. Contradicting links with a supplier item stop the build; other findings are DataNotes | Available (TST/QAS `RBKP`/`BKPF` existence; `BKPF-STBLG` recorded) | The other document may be outside the load; `BKPF-STJAH` is not in RAW | Finance to confirm that the clearing date decides |
| Payment terms | — | Not in RAW | — | **Not available (source allow-list gap)** | `ZTERM`/`T052` are not loaded | Owner approval to widen RAW allow-list and SAP evidence |
| Baseline date | — | Not in RAW | — | **Not available (source allow-list gap)** | `ZFBDT` is not loaded | Owner approval to widen RAW allow-list and SAP evidence |
| Net due date | — | Not in RAW | — | **Not available (source allow-list gap)** | Due-date ageing is unavailable; cannot be derived without terms/baseline | Owner approval to widen RAW allow-list, SAP evidence, Finance rule |
| Payment block | — | Not in RAW | — | **Not available (source allow-list gap)** | Payment-blocked amount is not delivered | Owner approval to widen RAW allow-list; Finance rule |

## What is not delivered

- **Due-date ageing** is not delivered: `ZFBDT`, `ZTERM` and `T052` are not in RAW.
- **"Overdue"** is not delivered and the word is not used: only posting age ("Invoice age") is
  approved; presenting posting age as overdue or a payment deadline is forbidden.
- **Payment-blocked amount** is not delivered: the payment-block field is not in RAW.
- **Older-year opening balances** cannot be reconstructed: the source holds only `GJAHR = load
  year` rows (decision 19).
- **Supplier-level detail and names** are not stored in CORE: aggregate-only publication.

## Reconciliation worksheet against FBL1N (prepared, not run)

This is a worksheet for the owner/Finance to run; **no SAP reconciliation has been performed or
claimed**. Use the SAP access playbook (`docs/sap-access-playbook.md`): TST/QAS/DEV client 300
only, display/read only, never PRD, bounded selections.

**Selections in FBL1N (Vendor Line Items), run once per company and key date:**

1. Company code = the company being compared.
2. Vendor = all vendor accounts for the company total (or one vendor for a drill-down check; CORE
   is not vendor-level).
3. Key date = the same `as_of` date as the publication (inside the loaded fiscal year).
4. Currency basis = run/read both **document currency** (compare to `DOCUMENT` groups) and
   **local/company currency** (compare to `LOCAL` groups).
5. Special G/L = excluded from the normal payable balance; read special G/L items separately and
   compare their count and signed amount with the `special_gl_item` DataNote.
6. Open items at the key date = items posted on or before the key date that were still open at
   the key date (cleared before or on the key date are excluded; cleared after the key date are
   open at the key date).

**What to compare, per company, basis and currency:**

- **Open item count** = sum of `lines` in the measure's ControlTotals for that company/basis/
  currency, which equals CORE `PayablesAgeCoverage.open_rows`. Zero-amount open items count in
  `open_rows` but produce no bucket line; `eligible_rows` and `zero_open_rows` explain the
  difference from bucket line counts.
- **Signed open balance** = `total` in ControlTotals, equal to the exact sum of the bucket
  `total_text` rows for that company/basis/currency. Credits (`H`) are positive and debits (`S`)
  are negative, so a debit balance is a negative total.
- Differences must be investigated against the exclusions above (posting after key date, cleared
  by key date, special G/L); do not adjust the app to force a match.

**Configure the control relation** under deployment setting
`jod.load.controls.payables_ageing` as a `RelationMap`: map the relation (`relation`) and its
columns to the required logical names `company_code`, `basis`, `currency`, `lines`, `total`.
Use the table `CTL_PAYABLES` (`docs/runbooks/oracle-control-views.sql`) for the run control. It is
built straight from the source `BSIK` and `BSAK` of the same copy as the load, for one key date, by
the same rule as the app: normal items (blank special G/L indicator) posted up to the key date and
not cleared by it. Three cautions:

- It is built for one fixed `<AS_OF>`. Rebuild it for exactly the key date the run uses, or the
  comparison silently checks a different date.
- It reads the source copy, not the oracle's ageing table: `EXP_PAYABLES_AGEING` takes open items
  only as they were on the day of the copy, so it can differ for a past key date.
- It applies the currency factor of `TCURX` itself; still check a currency without two decimals
  (for example JPY) on the first run.

Standard SAP special G/L items are compared by hand with the `special_gl_item` DataNote
(`CTL_PAYABLES_SPECIAL`); they are not a run control.

For example:

```json
{
  "jod": {
    "load": {
      "controls": {
        "payables_ageing": {
          "relation": "\"JOD_TESTREF\".\"CTL_PAYABLES\"",
          "columns": {
            "company_code": "BUKRS",
            "basis": "BASIS",
            "currency": "CCY",
            "lines": "ITEMS",
            "total": "AMOUNT"
          }
        }
      }
    },
    "payables": {
      "age_basis": "posting_date",
      "as_of": "2025-12-31"
    }
  }
}
```

The relation must hold one or more rows per company/basis/currency to add (for example per
vendor or per bucket); its mapped `lines` (`ITEMS`) is the source's open item count and its
mapped `total` (`AMOUNT`) is the signed open balance. If the relation carries a period column,
optionally include `period` in `columns`; the existing control filter limits mapped period rows
to the load year by default and does not return `period` for this control set. `lines` and
`total` come from the source relation, never from RAW.

## Reference and evidence

At reference commit `0446c82`, ADR-0023 records proposed AP/AR position semantics, posting-date
ageing and bucket labels, with the reconstruction window and AR scope left open. A search of old
reference docs, calculation modules and tests found no runnable Payables ageing calculation or
golden fixture. The only ageing implementation/tests are for PO commitment (`datastore/ageing.py`,
`tests/test_ageing.py`). The old real-data design says AP due/blocked dates are not extracted and
commitment ageing must not be relabelled (`docs/design/dev-real-data.md:52`). This does not claim
reference numeric parity or full ADR-0023 reconstruction. Field existence evidence used here is
recorded in `docs/field-evidence.md` (BSIK/BSAK keys, `SHKZG`, `UMSKZ`, `WAERS`, `WRBTR`, `DMBTR`;
BKPF key, `BLART`, `BUDAT`, `WAERS`, `STBLG`; `T001-WAERS`; `TCURX` decimals; old TST DD03L record
for `BSIK/BSAK-AUGDT` and `AUGBL`). No `reconciled` row exists for this measure and no live SAP
access was made for this slice.

## Synthetic case and checks

`parity/payables-ageing/input/open-items.csv` and `expected.json` remain unchanged as synthetic
contract cases for open as-of rows, posting-date age, bucket boundaries, currencies, amount bases
and contributing keys. Their expected values were authored for this synthetic input, not taken
from or generated by the reference. The existing synthetic contract path (`buildPayablesAgeing`
and `stagePayablesAgeing`) is kept intact and refuses non-synthetic loads.

`test/payables-ageing-source.test.js` exercises the RAW build and source staging with small
synthetic RAW fixtures in an in-memory database (never live publication): posting before/after
key date, clearing before/on/after key date, reversal links that change no figure (contradicting
links with and without supplier items, and a missing target noted),
credit sign, partial payment residual, special G/L exclusion from groups/coverage and its
DataNote, every bucket boundary, multiple companies/currencies, duplicate item key, orphan item,
missing/unsupported age basis, key date outside the load year, source control mismatch leaving
the previously published version Active, staging refusals, and the run-now job wiring.

## Open

- **Owner / Finance question:** record Finance batch 0.9's invoice-age basis. Owner decision 32
  records posting-date ageing for the first pack but does not replace that sign-off; until then
  `age_basis` stays required with no default and the measure refuses if it is absent. Confirm the
  AP/AR reconstruction window and whether AR is in the first pack (owner decision 33 settles the
  FBL1N special-G/L rule: standard SAP special G/L is shown separately, not in the payable).
- **Source allow-list gap:** payment terms, baseline date, net due date (`ZFBDT`/`ZTERM`/`T052`)
  and payment block are not in RAW; due-date ageing, "overdue" and payment-blocked amount cannot
  be delivered until the owner approves widening the allow-list and evidence/reconciliation.
- Confirm the real source mapping and run the FBL1N reconciliation worksheet after bounded SAP
  evidence is available; no SAP reconciliation is claimed yet.
- Older-year opening balances and out-of-window reversal targets need an approved load window
  (decision 19) before they can be reconstructed.

## Owner deployment and rebuild steps

These are **owner-approved only**; agents do not run them against SAP or change deployment
settings.

1. In the deployment configuration, set `jod.payables.age_basis` to `"posting_date"` (no default;
   the job and build refuse if absent). Optionally set `jod.payables.as_of` to a `YYYY-MM-DD` date
   inside the load's fiscal year; if omitted the job uses the load year's 31 December.
2. Map the FBL1N control relation under `jod.load.controls.payables_ageing` as described in the
   reconciliation worksheet (`company_code`, `basis`, `currency`, `lines`, `total`).
3. If `jod.load.measures` lists enabled measures, include `payables-ageing`. Review the change
   and the synthetic tests first.
4. Trigger an owner-approved run: a **rebuild** on the newest complete load (`rebuild: true`,
   measure `payables-ageing`) or a run-now load for that measure. Rebuild clears only unpublished
   CORE/versions of the measure and never touches a live version; a staged version publishes only
   when its controls are `checked`, and a failed check leaves the previously published version
   Active. Run-now is owner-approved only.
