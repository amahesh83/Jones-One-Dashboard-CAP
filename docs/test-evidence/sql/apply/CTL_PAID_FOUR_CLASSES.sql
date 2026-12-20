-- CTL_PAID_FOUR_CLASSES.sql: apply-ready Paid control views (four classes + plain Paid), in one file.
-- NOT APPLIED. NOT RUN on HANA: no HANA session was used to write or run this file, and nothing here is
-- deployed facts. Owner-authorized session only: an owner-authorized session may inspect the pilot schema
-- (section A and validation queries are SELECT-only) and, only on the owner's instruction, create these
-- views in the oracle schema. OpenCode must not run this file. Treat every CREATE below as contract text
-- to be checked group by group before the run is pointed at it (same standing as
-- docs/test-evidence/sql/dpc-control-views.sql:1-6 and docs/runbooks/paid-oracle-classes.md:3-5).
--
-- What this is: a single-file, self-contained restatement of the two event populations that
-- docs/test-evidence/sql/65-paid.sql (cash + down-payment events) and
-- docs/test-evidence/sql/66-paid-clearing.sql section B (clearing events) build as intermediate tables,
-- here inlined as CTEs inside view definitions, then aggregated to the two control shapes the run reads.
-- No intermediate Paid table (TR_PAID_EVT / TR_PAID_CLR / TR_PAID_ALL) is created or relied on by these
-- views, so these views do not silently inherit a stale intermediate table. The one prerequisite that
-- remains is <REF>.TR_CURR (currency decimal factors): create it first from
-- docs/test-evidence/sql/00-ref-tables.sql:7-8 (SELECT CURRKEY, CURRDEC, POWER(10, 2 - CURRDEC) AS FACT
-- FROM <SRC>.TCURX). If <REF>.TR_CURR is absent, view creation fails -- stop, do not substitute FACT = 1.
--
-- Placeholders (replaced by hand by the owner before running; no client numbers, hosts or credentials
-- belong in this file): <SRC> source schema (66-paid-clearing.sql:3-4 uses JOD_PILOT), <REF> oracle
-- schema (66-paid-clearing.sql:3-4 uses JOD_TESTREF), <CLIENT> the one client of the load.
-- Run each statement on its own, in file order: section A first (stop if either check is non-zero),
-- then section B, then section C, then the validation queries in section D.
--
-- Logical column names are the contract (load/controls.ts, REQUIRED shapes):
--   paid:         company_code, period, basis, currency, lines, total          (PERIOD_SHAPE, controls.ts:29,34)
--   paid_classes: company_code, period, basis, currency, lines, total, entry_class
--                                                                            (controls.ts:29,35: PERIOD_SHAPE + entry_class)
-- The physical view columns below are COMPANY_CODE, PERIOD, BASIS, CURRENCY, LINES, SIGNED_AMOUNT
-- (plus ENTRY_CLASS on the classes view). SIGNED_AMOUNT is the brief's name for the signed amount; it
-- maps to the logical `total` (see mapping note, section E). `period` is the event month YYYYMM
-- (SUBSTRING(EVT_DATE,1,6)), which load/controls.ts accepts (YYYYMM or YYYY-MM, controls.ts:57,89-91).
-- `lines` is a count of events; `total`/`SIGNED_AMOUNT` is the signed sum of the class (classes view)
-- or of vendor payments only (plain view).
--
-- Owner decision (17 Dec 2026): FY attribution by EVENT date, four classes, and missing coverage must
-- be reported, never zero-filled. This file honours all three:
--   * No GJAHR (source fiscal year) filter appears anywhere below. `period` is derived only from the
--     event date (BUDAT / AUGDT / reversal date per class, table below), so an item posted in one year
--     and cleared in the next lands in its clearing month, and a reversal lands in its reversal month.
--     Do NOT add a GJAHR = <year> filter: that would turn this back into a source-document cohort.
--   * The population is every BSIK/BSAK vendor item of <CLIENT> with no year bound (65-paid.sql:22-24,
--     66-paid-clearing.sql:46-48), admitted per class below.
--   * Coverage: the classes view is a GROUP BY over events. A class with no events in a
--     company/month/basis/currency group emits NO row for that group, and a class the reference cannot
--     compute emits no rows at all. There is deliberately NO cross join to a four-class list and NO
--     invented zero row. The app builds its class map only from class rows it computed
--     (srv/paid-publish.ts:40-47) and compares counts/signed totals exactly (srv/paid-publish.ts:64-68),
--     so a zero-filled class row would be a false "verified zero": it would either fail the exact check
--     as a spurious group or, worse, mask a class the reference never computed. Omit, never zero-fill;
--     section D, query V1 shows which classes the view actually emits.
--
-- ===== Class rules (derived from 65/66 SQL; do not invent) =====
-- Every rule below cites its source line in 65-paid.sql or 66-paid-clearing.sql as read on the base
-- commit. Event date is also the FY-attribution date (owner decision above): the month of the event
-- date is `period`.
--
-- VENDOR_PAYMENT -- the Paid total. Cash line of a ZP/KZ payment document.
--   Admission: vendor item (BSIK/BSAK) of a BKPF header with BLART IN ('ZP','KZ')
--     (65-paid.sql:9), special G/L blank (TRIM(UMSKZ) = '') AND payment posting key
--     (TBSL.XZAHL = 'X', joined on BSCHL) (65-paid.sql:27,31).
--   Event date: explicit invoice reference (REBZG non-blank) -> payment posting date H_DATE (BUDAT);
--     otherwise a valid clearing date AUGDT if present, else H_DATE (65-paid.sql:36-38).
--   Sign: +1 ordinary (65-paid.sql:35); original of a reversed pair +1 on the original date
--     (65-paid.sql:45); reversal -1 on the reversal date R_DATE, falling back to the earliest AUGDT
--     of the payment document (65-paid.sql:49 with fallback CTE at 65-paid.sql:32-33). Amount is
--     SGN * WRBTR / SGN * DMBTR scaled by the currency factor (65-paid.sql:54-55) -- WRBTR/DMBTR as
--     stored, no SHKZG sign applied, exactly as 65 does.
--   Ordinary admission also requires a clearing document (AUGBL) or REBZG, so an open payment on
--     account is excluded (65-paid.sql:43), and a document in a reversal pair is excluded from the
--     ordinary branch (65-paid.sql:42) and emitted only through the pair branches (65-paid.sql:45-52).
--   Rules reference: docs/measures/paid.md P1, P2/P4/P6, P8 (paid.md:27-28,32).
--
-- DOWN_PAYMENT -- special G/L A debit line of a ZP/KZ payment document; never in the Paid total.
--   Admission: UMSKZ = 'A' AND SHKZG = 'S' in a ZP/KZ document (65-paid.sql:28).
--   Event date: always the payment posting date H_DATE (BUDAT) (65-paid.sql:36).
--   Sign: same event machinery as VENDOR_PAYMENT (+1 ordinary / pair original, -1 pair reversal on
--     the reversal date), because the pair branches select every classified line, down payments
--     included (65-paid.sql:47,52; sign at 65-paid.sql:35,45,49). Excluded from the plain Paid amount
--     (section C counts its lines, adds none of its amount).
--   Rules reference: docs/measures/paid.md P7 (paid.md:31).
--
-- NON_CASH_21 -- a posting-key-21 line among the items a (non-ZR) clearing document cleared.
--   Admission: cleared vendor item (AUGBL non-blank, valid AUGDT) with BSCHL = '21'
--     (66-paid-clearing.sql:50-51,62), subject to ALL clearing filters: not a ZR clearing
--     (66-paid-clearing.sql:69); not a clearing that is a reversed payment (66-paid-clearing.sql:70-71);
--     not the clearing document's own line (66-paid-clearing.sql:72); no special G/L line
--     (66-paid-clearing.sql:73); and, when the clearing document is itself a ZP/KZ payment with its
--     own cash line, only key-21 lines in that cash line's currency (66-paid-clearing.sql:74-77).
--   Event date: the clearing date -- MIN(AUGDT) over the clearing group (66-paid-clearing.sql:53,66).
--   Sign: debit plus, credit minus: SHKZG = 'S' -> +1, else -1 (66-paid-clearing.sql:64).
--   Rules reference: docs/measures/paid.md P5 (paid.md:30).
--
-- UNCLASSIFIED -- any other line among the items a (non-ZR) clearing document cleared.
--   Admission: same cleared-item population and same clearing filters as NON_CASH_21, with
--     BSCHL <> '21' (the ELSE branch, 66-paid-clearing.sql:62,69-77).
--   Event date: the clearing date, MIN(AUGDT) per clearing group (66-paid-clearing.sql:53,66).
--   Sign: credit plus, debit minus: SHKZG = 'H' -> +1, else -1 (66-paid-clearing.sql:65) -- the
--     opposite convention to NON_CASH_21, kept exactly as 66 states it.
--   Rules reference: docs/measures/paid.md P5 (paid.md:30).
--
-- Independence, said plainly (66-paid-clearing.sql:6-8): the clearing half of this file is a second
-- statement of the APP's clearing rules in SQL, so a pass proves the app code equals the rules in
-- docs/measures/paid.md (P1, P5, P8). It does not prove the rules are right for SAP: that needs
-- Finance on the two clearing classes (docs/runbooks/paid-oracle-classes.md:46-52). Only the
-- vendor-payment class was ever matched to SAP (66-paid-clearing.sql:6).
--
-- ===== App-side expected shape (what the run compares, srv/paid-publish.ts) =====
-- paid_classes (srv/paid-publish.ts:39-47,64-68): exactly one expected row per
--   (company_code, period = event month, basis DOCUMENT|LOCAL, currency, entry_class) group that has
--   at least one event, with lines = event count of that class and total = signed sum of that class.
--   The check is exact: the number of groups on both sides must match, and every group's lines and
--   signed total must match, or staging throws 'Paid class count or signed amount controls differ'.
--   Basis DOCUMENT uses the document currency/amount (WAERS/WRBTR), basis LOCAL the company local
--   currency/amount (T001.WAERS/DMBTR); currencies are never added together (paid.md:37, P10).
-- paid (srv/paid-publish.ts:28-38): exactly one expected row per (company_code, period, basis,
--   currency) group; lines = EVERY classified event of all four classes (down payments included),
--   total = VENDOR_PAYMENT signed amount only. A group with only down-payment or only clearing-class
--   events therefore legitimately carries total = 0 with lines > 0 (paid.md:7,41) -- that is an
--   observed zero vendor-payment amount for a real group, NOT a zero-filled missing class: the group
--   exists because its other classes have events, and its class rows are emitted by the classes view.
-- Both sets are read for every Paid staging (load/run-now.ts:233), so the plain set IS required;
-- section C derives it from the classes view in section B so the two can never drift apart.

