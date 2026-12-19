# Group EUR rate evidence checklist (step 6.12)

**Status:** prepared checklist for an owner-run, bounded verification on **QAS client 300
only (never PRD)**. No SAP access was performed by the agent that wrote this file; no credentials
were seen, requested or stored. This checklist changes no policy, code, config or existing
evidence row. The owner runs the reads in their own signed-in SAP GUI session and records the
results in `docs/field-evidence.md`.

**Policy source:** old repository ADR-0028
(`docs/adr/0028-reporting-currency-policy.md` at reference commit `0446c82`, "Reporting-currency
policy for the six UI measures") and `docs/build-plan.md` step 6.12. The policy is settled and is
not reopened here. The owner named the reporting currency, rate type, date basis, rounding,
tolerance and fail-closed rule; **evidence only fills in the SAP mapping** (tables, field names,
code values, date-key meaning, quotation direction, factor source/ratio and lookup behaviour).

**Limits for every read (from `docs/sap-access.md` and `AGENTS.md`):**

- Target **QAS client 300 only**; never PRD. Confirm the system ID and client shown in the
  session before the first read and record them on the sign-off line.
- The owner signs in personally. Agents never type, store or request SAP credentials.
- **Display and read only.** No postings, master data, customizing, transports, saves or writes.
- Prefer **WebGUI in the owner's browser**; **GUI Scripting** second. Both follow
  `docs/sap-access.md`. On any change-mode screen, back out without typing; use display-only
  screens.
- **Bound every read:** filter by client (`MANDT = '300'`) and keys/date range first, and set
  the row cap to **200 or fewer** (SE16N *Maximum no. of hits*). The caps below are smaller for
  routine checks. Never pull a full table through a screen; never loop over an unbounded result.
- **Stop on anything unexpected** (popup, warning, authorisation message, change-mode screen)
  and report it instead of clicking through.
- **Repository content is metadata and aggregate counts only.** Do not copy SAP row extracts,
  rates, names, document numbers, business data, screenshots, credentials or logs of values into
  the repository, PR text or this file. Record observations such as field existence, type, key,
  code meaning, sign/direction, factor source, decimal counts and row counts. `docs/field-evidence.md`
  uses one row per field and source with `Proves` = `exists`, `meaning` or `reconciled`.

## 1. Already known vs unverified, and the policy boundary

### Settled policy (does not change)

ADR-0028 (approved by the owner 2026-11-30, re-approved 2026-12-01) and build plan 6.12 fix the
mapping for the six UI measures:

| Measure | Rate type policy | Date basis policy |
|---|---|---|
| Invoiced | `M` monthly average | invoice posting date |
| Paid | `M` monthly average | payment posting date |
| Received | `M` monthly average | receipt posting date |
| Committed (Ordered) | `M` monthly average | PO date |
| Open commitment | `P/EURX` month-end closing | as-of date |
| Ageing | `P/EURX` month-end closing | as-of date |

Also settled: reporting currency EUR; each allocated line converted at working precision, rounded
**half up to 2 EUR decimals**, then summed; reconciliation tolerance at most 0.01 EUR per group;
no cross-currency total; **fail closed** — no fallback rate of 1.0, no identity conversion from EUR
to EUR, no backfill or default for a missing rate/date/evidence field; document/local amounts are
never changed. Decision 10 keeps EUR off until the evidence and a decision lifting decision 10 are
on `main`. The `P/EURX` label is kept in the policy until a verified SAP code mapping exists.

**This checklist does not change any of that.** It only asks what SAP actually stores so the
policy can later be wired to verified fields, codes and formulas.

### Already recorded in the repository or reference docs

- `docs/field-evidence.md` has a `TCURX` row: `TCURX` decimals (62 rows; keys 7–14 outside 0–6),
  `exists`, TST 300 and QAS 300 (old `docs/data-dictionary-tst-first-run.md:49` and
  `docs/data-dictionary-qas-po-pilot.md:36`).
- Reference QAS client 300 GUI verification (2026-10-28, old
  `docs/data-dictionary-qas-po-pilot.md`): `TCURX-CURRKEY` CUKY(5), `TCURX-CURRDEC` INT1; 62
  exception rows; JPY `CURRDEC` = 0; eight `CURRDEC` = 3 entries (DEM, IQD, JOD, KWD, LYD, OMR,
  TND plus one custom key); `BAPI_CURRENCY_GETDECIMALS` verified active and reading `TCURX`,
  defaulting a missing exception to two decimals and erroring on an unknown currency. Recorded
  reference evidence, not a new QAS read.
- Reference TST 300 metadata check (old `docs/data-dictionary-tst-first-run.md:263`):
  `TCURF` key `MANDT+KURST+FCURR+TCURR+GDATU`; `KURST` CHAR, `FCURR` and `TCURR` CUKY, `GDATU`
  CHAR, `FFACT` and `TFACT` DEC. The old note explicitly does not establish what the factors
  mean, and this is TST metadata, not QAS field evidence.
- This repository's QAS counts record (`docs/qas-fy2025-source-counts-2026-12-14.md`): on QAS
  client 300, `TCURX` = 62 rows and `TCURF` = 1,871 rows were loaded as whole small reference
  tables (section 5/6); whole-table `TCURR` = 18,528 rows (section 3, all years/all clients,
  metadata for sizing only). A count is not a field check or measure check.
- `db/raw.cds` declares `TCURX (CURRKEY, CURRDEC)` and `TCURF` with keys `MANDT, KURST,
  FCURR, TCURR, GDATU` and `FFACT`/`TFACT`, using `KURST : String(4)`. That is existing project
  code shape, **not** SAP evidence for `TCURR` or for field meanings; no `TCURR` entity is in
  `db/raw.cds`.
- `docs/field-evidence.md` "Later measures" and section 4.3 record that live exchange-rate
  configuration and measure-specific rate dates are still evidence gaps, and that `TCURR` live
  mapping/rate configuration and required rate-date fields were not verified; local own-rate
  mapping, indirect-rate direction, rounding and reconciliation are measure rules/design, not
  SAP dictionary proof. No QAS field-level evidence for `TCURR` is recorded anywhere yet.
- The old repository's `docs/data-dictionary.md` is generated from synthetic data and is not SAP
  evidence; ADR-0028 says it holds no confirmed `TCURR` or `TCURF` field evidence.

### Unverified — quote from ADR-0028, not upgraded by this checklist

ADR-0028, Context:

> "The rate is read from SAP ⚠ `TCURR` (rate type ⚠ `KURST`, inverted validity key ⚠ `GDATU`,
> rate ⚠ `UKURS`, with factors ⚠ `TCURF` `FFACT`/`TFACT` and currency decimals ⚠ `TCURX`). These
> names, their local meanings and the sign convention of an indirect quotation are **⚠ unverified
> pending a bounded client-300 data-dictionary read**; the owner's P/EURX label is recorded
> exactly as given and is not claimed to be a verified SAP rate type."

