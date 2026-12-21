# DPC FI reconciliation: why the DEV FY2025 totals differ and the corrected control contract

Analysis only; no SAP access was made for this note and no business amounts, vendors or documents are
recorded. The view text in the appendix is the definition the owner read from HANA (`JOD_TESTREF.CTL_DPC_FI`,
reading `JOD_PILOT` for client 300, FY2025); the ledger is the rule sheet `docs/measures/down-payment-chains.md`.
The corrected contract SQL is `docs/test-evidence/sql/dpc-control-views.sql`; it is contract text and was **not**
applied to HANA here.

## 1. What failed

The first complete DEV FY2025 load loaded EBAN and T024 and every table checked. The `down-payment-chains` build
then failed at `load/run-now.ts:229-241` with both refusal families at once:

- **11 groups** `DPC FI totals differ for:` (both K and J control rows exist, but at least one account's amount
  differs from the ledger);
- **7 groups** `No FI control for down-payment chains:` and every one is `.../retention_held` (the FI view has
  a K grain for the company/currency but no J grain at all; absent is refused, never read as zero).

The mismatch and missing lists are disjoint in kind: `DPC FI totals differ` comes from
`g.reconciliation.verdict === 'mismatch'` (`srv/measures/downPaymentChains.ts:314-329`,
`load/run-now.ts:233`), while the missing list comes from `fiControlGaps().missing`
(`srv/measures/downPaymentChains.ts:340-348`, `load/run-now.ts:234`), which reports a `null` control
for either account of any selected ledger group.

## 2. Ledger population the measure builds

`awaiting_release` and `retention_held` are the accounts reconciled (the other five measures are not in the FI
comparison). Their ledger is built in `srv/measures/downPaymentChains.ts:160-205` (period) and compared at
`:314-329`; `srv/core-dpc.ts:103-151` runs the same eligibility preflight before it.

| Dimension | What the ledger counts | Reference |
|---|---|---|
| Chain scope | Loaded `TDPC01` row with `KOART = 'K'`, `DPCTP = 'SUBC'`, `EBELN` trimmed: no PO when nothing remains after removing `0` and spaces, otherwise `EBELN` starts with `8` | `srv/measures/downPaymentChains.ts:32-36`, `srv/core-dpc.ts:83-88` |
| Document status | Only `DOC_STAT` `1`, `3` and `4`; `2` is parked and skipped before any date/amount parse; any other value is `no_rule` and skipped | `downPaymentChains.ts:39-43`, `core-dpc.ts:108-111` |
| Document date | `TDPC20.PSTNG_DATE` valid DATS; must fall in the selected period/running-total window (FY2025 here: `2025-01-01`..`2025-12-31`, set at `load/run-now.ts:219`) | `downPaymentChains.ts:58-62,138-142,177-179` |
| Segments | `DPCPT = 'G'` with `SP_GL_IND = 'K'` -> `awaiting_release`; `DPCPT = 'F'` with `SP_GL_IND = 'J'` -> `retention_held`; no `DPCDT`/`PA` condition on G/F. Other DPCPT/indicator rows carry no measure and are skipped | `downPaymentChains.ts:46-55,180-181` |
| Document match | Segment needs a matching loaded `TDPC20` row keyed `(BUKRS, DPCNR, DCPNR, DPNRB)`; first document row for a duplicate key is kept | `downPaymentChains.ts:145-153,170-176`; `core-dpc.ts:89-90` |
| Currency | Segment `TDPC21.CURRENCY`, trimmed, required nonblank 3 letters; blank is listed and excluded from valuation, malformed stops | `core-dpc.ts:127-136`, `downPaymentChains.ts:183-185` |
| Amount/sign | `AMT_DOCCUR_NET` in document currency, `SHKZG='H'` adds, `S` subtracts, exact decimals with TCURX places | `core-dpc.ts:137-148`, `downPaymentChains.ts:130-137,188-192` |
| Identity break | Per chain/currency bucket, if Certified != Awaiting + Released: chain amounts are zeroed in the ledger, its K/J segments are listed, and the reconciliation subtracts those listed K/J amounts from the raw FI control before the verdict (`adjusted_controls`) | `downPaymentChains.ts:196-205,235-250,297-324` |
| Source rows | Loaded client/year `TDPC20` (`PSTNG_DATE` in year), `TDPC21`/`TDPC01` for those chain keys | `load/plan.ts:190-193` |