-- ===== A. Pre-checks (SELECT only; run first; each must return 0 or stop) =====
-- Verbatim from 66-paid-clearing.sql section A (66-paid-clearing.sql:12-28). Both are counts only.

-- A1: expect 0. The app gives any posting-key-21 line the class NON_CASH_21 even inside the cash and
-- down-payment paths; 65-paid.sql does not look at the key (other than the TBSL/SHKZG tests at
-- 65-paid.sql:27-28). They agree only if no payment-type line carries key 21. If A1 > 0, stop: the
-- cash/down branches below would disagree with the app until Finance/the owner adjudicates the class.
SELECT COUNT(*) AS A1_KEY21_IN_CASH_PATH
FROM (SELECT MANDT, BUKRS, GJAHR, BELNR, UMSKZ, BSCHL, SHKZG FROM <SRC>.BSIK UNION ALL
      SELECT MANDT, BUKRS, GJAHR, BELNR, UMSKZ, BSCHL, SHKZG FROM <SRC>.BSAK) i
JOIN <SRC>.BKPF h ON h.MANDT = i.MANDT AND h.BUKRS = i.BUKRS AND h.GJAHR = i.GJAHR AND h.BELNR = i.BELNR AND h.BLART IN ('ZP','KZ')
LEFT JOIN <SRC>.TBSL x ON x.MANDT = i.MANDT AND x.BSCHL = i.BSCHL
WHERE i.MANDT = '<CLIENT>' AND i.BSCHL = '21'
  AND ((TRIM(COALESCE(i.UMSKZ,'')) = '' AND x.XZAHL = 'X') OR (i.UMSKZ = 'A' AND i.SHKZG = 'S'));