ADR-0028, Conversion direction and unverified SAP meanings:

> "Everything below about SAP is **⚠ unverified**: it rests on memory or on code, not on a
> data-dictionary entry that confirms meaning."

That section further records, still marked ⚠ unverified, that: `factor_from`/`factor_to` are not
shown to correspond to `FFACT`/`TFACT` and the PO own-rate path (`backend/po_line_publish.local_value`,
decision A24i 1) computes a direct rate as `amount * rate * TFACT / FFACT`, so storing `FFACT` in
`factor_from` and `TFACT` in `factor_to` would apply the ratio upside down; **from memory**
`FFACT` is the source-currency ratio and `TFACT` the target-currency ratio, and a negative `UKURS`
marks an indirect quotation which divides instead of multiplies; **from memory** factors can come
from `TCURR` itself or from `TCURF` when the rate row carries zero factors; `P/EURX` may be one
code, two codes (`P` and `EURX`) or a description, and **from memory** `KURST` holds at most four
characters (so the six-character `P/EURX` could not be a literal code); that `M` is the monthly
average rate type in this system is not verified.

None of these "from memory" or "hypothesis" statements becomes fact until an owner-run QAS
client 300 observation is recorded in `docs/field-evidence.md`. The items below test each one and
must record a refutation just as plainly as a confirmation.