`controlTotals` (`downPaymentChains.ts:358-371`) accepts only `POSTING_KEY` `39` or `29` and `SP_GL_IND` `K` or
`J`, signs H positive / S negative, keeps K -> `awaiting_release` and J -> `retention_held` and groups by
company/currency. A missing control is `not_available` (`:373-377`), an explicit zero is a real control.

## 3. Concrete reasons the FI view and the ledger can differ for a company/currency

Each item says which side is wider/narrower; all are visible from comparing the deployed SQL in the appendix
with the ledger rules above. Items 1-8 are structural and are corrected in the contract SQL; 9-10 are mapping
or data risks that remain visible as mismatches (never clamped).

1. **`DOC_STAT` is not filtered in the view.** `DOC` selects every in-scope `TDPC20` row in the year regardless
   of status; the ledger counts only `1`, `3`, `4` and excludes `2`/no-rule (`downPaymentChains.ts:39-43`,
   `core-dpc.ts:108-111`). Any linked FI 39/29 K/J line on a status-2 or other-status document enters the
   control but has no ledger segment (view wider). Corrected: `p.DOC_STAT IN ('1','3','4')`.

2. **Chain scope text differs from `chainInScope`.** The view uses `c.EBELN LIKE '8%' OR TRIM(c.EBELN) = ''`.
   The ledger treats an all-zero/all-space `EBELN` as "no PO" (`!order.replace(/[0 ]/g,'')`,
   `downPaymentChains.ts:35`), and trims the leading spaces before the `8` test. NUMC no-PO values such as
   `'0000000000'` are in scope for the ledger but excluded by the view's `TRIM = ''`; a padded 8-series value is
   trimmed by the ledger but excluded by untrimmed `LIKE '8%'` (view narrower; missing controls or differences).
   The reference SQL already used the zero-trim form (`docs/test-evidence/sql/70-dpc.sql:11`). Corrected:
   `TRIM(c.EBELN) LIKE '8%' OR REPLACE(REPLACE(TRIM(c.EBELN),'0',''),' ','') = ''`.

3. **BKPF join hardcodes `AWTYP='DIDPC'` and `BLART='YA'` instead of the recorded link.** QAS field evidence
   records the DPC document link as `TDPC20.OBJ_KEY = BKPF.AWKEY` with **`BKPF.AWTYP = TDPC20.OBJ_TYPE`**
   (`docs/field-evidence.md:97-105`): all in-scope invoice/release documents were `OBJ_TYPE=DIDPC`, `BLART=YA`,
   while the sample payment rows (`DPCDT=PA`) had `OBJ_TYPE=BKPF` and FI document type `ZP` (separate bounded
   sample, field-evidence `:102-105`). The ledger counts G/K and F/J segments on any counted document regardless
   of `DPCDT` (`downPaymentChains.ts:46-55`; reference rules likewise), so a K/J line posted on a payment or
   other non-DIDPC/non-YA DPC document is counted by the ledger but dropped by the view (view narrower), or a
   linked non-YA document can be matched by neither side consistently. Corrected: join on
   `h.AWTYP = d.OBJ_TYPE` (and no hardcoded `BLART`), carrying `p.OBJ_TYPE` into `DOC`.

4. **Housekeeping `0100` documents are not excluded — UNVERIFIED exclusion.** The old design and reference rule
   record that `K` pairs cleared by documents whose `OBJ_KEY` begins `0100` are housekeeping: never cash, never
   `Paid`, and **must not be netted against Awaiting release** (reference `backend/dpc_rules.py:41-44,506-521`;
   design FI reconciliation section). That `0100` reading is itself called a hypothesis awaiting metadata
   verification in the old reference, and this repo's measure excludes `0100` only for `Paid`
   (`downPaymentChains.ts:53`). The deployed view's `DOC` and `BK` include any `0100...` document that otherwise
   matches, so its 39/29 K/J FI lines would be summed into the control (netting the awaiting/retention control)
   although the ledger's G/K expectation does not include that clearing. Corrected: exclude
   `TRIM(p.OBJ_KEY) NOT LIKE '0100%'` from the FI control population, marked **UNVERIFIED at Q1** in the contract
   SQL. The consequence if Q1 finds `0100` documents carry real counted K/J lines is that the exclusion
   understates the control and could hide a real mismatch; it must then be removed or narrowed before the view is
   trusted. The ledger rule for G/F is unchanged (the design phrase is about not netting housekeeping against
   Awaiting).