-- A2: expect 0. The app takes the date of a clearing from the first cleared item it meets; the SQL
-- below takes the earliest (MIN(AUGDT), 66-paid-clearing.sql:53). They agree only if every item of
-- one clearing document carries the same clearing date. If A2 > 0, stop and report the count.
SELECT COUNT(*) AS A2_CLEARINGS_WITH_TWO_DATES
FROM (SELECT BUKRS, SUBSTRING(AUGDT,1,4) AS AY, AUGBL
      FROM (SELECT MANDT, BUKRS, AUGDT, AUGBL FROM <SRC>.BSIK UNION ALL SELECT MANDT, BUKRS, AUGDT, AUGBL FROM <SRC>.BSAK) u
      WHERE MANDT = '<CLIENT>' AND TRIM(COALESCE(AUGBL,'')) <> '' AND LENGTH(TRIM(AUGDT)) = 8 AND AUGDT <> '00000000'
      GROUP BY BUKRS, SUBSTRING(AUGDT,1,4), AUGBL HAVING COUNT(DISTINCT AUGDT) > 1);

-- ===== B. paid_classes: one row per company, event month, basis, currency, class =====
-- All four classes, inlined from 65-paid.sql (cash/down events, CTEs cash_*) and 66-paid-clearing.sql
-- section B (clearing events, CTEs clr_*). No GJAHR filter anywhere: period is the event month only.
-- GROUP BY emits only groups with events -- a class the reference cannot compute is omitted, never
-- zero-filled (see header). LINES = events of the class; SIGNED_AMOUNT = signed sum of the class.
--
-- Reference-population guard (issue #58, comment 7877672947; full-kept-load proof 20 Dec 2026):
-- clr_ev omits an original item ONLY when cash_ev already emits a valid event for the SAME original
-- identity -- BUKRS, GJAHR, BELNR, BUZEI -- with a dated EVT_DATE (8 chars, not '00000000') and a
-- nonblank WAERS, mirroring the file's existing date-validity test and the nonblank-currency test
-- (EXP_RECEIVED_EV_PRE.sql:200). It matches identity only, NEVER the output event month, KIND or
-- class, and emits the line once from cash_ev instead of again from clr_ev (the old behaviour
-- double-counted those original items: 167 count and signed-money mismatches, +780 reference lines).
-- Every clearing predicate, sign, class rule, reversal event, clearing-only item and distinct
-- original key is unchanged. The guard sits before the aggregation, and section C derives CTL_PAID
-- from CTL_PAID_CLASSES, so both views inherit the correction.
CREATE OR REPLACE VIEW <REF>.CTL_PAID_CLASSES AS (
WITH
cash_hp AS (SELECT MANDT, BUKRS, GJAHR, BELNR, BUDAT, STBLG FROM <SRC>.BKPF WHERE MANDT = '<CLIENT>' AND BLART IN ('ZP','KZ')),
cash_rel AS (   -- every payment document that names a reversal partner (65-paid.sql:10-15)
  SELECT h.BUKRS, h.GJAHR, h.BELNR AS H_BELNR, h.BUDAT AS H_DATE, t.BELNR AS T_BELNR, t.BUDAT AS T_DATE,
         CASE WHEN t.BELNR IS NOT NULL AND h.BUDAT <> '00000000' AND t.BUDAT <> '00000000'
                   AND (t.BUDAT < h.BUDAT OR (t.BUDAT = h.BUDAT AND t.BELNR < h.BELNR)) THEN 1 ELSE 0 END AS IS_REV
  FROM cash_hp h LEFT JOIN <SRC>.BKPF t ON t.MANDT = h.MANDT AND t.BUKRS = h.BUKRS AND t.GJAHR = h.GJAHR AND t.BELNR = h.STBLG
  WHERE TRIM(COALESCE(h.STBLG,'')) <> ''),
cash_pairs AS ( -- original document and its reversal document (65-paid.sql:16-20)
  SELECT DISTINCT BUKRS, GJAHR,
         CASE WHEN IS_REV = 1 THEN T_BELNR ELSE H_BELNR END AS O_BELNR, CASE WHEN IS_REV = 1 THEN T_DATE ELSE H_DATE END AS O_DATE,
         CASE WHEN IS_REV = 1 THEN H_BELNR ELSE T_BELNR END AS R_BELNR, CASE WHEN IS_REV = 1 THEN H_DATE ELSE T_DATE END AS R_DATE
  FROM cash_rel),
cash_it AS (
  SELECT MANDT, BUKRS, GJAHR, BELNR, BUZEI, UMSKZ, AUGDT, AUGBL, REBZG, BSCHL, SHKZG, WAERS, WRBTR, DMBTR FROM <SRC>.BSIK WHERE MANDT = '<CLIENT>'
  UNION ALL
  SELECT MANDT, BUKRS, GJAHR, BELNR, BUZEI, UMSKZ, AUGDT, AUGBL, REBZG, BSCHL, SHKZG, WAERS, WRBTR, DMBTR FROM <SRC>.BSAK WHERE MANDT = '<CLIENT>'),
cash_pit AS (   -- vendor items of payment documents, with the class each may carry (65-paid.sql:25-31)
  SELECT i.BUKRS, i.GJAHR, i.BELNR, i.BUZEI, i.UMSKZ, i.AUGDT, i.AUGBL, i.REBZG, i.WAERS, i.WRBTR, i.DMBTR, h.BUDAT AS H_DATE,
         CASE WHEN TRIM(COALESCE(i.UMSKZ,'')) = '' AND x.XZAHL = 'X' THEN 'VENDOR_PAYMENT'
              WHEN i.UMSKZ = 'A' AND i.SHKZG = 'S' THEN 'DOWN_PAYMENT' END AS CLS
  FROM cash_it i
  JOIN cash_hp h ON h.MANDT = i.MANDT AND h.BUKRS = i.BUKRS AND h.GJAHR = i.GJAHR AND h.BELNR = i.BELNR
  LEFT JOIN <SRC>.TBSL x ON x.MANDT = i.MANDT AND x.BSCHL = i.BSCHL),
cash_fb AS (SELECT BUKRS, GJAHR, BELNR, MIN(AUGDT) AS FB_DATE FROM cash_pit
       WHERE CLS IS NOT NULL AND LENGTH(TRIM(AUGDT)) = 8 AND AUGDT <> '00000000' GROUP BY BUKRS, GJAHR, BELNR),
cash_ev AS (    -- 65-paid.sql:34-52: ordinary (+1), pair original (+1), pair reversal (-1)
  SELECT p.BUKRS, p.GJAHR, p.BELNR, p.BUZEI, p.CLS, 'ORDINARY' AS KIND, 1 AS SGN,
         CASE WHEN p.CLS = 'DOWN_PAYMENT' THEN p.H_DATE
              WHEN TRIM(COALESCE(p.REBZG,'')) <> '' THEN p.H_DATE
              WHEN LENGTH(TRIM(COALESCE(p.AUGDT,''))) = 8 AND p.AUGDT <> '00000000' THEN p.AUGDT ELSE p.H_DATE END AS EVT_DATE,
         p.WAERS, p.WRBTR, p.DMBTR
  FROM cash_pit p
  WHERE p.CLS IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM cash_pairs q WHERE q.BUKRS = p.BUKRS AND q.GJAHR = p.GJAHR AND (q.O_BELNR = p.BELNR OR q.R_BELNR = p.BELNR))
    AND (p.CLS = 'DOWN_PAYMENT' OR TRIM(COALESCE(p.AUGBL,'')) <> '' OR TRIM(COALESCE(p.REBZG,'')) <> '')
  UNION ALL
  SELECT p.BUKRS, p.GJAHR, p.BELNR, p.BUZEI, p.CLS, 'PAIR_ORIGINAL', 1, q.O_DATE, p.WAERS, p.WRBTR, p.DMBTR
  FROM cash_pit p JOIN cash_pairs q ON q.BUKRS = p.BUKRS AND q.GJAHR = p.GJAHR AND q.O_BELNR = p.BELNR
  WHERE p.CLS IS NOT NULL
  UNION ALL
  SELECT p.BUKRS, p.GJAHR, p.BELNR, p.BUZEI, p.CLS, 'PAIR_REVERSAL', -1, COALESCE(q.R_DATE, g.FB_DATE), p.WAERS, p.WRBTR, p.DMBTR
  FROM cash_pit p JOIN cash_pairs q ON q.BUKRS = p.BUKRS AND q.GJAHR = p.GJAHR AND q.O_BELNR = p.BELNR
  LEFT JOIN cash_fb g ON g.BUKRS = p.BUKRS AND g.GJAHR = p.GJAHR AND g.BELNR = p.BELNR
  WHERE p.CLS IS NOT NULL),
cash_evt AS (   -- signed document/local amounts with currency factors (65-paid.sql:53-59)
SELECT e.BUKRS, e.GJAHR, e.BELNR, e.BUZEI, e.CLS, e.KIND, e.EVT_DATE,
       e.WAERS AS CUR_DOC, e.SGN * e.WRBTR * COALESCE(f1.FACT, 1) AS AMT_DOC,
       t.WAERS AS CUR_LOC, e.SGN * e.DMBTR * COALESCE(f2.FACT, 1) AS AMT_LOC
FROM cash_ev e
LEFT JOIN <SRC>.T001 t ON t.MANDT = '<CLIENT>' AND t.BUKRS = e.BUKRS
LEFT JOIN <REF>.TR_CURR f1 ON f1.CURRKEY = e.WAERS
LEFT JOIN <REF>.TR_CURR f2 ON f2.CURRKEY = t.WAERS),
clr_hp AS (SELECT MANDT, BUKRS, GJAHR, BELNR, BUDAT, STBLG FROM <SRC>.BKPF WHERE MANDT = '<CLIENT>' AND BLART IN ('ZP','KZ')),
clr_rel AS (
  SELECT h.BUKRS, h.GJAHR, h.BELNR AS H_BELNR, h.BUDAT AS H_DATE, t.BELNR AS T_BELNR, t.BUDAT AS T_DATE,
         CASE WHEN t.BELNR IS NOT NULL AND h.BUDAT <> '00000000' AND t.BUDAT <> '00000000'
                   AND (t.BUDAT < h.BUDAT OR (t.BUDAT = h.BUDAT AND t.BELNR < h.BELNR)) THEN 1 ELSE 0 END AS IS_REV
  FROM clr_hp h LEFT JOIN <SRC>.BKPF t ON t.MANDT = h.MANDT AND t.BUKRS = h.BUKRS AND t.GJAHR = h.GJAHR AND t.BELNR = h.STBLG
  WHERE TRIM(COALESCE(h.STBLG,'')) <> ''),
clr_pairs AS (
  SELECT DISTINCT BUKRS, GJAHR,
         CASE WHEN IS_REV = 1 THEN T_BELNR ELSE H_BELNR END AS O_BELNR, CASE WHEN IS_REV = 1 THEN H_BELNR ELSE T_BELNR END AS R_BELNR
  FROM clr_rel),
clr_it AS (
  SELECT MANDT, BUKRS, GJAHR, BELNR, BUZEI, UMSKZ, AUGDT, AUGBL, BSCHL, SHKZG, WAERS, WRBTR, DMBTR FROM <SRC>.BSIK WHERE MANDT = '<CLIENT>'
  UNION ALL
  SELECT MANDT, BUKRS, GJAHR, BELNR, BUZEI, UMSKZ, AUGDT, AUGBL, BSCHL, SHKZG, WAERS, WRBTR, DMBTR FROM <SRC>.BSAK WHERE MANDT = '<CLIENT>'),
clr_cl AS (   -- items with a clearing document and a real clearing date, and the year of that date (66-paid-clearing.sql:49-51)
  SELECT i.*, SUBSTRING(i.AUGDT,1,4) AS AY FROM clr_it i
  WHERE TRIM(COALESCE(i.AUGBL,'')) <> '' AND LENGTH(TRIM(i.AUGDT)) = 8 AND i.AUGDT <> '00000000'),
clr_grp AS (  -- one row per clearing document with its type, if the header is loaded (66-paid-clearing.sql:52-55)
  SELECT c.BUKRS, c.AY, c.AUGBL, MIN(c.AUGDT) AS ADATE, MAX(h.BLART) AS BLART
  FROM clr_cl c LEFT JOIN <SRC>.BKPF h ON h.MANDT = '<CLIENT>' AND h.BUKRS = c.BUKRS AND h.GJAHR = c.AY AND h.BELNR = c.AUGBL
  GROUP BY c.BUKRS, c.AY, c.AUGBL),
clr_own AS (  -- the clearing document's own cash lines: payment keys (TBSL XZAHL), no special G/L (66-paid-clearing.sql:56-59)
  SELECT DISTINCT i.BUKRS, i.GJAHR, i.BELNR, i.WAERS
  FROM clr_it i JOIN <SRC>.TBSL x ON x.MANDT = i.MANDT AND x.BSCHL = i.BSCHL
  WHERE x.XZAHL = 'X' AND TRIM(COALESCE(i.UMSKZ,'')) = ''),
clr_ev AS (
  SELECT c.BUKRS, c.GJAHR, c.BELNR, c.BUZEI,
         CASE WHEN c.BSCHL = '21' THEN 'NON_CASH_21' ELSE 'UNCLASSIFIED' END AS CLS,
         'CLEARING' AS KIND,
         CASE WHEN c.BSCHL = '21' THEN (CASE WHEN c.SHKZG = 'S' THEN 1 ELSE -1 END)    -- key 21: debit plus, credit minus
              ELSE (CASE WHEN c.SHKZG = 'H' THEN 1 ELSE -1 END) END AS SGN,            -- unclassified: credit plus, debit minus
         g.ADATE AS EVT_DATE, c.WAERS, c.WRBTR, c.DMBTR
  FROM clr_cl c
  JOIN clr_grp g ON g.BUKRS = c.BUKRS AND g.AY = c.AY AND g.AUGBL = c.AUGBL
  WHERE COALESCE(g.BLART,'') <> 'ZR'                                                    -- ZR clearings are excluded
    AND NOT EXISTS (SELECT 1 FROM clr_pairs q WHERE q.BUKRS = g.BUKRS AND q.GJAHR = g.AY
                    AND (q.O_BELNR = g.AUGBL OR q.R_BELNR = g.AUGBL))                    -- a reversed payment is not a clearing
    AND NOT (c.BELNR = c.AUGBL AND c.GJAHR = c.AY)                                       -- the clearing document's own line
    AND TRIM(COALESCE(c.UMSKZ,'')) = ''                                                  -- special G/L lines are skipped
    AND NOT (COALESCE(g.BLART,'') IN ('ZP','KZ')                                         -- a payment clearing keeps only key 21 in
             AND EXISTS (SELECT 1 FROM clr_own o WHERE o.BUKRS = g.BUKRS AND o.GJAHR = g.AY AND o.BELNR = g.AUGBL)   -- the currency of its own
             AND (c.BSCHL <> '21'                                                         -- cash line (when it has one)
                  OR NOT EXISTS (SELECT 1 FROM clr_own o WHERE o.BUKRS = g.BUKRS AND o.GJAHR = g.AY AND o.BELNR = g.AUGBL AND o.WAERS = c.WAERS)))
    AND NOT EXISTS (SELECT 1 FROM cash_ev k                                         -- cash_ev already emits a valid event
                    WHERE k.BUKRS = c.BUKRS AND k.GJAHR = c.GJAHR                -- for the same original identity
                      AND k.BELNR = c.BELNR AND k.BUZEI = c.BUZEI                -- (BUKRS, GJAHR, BELNR, BUZEI) --
                      AND LENGTH(TRIM(k.EVT_DATE)) = 8 AND k.EVT_DATE <> '00000000'   -- dated event; not month/class
                      AND k.WAERS IS NOT NULL AND TRIM(k.WAERS) <> '')),          -- nonblank currency
clr_evt AS (
SELECT e.BUKRS, e.GJAHR, e.BELNR, e.BUZEI, e.CLS, e.KIND, e.EVT_DATE,
       e.WAERS AS CUR_DOC, e.SGN * e.WRBTR * COALESCE(f1.FACT, 1) AS AMT_DOC,
       t.WAERS AS CUR_LOC, e.SGN * e.DMBTR * COALESCE(f2.FACT, 1) AS AMT_LOC
FROM clr_ev e
LEFT JOIN <SRC>.T001 t ON t.MANDT = '<CLIENT>' AND t.BUKRS = e.BUKRS
LEFT JOIN <REF>.TR_CURR f1 ON f1.CURRKEY = e.WAERS
LEFT JOIN <REF>.TR_CURR f2 ON f2.CURRKEY = t.WAERS),
all_evt AS (
  SELECT BUKRS, CLS, EVT_DATE, CUR_DOC, AMT_DOC, CUR_LOC, AMT_LOC FROM cash_evt
  UNION ALL
  SELECT BUKRS, CLS, EVT_DATE, CUR_DOC, AMT_DOC, CUR_LOC, AMT_LOC FROM clr_evt)
SELECT BUKRS AS COMPANY_CODE, SUBSTRING(EVT_DATE,1,6) AS PERIOD, 'DOCUMENT' AS BASIS, CUR_DOC AS CURRENCY, CLS AS ENTRY_CLASS, COUNT(*) AS LINES, SUM(AMT_DOC) AS SIGNED_AMOUNT
FROM all_evt GROUP BY BUKRS, SUBSTRING(EVT_DATE,1,6), CUR_DOC, CLS
UNION ALL
SELECT BUKRS, SUBSTRING(EVT_DATE,1,6), 'LOCAL', CUR_LOC, CLS, COUNT(*), SUM(AMT_LOC)
FROM all_evt GROUP BY BUKRS, SUBSTRING(EVT_DATE,1,6), CUR_LOC, CLS);