## 2. Item 1 — Rate type `M`: actual code(s) for monthly average and valid dates

- **Why it matters:** the policy uses monthly average `M` on posting dates (Invoiced, Paid,
  Received) and PO date (Committed). If `M` is not this system's monthly-average code, or has no
  valid dates in FY2025 for an in-scope currency pair, converted totals would be wrong or could
  not fail closed correctly.
- **Bounded read (QAS client 300 only):**
  - First confirm `TCURR-KURST` type/length in `DD03L` (`TABNAME = 'TCURR'`,
    `AS4LOCAL = 'A'`; fields `FIELDNAME, POSITION, KEYFLAG, ROLLNAME, INTTYPE, LENG, DECIMALS,
    DOMNAME`; cap **200**).
  - Owner opens the display-only exchange-rate type list/display screen and records the
    description attached to each candidate code (exact screen/route recorded). Alternatively, if
    the dictionary shows a rate-type text table and the owner approves, one bounded SE16N read
    capped at **50** rows.
  - SE16N `TCURR`: fields `KURST, FCURR, TCURR, GDATU, UKURS`; filter `MANDT = '300'`,
    `KURST = '<candidate>'`, `FCURR = '<one in-scope currency>'`, `TCURR = '<target currency>'`;
    cap **50** rows. If `M` is absent, read distinct-looking candidates only through bounded
    filtered reads (never an unfiltered table); record what exists.
- **What observation proves it:** the SAP description names the monthly-average rate type, the
  exact `KURST` code matches the pattern, `TCURR` rows exist for QAS client 300 on dates falling
  in 2025 for at least one policy currency pair, and those dates mean valid periods under item 3.
  If the monthly-average code is not `M`, record the real code and the mismatch for the owner; do
  not substitute silently.
- **Record in `docs/field-evidence.md`:** a row (or rows) for `TCURR-KURST` on QAS 300 proving
  `exists` (from DD03L) and `meaning` (owner-confirmed code = monthly average, with screen/route
  and date; record the code itself and a date-range observation, not rate values). Note the
  policy mapping "monthly average = `<code>`" and any difference from `M`.
- **Owner sign-off (QAS client 300; system/client shown in session):**
  Owner: ____________________  Date: __________  System/client: __________  Result: pass / fail / stop

## 3. Item 2 — Owner label `P/EURX`: one code, two codes or description

- **Why it matters:** ADR-0028 says the conversion layer matches the owner's text `P/EURX`
  exactly, while `KURST` is recalled as four characters. A loader needs the verified SAP mapping
  for month-end closing (Open commitment and Ageing). Never assume `P/EURX` is a literal code.
- **Bounded read (QAS client 300 only):**
  - Same `DD03L` metadata read as item 1 to prove `TCURR-KURST` length/type (cap **200**).
  - Owner opens the display-only rate-type list screen and records the descriptions for any
    entries matching month-end / closing / `P` / `EURX`; record the exact screen/route.
  - If dictionary exposes a text table and owner approves: one bounded SE16N read of that text
    table, filter language if present and key containing the candidate code, cap **50**.
  - SE16N `TCURR`: separate bounded reads with `MANDT = '300'`, `KURST = 'P'` and (if it
    exists) `KURST = 'EURX'`, each filtered to one in-scope `FCURR`/`TCURR` pair, cap **20**
    each. Do not type a value longer than the verified `KURST` length into the `KURST` field.