5. **The view is document-level, the ledger is segment-level.** `BK` matches a linked `TDPC20` document and the
   view then sums *every* 39/29 K/J line of that BKPF document. A document with no counted G/K or F/J segment
   (for example only a statistical `DPCPT 1`, a segment excluded by `segmentMeasure`, or a segment with blank
   currency that the ledger lists and excludes at `core-dpc.ts:127-132`) still contributes its FI lines to the
   control, while the ledger contributes nothing (view wider). Corrected in part by the status/scope/currency
   filters above; documents whose segments are excluded by segment rule still have no per-segment ledger match,
   so a residual mismatch there is real and must be examined, not clamped.

6. **BSIK + BSAK union has no item-key dedupe, and the two tables were copied at different times.** At one
   coherent snapshot each vendor item is in exactly one of `BSIK` (open) or `BSAK` (cleared), so the union is
   the complete FY2025 vendor-item set. But the pilot/copy loads the two tables separately (`load/plan.ts:184-185`;
   the QAS pilot loaded BSIK at 13:27:40 and BSAK at 13:27:55, `docs/qas-fy2025-source-counts-2026-12-14.md:117,119`).
   An item cleared between the two reads is in **both** copies and `UNION ALL` counts its 39/29 line twice; an
   item created and cleared between the reads can be in neither. Corrected: keep `BSIK` rows and add `BSAK`
   rows only when `NOT EXISTS` the same item key `(MANDT, BUKRS, BELNR, GJAHR, BUZEI)` in `BSIK` (one count).

7. **Items cleared after the snapshot / snapshot skew.** The deployed view reads `JOD_PILOT` (copied earlier),
   while the DEV DPC build reads the newly loaded RAW tables. For an item posted in 2025 and cleared after the
   snapshot, the original 39/29 line remains in `BSIK` in the old copy and moves to `BSAK` in a later copy; the
   union still holds the original amount once when reads are coherent, so clearing alone does not change the
   original line. What does change is everything that moved between the snapshots: a certificate, release,
   reversal or payment DPC document posted in 2025 after the pilot copy exists on one side only; a clearing FI
   line posted after the snapshot on a document linked by `OBJ_KEY` is absent on the old side. The control and
   the ledger must come from the same client/year/copy snapshot; a residual difference from snapshot skew is a
   real mismatch and blocks publication (it is not a zero).

8. **Year bound and calendar vs fiscal-year copy.** The deployed view bounds `DOC` by `TDPC20.PSTNG_DATE` in
   2025 but does **not** bound `BKPF`/`BSIK`/`BSAK` by year (`BK` joins `AWKEY` only; `FI` joins `BK` on
   `GJAHR`). The pilot copy happens to hold FY2025 `BKPF`/`BSIK`/`BSAK` only, but against a full SAP source
   another year could join through an `AWKEY` match; the contract must pin `h.GJAHR = '<YEAR>'` and
   `b.GJAHR = '<YEAR>'` (`load/plan.ts:179,184-185`). Related: the loader/copy selects `BKPF`/`BSIK`/`BSAK`
   by `GJAHR = year` while the ledger selects `TDPC20` by calendar `PSTNG_DATE` in 2025 and its windows are
   calendar dates (`load/run-now.ts:219`); a company with a non-calendar fiscal year can have a 2025-dated DPC
   document whose FI document is in another `GJAHR`, so the loaded FI copy has no lines for it. That is a real
   data reason for a difference until fiscal-year handling is defined (rule sheet open point; register C2).

9. **Currency taken from the FI line vs the segment.** The view outputs `b.WAERS` untrimmed; the ledger groups by
   trimmed `TDPC21.CURRENCY` (`downPaymentChains.ts:183-185`) and `core-dpc.ts:127-136` stops/lists blank or
   malformed currencies. A padded or blank `WAERS`, or an FI posting in a different document currency than the
   segment, puts the FI amount in a different company/currency key: the ledger group has an absent/lower control
   and other FI money sits under another currency (`fiControlGaps().unmatched` if nonzero). Corrected contract:
   `TRIM(b.WAERS)`, blank mapped to `XXX` so blank FI money is visible as unmatched rather than merged or
   dropped. Zero rows must also use document currencies, not only `T001.WAERS` (next section).

10. **Mapping and pairing limits proven only for IE01 (residual risk, no code fix).** QAS aggregate evidence
    covers 39+29 for in-scope vendor chains, IE01 FY2025, 8 of 8 company/currency/K-or-J groups
    (`docs/measures/down-payment-chains.md:40-42`). Per-item mapping and reversal links are unverified (`:60-63`).
    If another company/currency posts the 29 half on a document not linked by `OBJ_KEY`/`OBJ_TYPE`, uses another
    posting key or indicator for the same segment rule, or has an unpaired reversal, the ledger (segment rules)
    and the FI control will differ even with the corrected view. Also, when an identity-broken chain is zeroed,
    the adjusted verdict subtracts listed K/J segment amounts from the raw FI control
    (`downPaymentChains.ts:248-250,301-324`); that adjustment only removes the right amount if the FI 39/29 lines
    matching those listed segments equal the segment amounts. Any of the divergences above distorts both the raw
    and adjusted difference.