-- ===== C. paid (plain): one row per company, event month, basis, currency =====
-- Derived from section B so the two sets hold exactly the same groups by construction: LINES = every
-- classified event of all four classes, SIGNED_AMOUNT = VENDOR_PAYMENT only (0 for a group with no
-- vendor-payment event -- an observed zero for a real group, see header). This is the plain-set half
-- of 66-paid-clearing.sql:101-111, aggregated from CTL_PAID_CLASSES instead of re-scanning events,
-- so the section B cash_ev identity guard (clr_ev omits items cash_ev already emits) applies to
-- CTL_PAID as well by construction.
CREATE OR REPLACE VIEW <REF>.CTL_PAID AS (
SELECT COMPANY_CODE, PERIOD, BASIS, CURRENCY, SUM(LINES) AS LINES,
       SUM(CASE WHEN ENTRY_CLASS = 'VENDOR_PAYMENT' THEN SIGNED_AMOUNT ELSE 0 END) AS SIGNED_AMOUNT
FROM <REF>.CTL_PAID_CLASSES
GROUP BY COMPANY_CODE, PERIOD, BASIS, CURRENCY);

-- ===== E. Mapping note (owner sets this in jod.load.controls; names only, no values here) =====
-- RelationMap shape is load/controls.ts:54-59 (relation + logical-to-physical columns); the run reads
-- `paid` and `paid_classes` for Paid staging (load/run-now.ts:233). Set, in the owner's private
-- deployment configuration (never in git):
--   paid:         relation "<REF>".CTL_PAID, columns company_code=COMPANY_CODE, period=PERIOD,
--                 basis=BASIS, currency=CURRENCY, lines=LINES, total=SIGNED_AMOUNT
--   paid_classes: relation "<REF>".CTL_PAID_CLASSES, same columns, plus entry_class=ENTRY_CLASS
-- Do not pass any other relation for Paid (docs/runbooks/paid-oracle-classes.md:34). After changing
-- the mapping, redeploy with the setting and run now; a pass shows the app's four classes and monthly
-- totals equal this SQL's, group by group (docs/runbooks/paid-oracle-classes.md:37-44).
--
-- Period filter -- TODO(app), read before mapping: the owner decision for Paid is that the period
-- filter must be 'none' (all event months), because this view's period is the EVENT month and a
-- load-year filter would drop cross-year events (a 2025 item cleared in 2026, a 2024 item cleared in
-- 2025, a cross-year reversal -- docs/runbooks/paid-oracle-classes.md:76-85,89-95). On the base commit
-- of this file (origin/main 8134bb3), load/controls.ts:83 has NO 'none' option: whenever a period
-- column is mapped it filters `WHERE <period> LIKE '<load year>%'`. So on that base, mapping `period`
-- here reads only event months inside the load year -- the view still emits every event month (it has
-- no year filter), but the reader drops the out-of-year ones. The 'none' behaviour must come from the
-- separate app change for Paid; until that change is in the deployed build, do not treat an in-year
-- pass as proof of the cross-year months. No config key name for the filter is asserted here because
-- none exists on the base commit -- do not invent one in configuration.
--
-- Coverage reminder for the mapping: this file computes all four classes from <SRC> vendor items,
-- headers, TBSL and T001 plus <REF>.TR_CURR. If in some environment the clearing population is not
-- available, do NOT point paid_classes at a cash-only relation and do NOT zero-fill NON_CASH_21 /
-- UNCLASSIFIED: run section B without the clr_* branches (omitting those rows entirely) so the
-- missing classes are reported as uncovered, or leave paid_classes unmapped so nothing publishes.
-- Either way the missing coverage is visible; a minted zero row would hide it.

