-- dpc-control-views.sql: control-view CONTRACT for down-payment chains (DPC), written for the loader and run code
-- already in the repo. NOT APPLIED: no HANA session was used to write or run this file, and nothing here is
-- deployed facts. Owner-authorized session only: an owner-authorized, read-only session may inspect the pilot
-- schema (validation queries below are SELECT-only) and, only on the owner's instruction, create these views in
-- the pilot/testref schema. OpenCode must not run this file. Treat every CREATE below as contract text to be
-- checked group by group before the run is pointed at it (same standing as docs/runbooks/oracle-control-views.sql:1-4).
--
-- Logical column names are the contract (load/controls.ts:50-51, REQUIRED):
--   dpc_counts: company_code, chain_rows, document_rows, segment_rows
--   dpc_fi:     BUKRS, CURRENCY, POSTING_KEY, SP_GL_IND, SHKZG, AMT_DOCCUR_NET
-- Physical names are NOT verified. Before creating anything, verify the real pilot-table and column names (and
-- the client) in Q1 (SYS.TABLE_COLUMNS / SYS.VIEW_COLUMNS for the pilot schema, handover P4/Q5), then adjust the
-- placeholders below to the verified names. A placeholder left unresolved means "not verified", never "guess".
-- Placeholders: <REF> = control schema to hold the views (the oracle file uses JOD_TESTREF),
-- <SRC> = pilot source schema holding the DPC tables, <CLIENT> = the one client of the load, <YEAR> = load year
-- (four digits, e.g. the year bound exclusively in the owner session; no year value is asserted here).
-- <UNVERIFIED_*> tokens in CTL_DPC_FI are TODOs: the FI source table, its open-item filter and its year column
-- are UNVERIFIED and must be owner-confirmed before that view can be built (see its header). Do not invent them.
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

-- CTL_DPC_FI: open FI control totals per company, currency, posting key, special G/L indicator and sign.
-- UNVERIFIED / TODO -- DO NOT BUILD UNTIL THE OWNER CONFIRMS EACH <UNVERIFIED_*> TOKEN:
--   * <UNVERIFIED_FI_TABLE>: the owner-confirmed source table for open FI items. Not named here on purpose:
--     guessing a vendor-item table (or its open-item/clearing columns) would fabricate the only outside check
--     on DPC amounts. The run only needs the six logical columns below (load/controls.ts:51).
--   * <UNVERIFIED_OPEN_ITEM_FILTER>: what "open" means on that table (cleared/open flag, clearing date/document
--     rules) and which fiscal-year column bounds it to <YEAR>, including opening/carry-over treatment for items
--     posted before <YEAR> and cleared in <YEAR> (and the reverse). Unconfirmed -- leave open, do not default.
--   * <UNVERIFIED_YEAR_FILTER>: the <YEAR> value/filter for that table, once its year column is confirmed.
-- Contract grain (independent of the physical table): POSTING_KEY IN ('39','29') and SP_GL_IND IN ('K','J') only
-- (srv/measures/downPaymentChains.ts controlTotals counts nothing else; other rows would be summed by the control
-- reader and then ignored, which must not be relied on). Posting keys 39 and 29 are the two halves of the same
-- FI activity posting, signed (H positive, S negative); 29 is the opposite half, not a documented reversal, and
-- there is no recorded reversal reference (owner decision; QAS IE01 FY2025 evidence: 39+29 matches 8/8 groups).
-- One row per (BUKRS, CURRENCY, POSTING_KEY, SP_GL_IND, SHKZG): controlRows sums AMT_DOCCUR_NET per grain
-- (load/controls.ts:80-85), and the build signs H positive / S negative itself, so the view must emit the
-- UNSIGNED AMT_DOCCUR_NET per sign row (or equivalently per-line unsigned rows); never pre-sign, never net H against S.
-- Every company in CTL_DPC_COUNTS needs at least one row here (load/run-now.ts:216-218 refuses, naming the
-- company, otherwise). A company with verified nothing open must get ONE explicit zero-amount grain row minted by
-- this view's T001-universe LEFT JOIN (same universe rule as CTL_DPC_COUNTS; the view must mint it -- it is not
-- in the skeleton below): that row is the verified zero.
-- Without it the company is missing (refused), never silently zero. Currencies are never added together.
CREATE VIEW <REF>.CTL_DPC_FI AS (
  SELECT BUKRS, CURRENCY, POSTING_KEY, SP_GL_IND, SHKZG, SUM(AMT_DOCCUR_NET) AS AMT_DOCCUR_NET
  FROM <UNVERIFIED_FI_TABLE>
  WHERE POSTING_KEY IN ('39', '29') AND SP_GL_IND IN ('K', 'J')
    AND <UNVERIFIED_OPEN_ITEM_FILTER>          -- TODO(UNVERIFIED): open-item rule on the confirmed table
    AND <UNVERIFIED_YEAR_FILTER>               -- TODO(UNVERIFIED): <YEAR> bound on the confirmed table
  GROUP BY BUKRS, CURRENCY, POSTING_KEY, SP_GL_IND, SHKZG);
-- map: BUKRS=BUKRS, CURRENCY=CURRENCY, POSTING_KEY=POSTING_KEY, SP_GL_IND=SP_GL_IND, SHKZG=SHKZG,
--      AMT_DOCCUR_NET=AMT_DOCCUR_NET  (no period column mapped; the view is for <YEAR> only)
-- The zero-row rule above is NOT in the skeleton: add it only together with the confirmed table, as a
-- LEFT JOIN from the same T001 universe emitting one explicit-zero row (POSTING_KEY '39' is fine for that
-- synthetic zero) per counts company with no FI grain row at all. Do not add zero rows for a single missing currency/SP_GL grain of a company that has others:
-- the build reads a missing grain as not_available for that account (downPaymentChains.ts:343-347), which is
-- a different, visible state from a verified company zero.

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
-- a verified-zero company shows exactly its one explicit zero grain row instead (see CTL_DPC_FI note).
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

-- Clean-up when the test is over (owner session only):
-- DROP VIEW <REF>.CTL_DPC_FI; DROP VIEW <REF>.CTL_DPC_COUNTS;