- **What observation proves it:** `DD03L` length shows whether the six-character text `P/EURX`
  can fit (metadata proof; if length is 4 the literal is impossible as a single code); the
  display list shows which configured code(s) carry the month-end closing meaning and whether
  `P` and/or `EURX` exist as separate codes; `TCURR` filtered reads show which candidate has
  client-300 rows. Record the mapping explicitly as one of: single code = ..., two codes = ...,
  or description only with the real code(s) named. If neither `P` nor `EURX` matches, record
  what actually exists and leave the mapping unresolved.
- **Record in `docs/field-evidence.md`:** `TCURR-KURST` metadata (`exists`) and one `meaning`
  row/note naming the verified owner-label mapping (`P/EURX` -> verified code(s), or that it is
  a description and the code(s) are ...), with the screen/route and date. State clearly that
  `P/EURX` was not assumed to be a code.
- **Owner sign-off (QAS client 300; system/client shown in session):**
  Owner: ____________________  Date: __________  System/client: __________  Result: pass / fail / stop

## 4. Item 3 — `TCURR` fields, `GDATU` inverted date interpretation and pair direction

- **Why it matters:** ADR-0028 lists `TCURR`, `KURST`, `GDATU` (inverted validity key), `UKURS`
  and `FCURR`/`TCURR` direction as unverified names/meanings. Picking the wrong date key or
  reversing the currency pair selects the wrong rate and breaks every converted figure.
- **Bounded read (QAS client 300 only):**
  - `DD03L` metadata: `TABNAME = 'TCURR'`, `AS4LOCAL = 'A'`, fields `FIELDNAME, POSITION,
    KEYFLAG, ROLLNAME, INTTYPE, LENG, DECIMALS, DOMNAME`; cap **200**. Confirm the complete key
    (including whether `MANDT` is a key field) and the existence/type/length of `KURST`, `GDATU`,
    `UKURS`, `FCURR`, `TCURR`, and check whether `FFACT`/`TFACT` are present on `TCURR` (also
    needed for item 5).
  - SE16N `TCURR`: filter `MANDT = '300'`, `KURST = '<verified code>'`,
    `FCURR = '<source>'`, `TCURR = '<target>'`; fields `FCURR, TCURR, KURST, GDATU, UKURS`; cap
    **20** rows. Repeat the reversed pair (`FCURR`/`TCURR` swapped) with cap **20** to see
    whether both directions exist and how the pair is labelled.
  - Display the same rate(s) on SAP's display-only exchange-rate screen for the verified pair
    and rate type to see the human-readable validity date; no edits, no new rates, no saves.
    Record exact screen/route.
- **What observation proves it:** `DD03L` proves field existence, type, length and key position
  on QAS 300. Comparing the raw `GDATU` value in `TCURR` with the readable validity date shown
  by SAP (or selecting a known readable date to find its `GDATU` key) proves `GDATU`'s exact date
  encoding/inversion rule — record the observed transform with a date example, or record that it
  is plain `YYYYMMDD` if that is what SAP shows. Filtering `FCURR = '<source>', TCURR =
  '<target>'` versus the reversed filter proves which side is the "from" and which the "to"
  currency, and whether rates are stored as source-to-target or target-to-source. Record the
  actual key order/type and any deviation from the recalled `MANDT, KURST, FCURR, TCURR, GDATU`.
- **Record in `docs/field-evidence.md`:** rows for `TCURR-FCURR`, `TCURR-TCURR`, `TCURR-GDATU`,
  `TCURR-UKURS` and `TCURR-KURST` on QAS 300 with `exists` (type/key/length) and `meaning` for
  `GDATU` (observed encoding/validity-date interpretation) and pair direction. Include a short
  worked date-encoding example (format rule/converted date), not rate values.
- **Owner sign-off (QAS client 300; system/client shown in session):**
  Owner: ____________________  Date: __________  System/client: __________  Result: pass / fail / stop