-- ===== D. Validation queries (SELECT only; counts and names only -- no amounts leave the session) =====
-- Where money is compared (V3), only the count of differing rows leaves the session, never an amount.

-- V1: which classes the view emits, per class (coverage; expect every class the reference can compute
-- to show EMITTED, and any class it cannot to show NOT_EMITTED -- reported, never zero-filled).
-- The expected-class list below is only the reporting axis of this check; it adds no rows to the view.
SELECT e.ENTRY_CLASS,
       CASE WHEN v.ENTRY_CLASS IS NULL THEN 'NOT_EMITTED' ELSE 'EMITTED' END AS COVERAGE_STATE,
       COALESCE(v.GROUPS, 0) AS GROUPS, COALESCE(v.LINES, 0) AS LINES
FROM (SELECT 'VENDOR_PAYMENT' AS ENTRY_CLASS FROM DUMMY
      UNION ALL SELECT 'DOWN_PAYMENT' FROM DUMMY
      UNION ALL SELECT 'NON_CASH_21' FROM DUMMY
      UNION ALL SELECT 'UNCLASSIFIED' FROM DUMMY) e
LEFT JOIN (SELECT ENTRY_CLASS, COUNT(*) AS GROUPS, SUM(LINES) AS LINES FROM <REF>.CTL_PAID_CLASSES GROUP BY ENTRY_CLASS) v
  ON v.ENTRY_CLASS = e.ENTRY_CLASS
