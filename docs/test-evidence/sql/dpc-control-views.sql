-- dpc-control-views.sql: control-view CONTRACT for down-payment chains (DPC), written for the loader and run code
-- already in the repo. NOT APPLIED by this change: no HANA session was used to write or run the corrected SQL below,
-- and nothing here is deployed facts. Owner-authorized session only: an owner-authorized, read-only session may inspect
-- the pilot schema (validation queries below are SELECT-only) and, only on the owner's instruction, create or replace
-- these views in the pilot/testref schema. OpenCode must not run this file. Treat every CREATE below as contract text to
-- be checked group by group before the run is pointed at it (same standing as docs/runbooks/oracle-control-views.sql:1-4).
--
-- 2026-12-21 record: the owner read the ACTUAL deployed view <REF>.CTL_DPC_FI from HANA (schema JOD_TESTREF, reading
-- JOD_PILOT.TDPC20/TDPC01/BKPF/BSIK/BSAK/T001 for client 300 and year 2025). That definition was not applied by an
-- agent; the corrected view below aligns the contract to the failing DEV DPC reconciliation and is NOT applied here
-- either. The analysis with file/line references is docs/test-evidence/dpc-fi-recon-analysis.md. The deployed names
-- observed were <SRC> = JOD_PILOT, <REF> = JOD_TESTREF, <CLIENT> = 300 and <YEAR> = 2025; placeholders stay in the SQL
-- so the contract is not tied to one copy. Re-verify the schema, client and year when applying.
--
-- Logical column names are the contract (load/controls.ts:50-51, REQUIRED):
--   dpc_counts: company_code, chain_rows, document_rows, segment_rows
--   dpc_fi:     BUKRS, CURRENCY, POSTING_KEY, SP_GL_IND, SHKZG, AMT_DOCCUR_NET
-- Physical names in JOD_PILOT (TDPC20, TDPC21, TDPC01, BKPF, BSIK, BSAK, T001, TDPC21 columns used) are the ones the
-- deployed view names; the corrected SQL uses the same physical columns plus BSIK/BSAK.BUZEI for item-key dedupe.
-- Re-check the grant and column names in Q1 before applying to another schema; a name that is not present means
-- "not verified", never "guess".
-- Placeholders: <REF> = control schema to hold the views (the deployed one is JOD_TESTREF),
-- <SRC> = pilot source schema holding the DPC tables (the deployed one is JOD_PILOT), <CLIENT> = the one client of
-- the load (300), <YEAR> = load year (four digits, e.g. 2025; the year bound in the owner session; not asserted here).
-- CTL_DPC_FI now has a complete contract body (no <UNVERIFIED_*> placeholders remain); the 0100 housekeeping
-- exclusion is nevertheless explicitly UNVERIFIED pending Q1 verification. Its source mapping is recorded evidence
-- (JOD_PILOT copy, BSIK + BSAK, BKPF link by OBJ_KEY/AWKEY with AWTYP = TDPC20.OBJ_TYPE), not a certified SAP mapping.
--
-- Period mapping: neither set maps a `period` column. controlRows (load/controls.ts:76-83) then reads the whole
-- relation, so both views are built for ONE load year only (<YEAR> is baked into the population below). If the
-- year changes, rebuild/repoint the views for that year; never map a period column onto these views afterwards
-- without re-checking the run's year read (load/run-now.ts:208-218 reads dpc_counts, then dpc_fi, then refuses
-- any counts company with no FI row). No amounts from DPC tables are used as FI controls: the FI view is the
-- only outside check on the amounts, and a company with nothing open still needs an explicit FI row there
-- (a zero row is only minted by the verified-zero rule in CTL_DPC_COUNTS / the FI note below, never assumed).