**Aligned, not causes:** both sides group by company and currency only; both keep K and J separate; both use
the sign convention H positive / S negative from unsigned amounts with `POSTING_KEY` 39 and 29
(`downPaymentChains.ts:358-371`); `controlTotals` already filters to 39/29 and K/J, so any other FI line does
not leak in (`load/controls.ts:80-102` sums by grain, the build filters); both the ledger window and the view's
`TDPC20` population are calendar FY2025. The 11 mismatch groups therefore need one or more of items 1-10; the
contract removes the structural differences 1-4, 6-9 so the remaining difference is real evidence.

## 4. Why the seven missing controls are all `retention_held`

The deployed `ZERO_ROW` emits a row **only** for a `T001` company with **no `GRP` row at all**
(`NOT EXISTS (SELECT 1 FROM grp g WHERE g.BUKRS = t.BUKRS)`), and that row is hardcoded to
`POSTING_KEY='39'`, `SP_GL_IND='K'`, `SHKZG='H'`, amount 0, with currency
`COALESCE(NULLIF(TRIM(t.WAERS),''),'XXX')` = the company's local `T001.WAERS`.

Three consequences, all structural:

1. **No zero row is ever minted for `J`.** Even an empty company gets only `39/K/H/0`; a company with any
   `GRP` row (almost every active company) gets none. A company/currency with K grains but no J FI grain
   therefore has no `retention_held` control at all.
2. **Existence is tested at company level, not (company, currency, account).** One K grain for any currency
   suppresses every zero row for that company, so a missing J account in EUR or any foreign document currency
   stays missing.
3. **The zero currency is the company currency, not the document currency.** A company whose DPC chain
   segments are in a foreign document currency would not get a zero in that currency even if the fallback ran.

The measure is right to refuse: `fiControlGaps` names any group/account whose control is `null`
(`downPaymentChains.ts:344-348`) and `load/run-now.ts:234-240` refuses on a non-synthetic load; an explicit zero
row is a valid control (`controlTotals` sums it to zero; tests `test/dpc-publication.test.js` explicit-zero
cases). The gap is the view's zero rule, not the measure's expectation. All seven reported missing entries are
`retention_held` for exactly this reason.

## 5. Corrected zero-row logic in the contract

`docs/test-evidence/sql/dpc-control-views.sql` now builds the zero spine from the **counts population** and
mints both accounts:

1. **Population currencies.** `DISTINCT (BUKRS, DPCNR)` from `TDPC20` in client and `<YEAR>` (the same keys as
   `CTL_DPC_COUNTS` and the loader's TDPC21 fetch, `load/plan.ts:190-192`) joined to `TDPC21` on
   `MANDT/BUKRS/DPCNR`, emitting distinct `(BUKRS, TRIM(CURRENCY))` for nonblank currencies. Every ledger group
   currency is necessarily in that population, so every group/account can receive either a real grain or an
   explicit zero.
2. **T001 zero companies.** For a `T001` company with no `GRP` row and no population currency (the zero-counts
   company case in `CTL_DPC_COUNTS`, `load/run-now.ts:224-227`), emit its `T001.WAERS` (fallback `XXX`) so the
   company still has at least one FI row for coverage.
3. **One zero per missing account grain.** Cross the spine with accounts `K` and `J` and emit
   `(BUKRS, CURRENCY, '39', account, 'H', 0)` only when `GRP` has no row for that
   `(BUKRS, CURRENCY, SP_GL_IND)`. This gives a real J and a real K control for each population
   company/currency, never adds a zero next to a real grain, never duplicates a grain, never nets H/S and never
   touches amounts. A group with ledger money and no FI grain now gets control `0` and shows a visible
   mismatch instead of an unavailable/refused missing control; a genuine zero reconciles. No tolerance, no
   clamping, no change to the measure's verdict logic.

The same corrected contract also applies the structural population fixes in section 3 (status 1/3/4, chain
scope aligned to `chainInScope`, `OBJ_TYPE` BKPF link and non-housekeeping `0100`, year bound, `BSIK`/`BSAK`
item-key dedupe, trimmed currency with blank `XXX`) and adds validation query V5 to check both K and J grain
presence per population company/currency (counts only, no amounts).

## 6. What remains to do

- The owner applies the corrected `CTL_DPC_FI` in `JOD_TESTREF` (or the chosen control schema) and re-runs the
  DPC job against the same client/year snapshot. This repository change does not apply it; the SQL is contract
  text.
- Ensure the control view and the DPC load read the same snapshot/year; a stale `JOD_PILOT` copy versus the
  DEV RAW load (section 3 item 7) will still produce legitimate mismatches and block publication.
- Any remaining mismatch after the corrected view is a real finding per group/account (residual items 5, 9, 10,
  fiscal-year mismatch). Do not clamp, add tolerances, or change the ledger to match the control; investigate
  and record aggregate counts only.

## Appendix: the deployed `JOD_TESTREF.CTL_DPC_FI` definition read on 2026-12-21 (not modified by this PR)

```sql
WITH "DOC" AS (
  SELECT DISTINCT p.MANDT, p.BUKRS, p.DPCNR, p.DCPNR, p.DPNRB, p.OBJ_KEY
  FROM JOD_PILOT.TDPC20 p
  JOIN JOD_PILOT.TDPC01 c ON c.MANDT = p.MANDT AND c.BUKRS = p.BUKRS AND c.DPCNR = p.DPCNR
  WHERE p.MANDT = '300' AND p.PSTNG_DATE BETWEEN '20250101' AND '20251231'
    AND c.KOART = 'K' AND c.DPCTP = 'SUBC'
    AND (c.EBELN LIKE '8%' OR TRIM(c.EBELN) = '')
),
"BK" AS (
  SELECT DISTINCT h.MANDT, h.BUKRS, h.BELNR, h.GJAHR
  FROM JOD_PILOT.BKPF h
  JOIN doc d ON d.MANDT = h.MANDT AND d.BUKRS = h.BUKRS AND d.OBJ_KEY = h.AWKEY
  WHERE h.AWTYP = 'DIDPC' AND h.BLART = 'YA'
),
"FI" AS (
  (SELECT b.BUKRS, b.WAERS AS CURRENCY, b.BSCHL AS POSTING_KEY, b.UMSKZ AS SP_GL_IND, b.SHKZG, b.WRBTR AS AMT_DOCCUR_NET
   FROM JOD_PILOT.BSIK b JOIN bk ON b.MANDT = bk.MANDT AND b.BUKRS = bk.BUKRS AND b.BELNR = bk.BELNR AND b.GJAHR = bk.GJAHR
   WHERE b.BSCHL IN ('39','29') AND b.UMSKZ IN ('K','J'))
  UNION ALL
  (SELECT b.BUKRS, b.WAERS, b.BSCHL, b.UMSKZ, b.SHKZG, b.WRBTR
   FROM JOD_PILOT.BSAK b JOIN bk ON b.MANDT = bk.MANDT AND b.BUKRS = bk.BUKRS AND b.BELNR = bk.BELNR AND b.GJAHR = bk.GJAHR
   WHERE b.BSCHL IN ('39','29') AND b.UMSKZ IN ('K','J'))
),
"GRP" AS (
  SELECT BUKRS, CURRENCY, POSTING_KEY, SP_GL_IND, SHKZG, SUM(AMT_DOCCUR_NET) AS AMT_DOCCUR_NET
  FROM fi GROUP BY BUKRS, CURRENCY, POSTING_KEY, SP_GL_IND, SHKZG
),
"ZERO_ROW" AS (
  SELECT t.BUKRS, COALESCE(NULLIF(TRIM(t.WAERS),''),'XXX') AS CURRENCY, '39' AS POSTING_KEY, 'K' AS SP_GL_IND,
         'H' AS SHKZG, 0 AS AMT_DOCCUR_NET
  FROM JOD_PILOT.T001 t
  WHERE t.MANDT = '300' AND NOT EXISTS (SELECT 1 FROM grp g WHERE g.BUKRS = t.BUKRS)
)
(SELECT "GRP"."BUKRS", "GRP"."CURRENCY", "GRP"."POSTING_KEY", "GRP"."SP_GL_IND", "GRP"."SHKZG", "GRP"."AMT_DOCCUR_NET" FROM grp)
UNION ALL
(SELECT "ZERO_ROW"."BUKRS", "ZERO_ROW"."CURRENCY", "ZERO_ROW"."POSTING_KEY", "ZERO_ROW"."SP_GL_IND", "ZERO_ROW"."SHKZG", "ZERO_ROW"."AMT_DOCCUR_NET" FROM zero_row)
```