ORDER BY e.ENTRY_CLASS;

-- V2: duplicate grains in either view (expect 0 rows each; the control reader would sum duplicates).
SELECT COMPANY_CODE, PERIOD, BASIS, CURRENCY, ENTRY_CLASS, COUNT(*) AS GRAIN_ROWS
FROM <REF>.CTL_PAID_CLASSES
GROUP BY COMPANY_CODE, PERIOD, BASIS, CURRENCY, ENTRY_CLASS
HAVING COUNT(*) > 1;
SELECT COMPANY_CODE, PERIOD, BASIS, CURRENCY, COUNT(*) AS GRAIN_ROWS
FROM <REF>.CTL_PAID
GROUP BY COMPANY_CODE, PERIOD, BASIS, CURRENCY
HAVING COUNT(*) > 1;

-- V3: plain vs classes parity with 66-paid-clearing.sql D1/D2 (expect 0 and 0 -- counts of differing
-- rows only; amounts are compared inside the EXCEPT, never output). EXP_PAID is the 65-paid.sql table
-- (65-paid.sql:61-66): run V3 only if section 65 has been run in <REF>; if EXP_PAID is absent, skip
-- V3a/V3b (do not create a substitute) and rely on V3c plus the run's own class check.
SELECT COUNT(*) AS V3A_VENDOR_VS_EXP_PAID_DIFFS FROM (
  SELECT COMPANY_CODE, PERIOD, BASIS, CURRENCY, SIGNED_AMOUNT FROM <REF>.CTL_PAID_CLASSES WHERE ENTRY_CLASS = 'VENDOR_PAYMENT'
  EXCEPT SELECT BUKRS, PERIOD, BASIS, CCY, AMOUNT FROM <REF>.EXP_PAID WHERE PAY_CLASS = 'VENDOR_PAYMENT') d;