## 5. Item 4 — Quotation direction: direct vs indirect (negative `UKURS` from memory)

- **Why it matters:** multiplication versus division changes every converted total. ADR-0028
  records, still marked unverified/from memory, that a negative `UKURS` marks an indirect
  quotation which divides instead of multiplies, and that the conversion layer currently refuses
  a negative rate and does not implement indirect quotation. The actual direction on the policy
  pairs must be proven, not recalled.
- **Bounded read (QAS client 300 only):**
  - SE16N `TCURR`: filter `MANDT = '300'`, `KURST = '<verified code>'`; pick one in-scope currency
    pair used by the policy, fields `FCURR, TCURR, GDATU, UKURS`; cap **50** rows (e.g. a bounded
    FY2025 range selected after item 3's date decoding). Repeat for the second policy rate type,
    cap **50** each. Do not scan the table beyond these bounded filters.
  - Owner checks the display-only exchange-rate screen (and SAP field help/F1 text for `UKURS`
    if available) for how SAP presents the rate and whether an indirect-quotation indicator or
    sign appears; record screen/route and only the sign/direction observation.
- **What observation proves it:** whether `UKURS < 0` actually occurs on QAS client 300 for the
  policy pairs (record "negative sign observed" or "no negative sign in the bounded sample",
  not the rate values); what SAP's own display/documentation says the sign means; and whether the
  stored number expresses **target-currency units per 1 source-currency unit** (then conversion
  multiplies by the rate) or **source-currency units per 1 target-currency unit** (then
  conversion divides by the rate), with direct versus indirect named accordingly. If a negative
  or indirect rate appears on a needed pair, record it as a blocker for the conversion layer
  (ADR-0028 says it refuses negative rates and lacks indirect quotation); do not change the
  layer in this evidence slice.
- **Record in `docs/field-evidence.md`:** a `meaning` row/note for `TCURR-UKURS` on QAS 300
  stating sign convention, observed presence/absence of negative rates in the bounded read, the
  quotation direction for each policy pair/code, and the resulting multiply-or-divide rule
  (including that indirect/negative rates need separate implementation and tests before use).
  Metadata/observations only, no rate values.
- **Owner sign-off (QAS client 300; system/client shown in session):**
  Owner: ____________________  Date: __________  System/client: __________  Result: pass / fail / stop

## 6. Item 5 — Factors: `TCURF` `FFACT`/`TFACT`, zero factors on `TCURR`, and ratio against the PO path

- **Why it matters:** ADR-0028 warns that the layer's `factor_from`/`factor_to` names are not yet
  shown to match SAP `FFACT`/`TFACT`, and that the existing PO own-rate path
  (`backend/po_line_publish.local_value`, decision A24i 1) computes a direct rate as
  `amount * rate * TFACT / FFACT`. Storing `FFACT` in `factor_from` and `TFACT` in `factor_to`
  would apply the ratio upside down. From memory, factors live on `TCURR` itself or come from
  `TCURF` when the `TCURR` row carries zero factors; which applies here is unverified.
- **Bounded read (QAS client 300 only):**
  - `DD03L` metadata: one read for `TABNAME = 'TCURF'` and use item 3's `TCURR` read for
    `TCURR`; `AS4LOCAL = 'A'`; fields `FIELDNAME, POSITION, KEYFLAG, ROLLNAME, INTTYPE, LENG,
    DECIMALS, DOMNAME`; cap **200** each. Confirm `TCURF` key/fields on QAS 300 (old TST metadata
    recorded `MANDT+KURST+FCURR+TCURR+GDATU`, `FFACT`/`TFACT` DEC) and whether `FFACT`/`TFACT`
    columns exist on `TCURR` at all.
  - SE16N `TCURR`: filter `MANDT = '300'`, `KURST = '<verified code>'`, one in-scope
    `FCURR`/`TCURR` pair; fields `GDATU, FFACT, TFACT` (if present); cap **50** rows. Record
    whether factors are nonzero or zero on these rows.
  - If `TCURR` factors are zero (or fields absent): SE16N `TCURF`: filter `MANDT = '300'`,
    `KURST = '<verified code>'`, `FCURR = '<source>'`, `TCURR = '<target>'`, and the matching
    `GDATU` key decoded per item 3; fields `KURST, FCURR, TCURR, GDATU, FFACT, TFACT`; cap
    **20** rows. Do not unfiltered-read the 1,871-row table; use the key filters and cap.
  - For factor direction, inspect rows for a pair whose currencies have different factor scale
    (or the same pair and its reverse) within the bounded filters above; record only which
    column carries which side and the scale relation, not raw rate values.
- **What observation proves it:** `DD03L` proves QAS field existence/types/keys for `TCURF` and
  whether `TCURR` carries factor columns. The `TCURR` filtered read proves whether factors are
  nonzero or zero on the policy rows. The keyed `TCURF` read (same `KURST`, `FCURR`, `TCURR`,
  `GDATU`) proves whether `TCURF` holds a matching nonzero factor row when `TCURR` factors are
  zero (and whether `TCURR` overrides when nonzero). Comparing the factor columns on a pair and
  its reverse / a non-1 factor currency proves whether `FFACT` belongs to the source ("from")
  currency and `TFACT` to the target ("to") currency or the opposite. Against the recorded PO path
  formula `amount * rate * TFACT / FFACT` for a direct rate, this proves the loader ratio
  direction: record whether `factor_from` must be the `TFACT` side and `factor_to` the `FFACT`
  side to match, or whether the observed factors/PO path show otherwise. Record any contradiction
  plainly; do not edit code or the loader in this slice.
- **Record in `docs/field-evidence.md`:** `exists` rows for `TCURF-KURST, FCURR, TCURR, GDATU,
  FFACT, TFACT` and for any `TCURR-FFACT`/`TCURR-TFACT` columns on QAS 300; `meaning` rows/notes
  for factor source precedence (TCURR nonzero vs TCURF when zero, as observed), `FFACT`/`TFACT`
  side assignment (source vs target), and the explicit ratio-direction conclusion against the PO
  own-rate path `TFACT / FFACT` (i.e. whether `factor_from` = TFACT side and `factor_to` = FFACT
  side matches). No rate values or business rows.
- **Owner sign-off (QAS client 300; system/client shown in session):**
  Owner: ____________________  Date: __________  System/client: __________  Result: pass / fail / stop

## 7. Item 6 — `TCURX` currency decimals and effect on 2-decimal EUR rounding

- **Why it matters:** SAP amounts for currencies with decimals other than 2 are stored shifted;
  ADR-0028 and the pitfall list require `TCURX` to be applied once. A wrong decimal count scales
  an amount by 10, 100 or more before conversion; the policy then rounds each allocated line half
  up to 2 EUR decimals, so source-currency decimals affect when a line lands either side of a
  0.005 EUR rounding boundary. EUR's own decimal count must agree with the policy precision.
- **Bounded read (QAS client 300 only):**
  - SE16N `TCURX`: fields `CURRKEY, CURRDEC`; `TCURX` has no client key (confirm from `DD03L`,
    `TABNAME = 'TCURX'`, if desired cap **50**); the whole table is 62 rows on QAS (recorded
    count), which is under the **200** cap, or filter `CURRKEY` in the currencies from
    `T001-WAERS` (25 company codes, already recorded) for a smaller read. Cap **200**.
  - Specifically confirm the `CURRKEY = 'EUR'` row (or its absence, since missing exception =
    two decimals per the recorded `BAPI_CURRENCY_GETDECIMALS` evidence) and the decimals for
    each currency appearing in the 25 company codes' `T001-WAERS`. Do not copy amounts.
- **What observation proves it:** the decimals value for each in-scope currency (0, 2, 3, ...),
  the absence row-count for currencies using the default two decimals, and whether EUR is two
  decimals (if EUR's `TCURX` value differs from 2, stop and report a conflict with the policy
  precision). This establishes the exact power-of-ten unshift to apply to internal source
  amounts before conversion. Record that `TCURX` governs the **source/foreign amount**, while the
  final conversion rounding is the fixed policy rule: exact conversion of each allocated line at
  working precision, then round half-up once to 2 EUR decimals, then sum; never round the source
  or intermediates early and never round the summed total instead of lines. Note any in-scope
  currency with decimals outside 0–6 (old TST record had keys 7–14 outside 0–6) as a blocker
  per the reference rule.
- **Record in `docs/field-evidence.md`:** update/confirm the `TCURX` `exists` row with the read
  date/route (already `exists` on TST and QAS) and add a `meaning` note: observed `CURRDEC` for
  each in-scope currency / aggregate decimal counts (configuration metadata only, e.g. JPY 0,
  EUR 2), the missing-row default of 2 decimals with its reference (`BAPI_CURRENCY_GETDECIMALS`
  verified in the old QAS record) or owner confirmation, and that the shift is applied once
  before per-line conversion and 2-EUR-decimal half-up rounding.
- **Owner sign-off (QAS client 300; system/client shown in session):**
  Owner: ____________________  Date: __________  System/client: __________  Result: pass / fail / stop

## 8. Item 7 — Validity date selection for posting dates (`M`) and month-end as-of dates (`P/EURX`), including missing dates

- **Why it matters:** the policy binds `M` to the posting date (Invoiced, Paid, Received) or PO
  date (Committed), and `P/EURX` month-end closing to the as-of date (Open commitment, Ageing).
  The loader must pick the exact SAP row for those dates and fail closed when a row is absent.
  ADR-0028 notes the old conversion layer only received a supplied rate and did not check that
  the rate date matched the measure's date basis, so whatever later selects rates must prove the
  date rule. A wrong direction of the inverted `GDATU` key or an assumed carry-forward would
  silently misdate a rate.
- **Bounded read (QAS client 300 only):**
  - After item 3 establishes the `GDATU` encoding, SE16N `TCURR`: filter `MANDT = '300'`,
    `KURST = '<verified M code>'`, one in-scope `FCURR`/`TCURR` pair, and the decoded `GDATU`
    range covering one month boundary in 2025; fields `GDATU, UKURS`; cap **50** rows. Observe
    whether rows are keyed to each calendar day, only month starts/first business day, or another
    pattern; check a mid-month posting date and a non-working date.
  - Repeat with `KURST = '<verified P/EURX code(s)>'`, same pair, `GDATU` range covering one
    month-end boundary (e.g. last days of a 2025 month through the first days of the next);
    cap **50** rows. Observe which date carries the month-end closing rate and whether it is the
    last calendar day, last business day, or another effective-from date.
  - Use the display-only exchange-rate screen to see SAP's readable validity-from/valid-to
    display for those rows and, if available, how SAP treats a requested date with no exact row
    (display only; no saves, no imputation of rates). For a missing-date case, use a bounded
    date range before the earliest row or in a gap and record only whether SAP shows a rate or
    no rate/error; cap **20** rows.
- **What observation proves it:** the row-date pattern proves whether a posting date resolves to
  an exact-date row or to the latest row whose validity date is on/before that date; the
  month-end pattern proves the stored `P/EURX` date convention and which row an as-of date must
  select (including whether an as-of date inside a month maps to that month's month-end row per
  SAP's display); the gap/before-first-row read proves the missing-date behaviour (no rate /
  error / carry-forward as actually shown). Record the exact lookup rule and missing-date
  outcome as observed. Under the settled policy, a missing rate for the required policy date
  never falls back to 1.0, zero, backfill or a default: the lookup must refuse (fail closed).
  Record any case where SAP's lookup would carry forward a prior rate and leave the policy
  decision on that case untouched.
- **Record in `docs/field-evidence.md`:** `meaning` rows/notes for `TCURR-GDATU` effective-date
  selection: worked date-to-row examples (for `M` posting/PO dates and `P/EURX` month-end/as-of
  dates), whether lookup uses exact date vs latest valid row on/before date, the observed
  missing-date behaviour, and the fail-closed requirement (no default 1.0/backfill; the loader
  must enforce and test the measure's date basis). Dates/rules only, no rates or business rows.
- **Owner sign-off (QAS client 300; system/client shown in session):**
  Owner: ____________________  Date: __________  System/client: __________  Result: pass / fail / stop

## 9. Item 8 — EUR identity: prove no 1.0 rate is used when evidence is missing, even EUR-to-EUR

- **Why it matters:** ADR-0028 decision 4 requires fail closed: "no fallback rate of 1.0, no
  identity conversion from EUR to EUR, no backfill of a missing rate or date, no default when a
  policy entry is absent". A silent EUR-to-EUR 1.0 shortcut would hide a missing rate/evidence
  path and could mask missing source metadata; README rule 6 also says unknown is never shown as
  zero. The SAP side must show whether an explicit EUR/EUR 1.0 row exists to copy, and the
  application must prove refusal by test, not by identity arithmetic.
- **Bounded read (QAS client 300 only):**
  - SE16N `TCURR`: filter `MANDT = '300'`, `FCURR = 'EUR'`, `TCURR = 'EUR'`; fields `KURST,
    FCURR, TCURR, GDATU, UKURS`; cap **50** rows (all rate types visible under the filter, or
    one bounded read per verified code, cap **20** each). Also SE16N `TCURF` with `MANDT =
    '300'`, `FCURR = 'EUR'`, `TCURR = 'EUR'`, cap **50** rows.
  - Confirm the `TCURX` EUR row/absence from item 6.
- **What observation proves it:** the `TCURR` read shows whether any EUR-to-EUR row exists in
  QAS client 300 (record the count, and if any exist, their `KURST` values — do not copy rates);
  a zero count proves SAP does not carry a EUR/EUR 1.0 identity row to imitate. The `TCURF` read
  shows no EUR/EUR identity factor row (count only). In the application evidence, record the
  required automated test: a missing rate (including when both document and reporting currency
  are EUR, and any missing policy/evidence field) must be refused as a missing rate — no
  implicit 1.0, no identity conversion — and that test must fail on the old fallback behaviour.
  This SAP read cannot itself prove application code behaviour; record that boundary honestly.
- **Record in `docs/field-evidence.md`:** a `meaning`/count note for `TCURR` and `TCURF` QAS
  client 300: EUR→EUR row count (expected observation: `TCURR` 0 rows and `TCURF` 0 rows unless
  found otherwise), no SAP 1.0 identity rate; and a note that fail-closed refusal of missing
  rates including EUR-to-EUR is a policy rule (ADR-0028 decision 4) that must be enforced and
  tested in the rate loader/conversion layer, never by an identity default.
- **Owner sign-off (QAS client 300; system/client shown in session):**
  Owner: ____________________  Date: __________  System/client: __________  Result: pass / fail / stop

## 10. Sign-off summary

Each item above has its own sign-off line; evidence is recorded in `docs/field-evidence.md` as
metadata, field meanings and aggregate counts only. Failure or unexpected messages are reported,
not worked around.

**Session attestation:** I ran these checks in my own signed-in SAP session on QAS client 300
(system ID and client seen in session: ____________________), display and read only, with every
read filtered and capped at 200 rows or fewer, no writes, no PRD access, no credentials recorded,
and no business data copied into the repository. I confirm the policy in ADR-0028 and build plan
6.12 is unchanged; these reads only fill in the SAP mapping.

Owner: ____________________  Date: __________