-- CTL_DPC_COUNTS: per-company source row counts for exactly the population the loader keeps
-- (load/plan.ts:182-185, mirrored exactly):
--   * documents: SAPPCE_TDPC20 rows with MANDT = <CLIENT> and PSTNG_DATE BETWEEN '<YEAR>0101' AND '<YEAR>1231'
--     (dateRange, load/plan.ts:64; sliced per company via eachCompany over T001, load/plan.ts:167,182);
--   * segments:  SAPPCE_TDPC21 rows of the same client whose (BUKRS, DPCNR) is one of the loaded TDPC20 keys
--     for that BUKRS (byList DPCNR by BUKRS from the loaded TDPC20, load/plan.ts:184; blank DPCNR excluded);
--   * chains:    SAPPCE_TDPC01 rows likewise (load/plan.ts:185).
-- Counts are over ALL such rows of the client/year, not only in-scope chains (KOART/DPCTP/PO rules are the
-- build's business rules, srv/core-dpc.ts:85-88, not the loader's population): buildDpc compares these counts
-- with the RAW rows it selected (srv/core-dpc.ts:66-71), so a view filtered to in-scope chains would refuse a
-- correct load. One row per company; company_code is the logical name mapped to BUKRS below.
--
-- Zero companies: the loader loads T001 whole for the client (load/plan.ts:171) and slices TDPC20 per T001
-- company, so a company with no in-year TDPC20 document contributes ZERO RAW rows in TDPC20/TDPC21/TDPC01 --
-- there is no explicit zero row in RAW, and a plain GROUP BY over the DPC tables would omit such a company
-- entirely, making "verified zero" indistinguishable from "missing" (the run distinguishes them: an explicit
-- counts row is checked, an absent one is not in coverage at all, srv/core-dpc.ts:196-198,
-- srv/dpc-publish.ts:80-88). Because the company
-- universe is independently known (the client's T001 rows, loaded whole), this view LEFT JOINs that universe
-- and emits an explicit 0/0/0 row for a company with no population rows. That T001-driven row is the ONLY
-- zero this view mints: if Q1 shows the T001 universe in the pilot is not the load's company universe (for
-- example a single-company canary), restrict the universe side to the load's companies before use -- do not
-- widen it by guessing. A company absent from the T001 universe is missing, not zero, and stays absent.
-- A year in which EVERY company is zero is still refused downstream ("Down-payment inputs are unavailable, not
-- zero", srv/measures/downPaymentChains.ts:229): verified zero rows per company do not turn an empty input set
-- into a publishable empty result.
CREATE VIEW <REF>.CTL_DPC_COUNTS AS (
  WITH doc AS (
    SELECT DISTINCT BUKRS, DPCNR FROM <SRC>.TDPC20
    WHERE MANDT = '<CLIENT>' AND PSTNG_DATE BETWEEN '<YEAR>0101' AND '<YEAR>1231' AND DPCNR <> ''
  ),
  pop AS (
    SELECT BUKRS, COUNT(*) AS DOCUMENT_ROWS FROM <SRC>.TDPC20
    WHERE MANDT = '<CLIENT>' AND PSTNG_DATE BETWEEN '<YEAR>0101' AND '<YEAR>1231'
    GROUP BY BUKRS
  ),
  seg AS (
    SELECT s.BUKRS, COUNT(*) AS SEGMENT_ROWS
    FROM <SRC>.TDPC21 s JOIN doc d ON d.BUKRS = s.BUKRS AND d.DPCNR = s.DPCNR
    WHERE s.MANDT = '<CLIENT>'
    GROUP BY s.BUKRS
  ),
  ch AS (
    SELECT c.BUKRS, COUNT(*) AS CHAIN_ROWS
    FROM <SRC>.TDPC01 c JOIN doc d ON d.BUKRS = c.BUKRS AND d.DPCNR = c.DPCNR
    WHERE c.MANDT = '<CLIENT>'
    GROUP BY c.BUKRS
  )
  SELECT t.BUKRS AS COMPANY_CODE,
         COALESCE(ch.CHAIN_ROWS, 0) AS CHAIN_ROWS,
         COALESCE(pop.DOCUMENT_ROWS, 0) AS DOCUMENT_ROWS,
         COALESCE(seg.SEGMENT_ROWS, 0) AS SEGMENT_ROWS
  FROM <SRC>.T001 t
  LEFT JOIN pop ON pop.BUKRS = t.BUKRS
  LEFT JOIN seg ON seg.BUKRS = t.BUKRS
  LEFT JOIN ch ON ch.BUKRS = t.BUKRS
  WHERE t.MANDT = '<CLIENT>');
-- map: company_code=COMPANY_CODE, chain_rows=CHAIN_ROWS, document_rows=DOCUMENT_ROWS, segment_rows=SEGMENT_ROWS
-- Note: `doc` is SELECT DISTINCT, mirroring byList's DISTINCT (BUKRS, DPCNR) read from loaded TDPC20
-- (load/plan.ts:125): TDPC20 holds several rows per chain, and an undeduped join would multiply TDPC21/TDPC01
-- counts. Its predicate also matches `pop`, so seg/ch keys are exactly the loaded TDPC20 keys.

-- CTL_DPC_FI: FI activity control totals per company, currency, posting key, special G/L indicator and sign.
-- Source mapping recorded from the deployed view (schema JOD_TESTREF) and the QAS join evidence
-- (docs/field-evidence.md:97-105): DPC documents in the loader's client and year join BKPF by
-- TDPC20.OBJ_KEY = BKPF.AWKEY and BKPF.AWTYP = TDPC20.OBJ_TYPE (payment documents carry OBJ_TYPE = BKPF and were
-- BLART ZP in the QAS sample, not DIDPC/YA); FI lines come from BSIK (open) UNION ALL BSAK (cleared), the two tables
-- that hold every FY2025 vendor item at one snapshot (one item is in exactly one at a time).
-- Contract grain (independent of the physical table): POSTING_KEY IN ('39','29') and SP_GL_IND IN ('K','J') only
-- (srv/measures/downPaymentChains.ts:365 counts nothing else; other rows would be summed by the control reader and
-- then ignored, which must not be relied on). Posting keys 39 and 29 are the two halves of the same FI activity
-- posting, signed (H positive, S negative); 29 is the opposite half, not a documented reversal, and there is no
-- recorded reversal reference (owner decision; QAS IE01 FY2025 evidence: 39+29 matches 8/8 groups).
-- One row per (BUKRS, CURRENCY, POSTING_KEY, SP_GL_IND, SHKZG): controlRows sums AMT_DOCCUR_NET per grain
-- (load/controls.ts:80-85), and the build signs H positive / S negative itself, so the view must emit the UNSIGNED
-- AMT_DOCCUR_NET per sign row (or equivalently per-line unsigned rows); never pre-sign, never net H against S.
--
-- Population aligned to the ledger (docs/test-evidence/dpc-fi-recon-analysis.md):
--   * documents: only DOC_STAT 1, 3, 4 (srv/measures/downPaymentChains.ts:39-43; status 2 is parked, other values
--     carry no counting rule); posted in <YEAR>; OBJ_KEY nonblank and NOT the 0100 housekeeping prefix.
--     UNVERIFIED at Q1: the old reference calls the 0100 K-pair housekeeping reading a hypothesis awaiting
--     metadata verification, and this repo's measure excludes 0100 only for Paid (downPaymentChains.ts:53).
--     The exclusion here follows the design sentence that housekeeping must not be netted against Awaiting
--     release; if Q1 finds 0100 documents carry real counted K/J lines, this exclusion understates the control
--     and must be removed or narrowed before the view is trusted. Do not treat this filter as verified;
--   * chain scope: the measure's chainInScope (downPaymentChains.ts:32-36): KOART 'K', DPCTP 'SUBC', EBELN trimmed,
--     no PO when only zeros/spaces remain, else starts with '8'. The deployed view's TRIM(EBELN) = '' missed the
--     all-zero NUMC no-PO value and its untrimmed LIKE '8%' missed a padded 8-series PO.
--   * BKPF year bound h.GJAHR = '<YEAR>' and BSIK/BSAK b.GJAHR = '<YEAR>' (load/plan.ts:179,184-185), so another
--     year can never enter the FY control on a full SAP source;
--   * BSIK and BSAK are deduped by the full vendor-item key (MANDT, BUKRS, BELNR, GJAHR, BUZEI): a row that moved
--     between the two table reads (the copy loads them at different times) is counted once, never twice;
--   * CURRENCY is TRIM(b.WAERS); a blank FI document currency is 'XXX', never folded into a real currency nor
--     silently dropped (it will show as unmatched money, not as a zero). The measure groups by TRIM(TDPC21.CURRENCY);
--     a line posted in another document currency than the segment still lands in its own FI currency group.
-- Every company in CTL_DPC_COUNTS needs at least one row here (load/run-now.ts:216-218 refuses, naming the
-- company, otherwise), and every ledger group for each account K (awaiting_release) and J (retention_held) needs
-- an explicit control grain or row (load/run-now.ts:230-239; srv/measures/downPaymentChains.ts:340-356).
-- Verified zero rows (the ONLY zero this view mints; a zero control is a control and is never a tolerance):
--   * spine = every (company, currency) of the counts population: distinct (BUKRS, DPCNR) of TDPC20 in client and
--     <YEAR> (CTL_DPC_COUNTS doc CTE above, load/plan.ts:190) joined to TDPC21 on MANDT/BUKRS/DPCNR, currency
--     TRIM(CURRENCY) nonblank (load/plan.ts:192);
--   * plus T001 companies with no GRP row and no population currency, in T001.WAERS (fallback 'XXX'), preserving
--     the explicit zero grain for a company with no population rows.
-- For each spine (company, currency) and each account in ('K','J') the view emits ONE explicit zero row
-- (POSTING_KEY '39', account, SHKZG 'H', amount 0) only when GRP has no row at all for that company, currency and
-- account. It never adds a zero next to a real grain for the same account, never nets H against S, and never adds a
-- zero for a company/currency absent from the spine. A group with ledger money and no FI grain now gets a zero
-- control and shows a visible mismatch instead of an absent/not_available control; a genuine zero reconciles.
CREATE VIEW <REF>.CTL_DPC_FI AS (
  WITH "DOC" AS (
    SELECT DISTINCT p.MANDT, p.BUKRS, p.DPCNR, p.DCPNR, p.DPNRB, p.OBJ_TYPE, p.OBJ_KEY
    FROM <SRC>.TDPC20 p
    JOIN <SRC>.TDPC01 c
      ON c.MANDT = p.MANDT AND c.BUKRS = p.BUKRS AND c.DPCNR = p.DPCNR
    WHERE p.MANDT = '<CLIENT>'
      AND p.PSTNG_DATE BETWEEN '<YEAR>0101' AND '<YEAR>1231'
      AND p.DOC_STAT IN ('1', '3', '4')
      AND p.OBJ_KEY IS NOT NULL AND TRIM(p.OBJ_KEY) <> ''
      AND TRIM(p.OBJ_KEY) NOT LIKE '0100%'
      AND c.KOART = 'K'
      AND c.DPCTP = 'SUBC'
      AND (TRIM(c.EBELN) LIKE '8%'
           OR REPLACE(REPLACE(TRIM(c.EBELN), '0', ''), ' ', '') = '')
  ),
  "BK" AS (
    SELECT DISTINCT h.MANDT, h.BUKRS, h.BELNR, h.GJAHR
    FROM <SRC>.BKPF h
    JOIN "DOC" d
      ON d.MANDT = h.MANDT AND d.BUKRS = h.BUKRS
     AND TRIM(d.OBJ_KEY) = h.AWKEY
    WHERE h.MANDT = '<CLIENT>'
      AND h.GJAHR = '<YEAR>'
      AND h.AWTYP = d.OBJ_TYPE
  ),
  "FI" AS (
    (SELECT b.MANDT, b.BUKRS, b.BELNR, b.GJAHR, b.BUZEI,
            COALESCE(NULLIF(TRIM(b.WAERS), ''), 'XXX') AS CURRENCY,
            TRIM(b.BSCHL) AS POSTING_KEY, TRIM(b.UMSKZ) AS SP_GL_IND,
            TRIM(b.SHKZG) AS SHKZG, b.WRBTR AS AMT_DOCCUR_NET
     FROM <SRC>.BSIK b
     JOIN "BK" bk
       ON bk.MANDT = b.MANDT AND bk.BUKRS = b.BUKRS AND bk.BELNR = b.BELNR AND bk.GJAHR = b.GJAHR
     WHERE b.MANDT = '<CLIENT>' AND b.GJAHR = '<YEAR>'
       AND b.BSCHL IN ('39', '29') AND b.UMSKZ IN ('K', 'J'))
    UNION ALL
    (SELECT b.MANDT, b.BUKRS, b.BELNR, b.GJAHR, b.BUZEI,
            COALESCE(NULLIF(TRIM(b.WAERS), ''), 'XXX') AS CURRENCY,
            TRIM(b.BSCHL), TRIM(b.UMSKZ), TRIM(b.SHKZG), b.WRBTR
     FROM <SRC>.BSAK b
     JOIN "BK" bk
       ON bk.MANDT = b.MANDT AND bk.BUKRS = b.BUKRS AND bk.BELNR = b.BELNR AND bk.GJAHR = b.GJAHR
     WHERE b.MANDT = '<CLIENT>' AND b.GJAHR = '<YEAR>'
       AND b.BSCHL IN ('39', '29') AND b.UMSKZ IN ('K', 'J')
       AND NOT EXISTS (
         SELECT 1 FROM <SRC>.BSIK k
         WHERE k.MANDT = b.MANDT AND k.BUKRS = b.BUKRS AND k.BELNR = b.BELNR
           AND k.GJAHR = b.GJAHR AND k.BUZEI = b.BUZEI))
  ),
  "GRP" AS (
    SELECT BUKRS, CURRENCY, POSTING_KEY, SP_GL_IND, SHKZG, SUM(AMT_DOCCUR_NET) AS AMT_DOCCUR_NET
    FROM "FI"
    GROUP BY BUKRS, CURRENCY, POSTING_KEY, SP_GL_IND, SHKZG
  ),
  "POP" AS (
    SELECT DISTINCT d.BUKRS, TRIM(s.CURRENCY) AS CURRENCY
    FROM (SELECT DISTINCT BUKRS, DPCNR
          FROM <SRC>.TDPC20
          WHERE MANDT = '<CLIENT>'
            AND PSTNG_DATE BETWEEN '<YEAR>0101' AND '<YEAR>1231'
            AND DPCNR <> '') d
    JOIN <SRC>.TDPC21 s
      ON s.MANDT = '<CLIENT>' AND s.BUKRS = d.BUKRS AND s.DPCNR = d.DPCNR
    WHERE TRIM(s.CURRENCY) <> ''
  ),
  "ZERO_CUR" AS (
    SELECT BUKRS, CURRENCY FROM "POP"
    UNION
    SELECT t.BUKRS, COALESCE(NULLIF(TRIM(t.WAERS), ''), 'XXX') AS CURRENCY
    FROM <SRC>.T001 t
    WHERE t.MANDT = '<CLIENT>'
      AND NOT EXISTS (SELECT 1 FROM "GRP" g WHERE g.BUKRS = t.BUKRS)
      AND NOT EXISTS (SELECT 1 FROM "POP" p WHERE p.BUKRS = t.BUKRS)
  ),
  "ZERO_ROW" AS (
    SELECT z.BUKRS, z.CURRENCY, '39' AS POSTING_KEY, 'K' AS SP_GL_IND, 'H' AS SHKZG, 0 AS AMT_DOCCUR_NET
    FROM "ZERO_CUR" z
    WHERE NOT EXISTS (
      SELECT 1 FROM "GRP" g
      WHERE g.BUKRS = z.BUKRS AND g.CURRENCY = z.CURRENCY AND g.SP_GL_IND = 'K'
    )
    UNION ALL
    SELECT z.BUKRS, z.CURRENCY, '39' AS POSTING_KEY, 'J' AS SP_GL_IND, 'H' AS SHKZG, 0 AS AMT_DOCCUR_NET
    FROM "ZERO_CUR" z
    WHERE NOT EXISTS (
      SELECT 1 FROM "GRP" g
      WHERE g.BUKRS = z.BUKRS AND g.CURRENCY = z.CURRENCY AND g.SP_GL_IND = 'J'
    )
  )
  (SELECT "GRP"."BUKRS", "GRP"."CURRENCY", "GRP"."POSTING_KEY", "GRP"."SP_GL_IND", "GRP"."SHKZG", "GRP"."AMT_DOCCUR_NET" FROM "GRP")
  UNION ALL
  (SELECT "ZERO_ROW"."BUKRS", "ZERO_ROW"."CURRENCY", "ZERO_ROW"."POSTING_KEY", "ZERO_ROW"."SP_GL_IND", "ZERO_ROW"."SHKZG", "ZERO_ROW"."AMT_DOCCUR_NET" FROM "ZERO_ROW")
);
-- map: BUKRS=BUKRS, CURRENCY=CURRENCY, POSTING_KEY=POSTING_KEY, SP_GL_IND=SP_GL_IND, SHKZG=SHKZG,
--      AMT_DOCCUR_NET=AMT_DOCCUR_NET  (no period column mapped; the view is for <YEAR> only)

-- Validation queries (SELECT-only; counts/flags only -- no amounts, document keys or values leave the session).
-- Bind :load_id to the kept load privately in the owner session; <CLIENT>/<YEAR> as above. Run Q1 first.

-- V1: view company set vs the companies the counts view itself claims (missing vs verified zero, per company).
SELECT t.BUKRS AS COMPANY_CODE,
       CASE WHEN c.COMPANY_CODE IS NULL THEN 'MISSING_FROM_COUNTS_VIEW' ELSE 'PRESENT' END AS COUNTS_STATE,
       COALESCE(c.CHAIN_ROWS, -1) AS CHAIN_ROWS,
       COALESCE(c.DOCUMENT_ROWS, -1) AS DOCUMENT_ROWS,
       COALESCE(c.SEGMENT_ROWS, -1) AS SEGMENT_ROWS
FROM <SRC>.T001 t
LEFT JOIN <REF>.CTL_DPC_COUNTS c ON c.COMPANY_CODE = t.BUKRS
WHERE t.MANDT = '<CLIENT>'
ORDER BY t.BUKRS;

-- V2: counts view vs RAW loaded rows for this load, per company (three count-match flags; -1 above = missing).
-- RAW physical names follow load/plan.ts:52 (jod_raw_<TABLE>); verify in Q1 before trusting them.
SELECT v.COMPANY_CODE,
       COALESCE(r.CHAIN_ROWS, 0) AS RAW_CHAIN_ROWS, v.CHAIN_ROWS AS VIEW_CHAIN_ROWS,
       CASE WHEN COALESCE(r.CHAIN_ROWS, 0) = v.CHAIN_ROWS THEN 1 ELSE 0 END AS CHAIN_MATCH,
       COALESCE(r.DOCUMENT_ROWS, 0) AS RAW_DOCUMENT_ROWS, v.DOCUMENT_ROWS AS VIEW_DOCUMENT_ROWS,
       CASE WHEN COALESCE(r.DOCUMENT_ROWS, 0) = v.DOCUMENT_ROWS THEN 1 ELSE 0 END AS DOCUMENT_MATCH,
       COALESCE(r.SEGMENT_ROWS, 0) AS RAW_SEGMENT_ROWS, v.SEGMENT_ROWS AS VIEW_SEGMENT_ROWS,
       CASE WHEN COALESCE(r.SEGMENT_ROWS, 0) = v.SEGMENT_ROWS THEN 1 ELSE 0 END AS SEGMENT_MATCH
FROM <REF>.CTL_DPC_COUNTS v
LEFT JOIN (
  SELECT BUKRS, COUNT(*) AS CHAIN_ROWS FROM jod_raw_sappce_tdpc01
  WHERE LOAD_ID = :load_id AND MANDT = '<CLIENT>' GROUP BY BUKRS) r
  ON r.BUKRS = v.COMPANY_CODE
LEFT JOIN (
  SELECT BUKRS, COUNT(*) AS DOCUMENT_ROWS FROM jod_raw_sappce_tdpc20
  WHERE LOAD_ID = :load_id AND MANDT = '<CLIENT>' GROUP BY BUKRS) d
  ON d.BUKRS = v.COMPANY_CODE
LEFT JOIN (
  SELECT BUKRS, COUNT(*) AS SEGMENT_ROWS FROM jod_raw_sappce_tdpc21
  WHERE LOAD_ID = :load_id AND MANDT = '<CLIENT>' GROUP BY BUKRS) s
  ON s.BUKRS = v.COMPANY_CODE
ORDER BY v.COMPANY_CODE;

-- V3: every counts company covered by FI, and FI grain counts per company (counts only, no amounts).
-- A company listed with FI_GROUPS = 0 here is the run's named refusal ("No FI totals for company: ...");
-- a verified-zero company shows its two explicit zero grain rows (39/K/H and 39/J/H, zero amount) instead
-- (see CTL_DPC_FI note).
SELECT v.COMPANY_CODE, COUNT(f.BUKRS) AS FI_GROUPS,
       CASE WHEN COUNT(f.BUKRS) = 0 THEN 'MISSING_FI' ELSE 'COVERED' END AS FI_STATE
FROM <REF>.CTL_DPC_COUNTS v
LEFT JOIN <REF>.CTL_DPC_FI f ON f.BUKRS = v.COMPANY_CODE
GROUP BY v.COMPANY_CODE
ORDER BY v.COMPANY_CODE;

-- V4: duplicate grains in the FI view (must be 0 rows: controlRows would sum duplicates silently).
SELECT BUKRS, CURRENCY, POSTING_KEY, SP_GL_IND, SHKZG, COUNT(*) AS GRAIN_ROWS
FROM <REF>.CTL_DPC_FI
GROUP BY BUKRS, CURRENCY, POSTING_KEY, SP_GL_IND, SHKZG
HAVING COUNT(*) > 1;

-- V5: both control accounts (K and J) present for every (company, currency) of the counts population
-- (counts only; an explicit zero row counts as present, so expect 0 rows after the corrected CTL_DPC_FI).
SELECT p.BUKRS AS COMPANY_CODE, p.CURRENCY,
       COUNT(DISTINCT f.SP_GL_IND) AS ACCOUNTS_PRESENT
FROM (
  SELECT DISTINCT d.BUKRS, TRIM(s.CURRENCY) AS CURRENCY
  FROM (SELECT DISTINCT BUKRS, DPCNR FROM <SRC>.TDPC20
        WHERE MANDT = '<CLIENT>'
          AND PSTNG_DATE BETWEEN '<YEAR>0101' AND '<YEAR>1231'
          AND DPCNR <> '') d
  JOIN <SRC>.TDPC21 s
    ON s.MANDT = '<CLIENT>' AND s.BUKRS = d.BUKRS AND s.DPCNR = d.DPCNR
  WHERE TRIM(s.CURRENCY) <> ''
) p
LEFT JOIN <REF>.CTL_DPC_FI f
  ON f.BUKRS = p.BUKRS AND f.CURRENCY = p.CURRENCY AND f.SP_GL_IND IN ('K', 'J')
GROUP BY p.BUKRS, p.CURRENCY
HAVING COUNT(DISTINCT f.SP_GL_IND) < 2;

-- Clean-up when the test is over (owner session only):
-- DROP VIEW <REF>.CTL_DPC_FI; DROP VIEW <REF>.CTL_DPC_COUNTS;