SELECT COUNT(*) AS V3B_EXP_PAID_VS_VENDOR_DIFFS FROM (
  SELECT BUKRS, PERIOD, BASIS, CCY, AMOUNT FROM <REF>.EXP_PAID WHERE PAY_CLASS = 'VENDOR_PAYMENT'
  EXCEPT SELECT COMPANY_CODE, PERIOD, BASIS, CURRENCY, SIGNED_AMOUNT FROM <REF>.CTL_PAID_CLASSES WHERE ENTRY_CLASS = 'VENDOR_PAYMENT') d;
SELECT COUNT(*) AS V3C_GROUP_MISMATCH FROM (
  (SELECT DISTINCT COMPANY_CODE, PERIOD, BASIS, CURRENCY FROM <REF>.CTL_PAID EXCEPT SELECT DISTINCT COMPANY_CODE, PERIOD, BASIS, CURRENCY FROM <REF>.CTL_PAID_CLASSES)
  UNION ALL
  (SELECT DISTINCT COMPANY_CODE, PERIOD, BASIS, CURRENCY FROM <REF>.CTL_PAID_CLASSES EXCEPT SELECT DISTINCT COMPANY_CODE, PERIOD, BASIS, CURRENCY FROM <REF>.CTL_PAID)) d;

-- V4: shape summary per class and basis (information only: group counts and event-month range, no
-- amounts). Event months outside the load year are expected under event-date attribution.
SELECT ENTRY_CLASS, BASIS, COUNT(*) AS GROUPS, SUM(LINES) AS LINES,
       MIN(PERIOD) AS FIRST_EVENT_MONTH, MAX(PERIOD) AS LAST_EVENT_MONTH
FROM <REF>.CTL_PAID_CLASSES
GROUP BY ENTRY_CLASS, BASIS
ORDER BY ENTRY_CLASS, BASIS;

-- V5: invalid event months (information only; expect 0). A group here means an event date of
-- '00000000', NULL, or otherwise shorter than YYYYMM reached the aggregation -- 65/66 do not filter
-- these out, and the control reader refuses a non-month period (load/controls.ts:89-91), so report
-- the count back rather than filtering it away in the view.
SELECT COUNT(*) AS V5_INVALID_PERIOD_GROUPS FROM <REF>.CTL_PAID_CLASSES
WHERE PERIOD IS NULL OR LENGTH(PERIOD) <> 6 OR PERIOD = '000000';

-- V6: plain-set totals shape (information only: counts only). Every group here must also appear in
-- V4/V3c; LINES here is the all-class event count the `paid` check compares.
SELECT BASIS, COUNT(*) AS GROUPS, SUM(LINES) AS LINES, MIN(PERIOD) AS FIRST_EVENT_MONTH, MAX(PERIOD) AS LAST_EVENT_MONTH
FROM <REF>.CTL_PAID
GROUP BY BASIS
ORDER BY BASIS;

-- Clean-up when the test is over (owner session only):
-- DROP VIEW <REF>.CTL_PAID; DROP VIEW <REF>.CTL_PAID_CLASSES;
