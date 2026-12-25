-- oracle-control-views.sql: views over the FY2025 oracle (JOD_TESTREF) that give the run its control totals.
-- NOT RUN: written from the oracle SQL in docs/test-evidence/sql (10 to 50), no HANA session was available. Run each CREATE
-- on its own, then `SELECT COUNT(*) FROM <view>` and compare one group with the oracle before pointing the run at it.
-- Placeholders: <REF> is the oracle schema (JOD_TESTREF); CTL_PEOPLE_ORDERS also uses <SRC> (the source copy the oracle
-- is built from, JOD_PILOT) and <CLIENT>, as 00-ref-tables.sql does, and <COPIED>, the day that copy was taken from SAP
-- (2026-12-14 for the FY2025 copy: docs/qas-fy2025-source-counts-2026-12-14.md, section 5).
--
-- Why these and not EXP_*: the run's own checks are per company, basis and currency over *every line the ledger can
-- value*. TR_LINE_EXP is the oracle's per-line table and already leaves out the lines the ledger excludes (unknown
-- category, negative net, no PO rate, history in another currency; 30-ledger.sql, EXCL_REASON IS NULL). A control view
-- built on anything wider (for example straight on EKPO) would count those lines and the first net check would fail.
-- The app lists the same lines in jod.core.LedgerNotes, so the two lists can be compared.

-- committed_build and open_build: count and unsigned net of every valued line of the year.
CREATE VIEW <REF>.CTL_NET AS (
  SELECT BUKRS, SUBSTRING(DOC_DATE,1,6) AS PERIOD, 'DOCUMENT' AS BASIS, CCY_DOC AS CCY, COUNT(*) AS N, SUM(NET_DOC) AS AMOUNT
  FROM <REF>.TR_LINE_EXP GROUP BY BUKRS, SUBSTRING(DOC_DATE,1,6), CCY_DOC
  UNION ALL
  SELECT BUKRS, SUBSTRING(DOC_DATE,1,6), 'LOCAL', CCY_LOCAL, COUNT(*), SUM(NET_LOCAL)
  FROM <REF>.TR_LINE_EXP GROUP BY BUKRS, SUBSTRING(DOC_DATE,1,6), CCY_LOCAL);
-- map: company_code=BUKRS, period=PERIOD (the run reads the load's year only and adds the months), basis=BASIS, currency=CCY, count=N, total=AMOUNT

-- open_progress: what was received and invoiced on those lines (history already turned and floored at zero).
CREATE VIEW <REF>.CTL_PROGRESS AS (
  SELECT BUKRS, 'DOCUMENT' AS BASIS, CCY_DOC AS CCY, SUM(REC_DOC) AS REC, SUM(INV_DOC) AS INV
  FROM <REF>.TR_LINE_EXP GROUP BY BUKRS, CCY_DOC
  UNION ALL
  SELECT BUKRS, 'LOCAL', CCY_LOCAL, SUM(REC_LOC), SUM(INV_LOC)
  FROM <REF>.TR_LINE_EXP GROUP BY BUKRS, CCY_LOCAL);
-- map: company_code=BUKRS, basis=BASIS, currency=CCY, received=REC, invoiced=INV

-- open: open commitment per company, basis and currency, all months added. App default selection: category PO,
-- state ACTIVE, deleted lines count zero; returns negative.
CREATE VIEW <REF>.CTL_OPEN AS (
  SELECT BUKRS, 'DOCUMENT' AS BASIS, CCY_DOC AS CCY, COUNT(*) AS LINES, SUM(SIGN_ * OPEN_DOC) AS AMOUNT
  FROM <REF>.TR_LINE_EXP WHERE CATEGORY = 'PO' AND ITEM_STATE IN ('ACTIVE', 'DELETED') GROUP BY BUKRS, CCY_DOC
  UNION ALL
  SELECT BUKRS, 'LOCAL', CCY_LOCAL, COUNT(*), SUM(SIGN_ * OPEN_LOC)
  FROM <REF>.TR_LINE_EXP WHERE CATEGORY = 'PO' AND ITEM_STATE IN ('ACTIVE', 'DELETED') GROUP BY BUKRS, CCY_LOCAL);
-- map: company_code=BUKRS, basis=BASIS, currency=CCY, lines=LINES, total=AMOUNT

-- committed (by month): the same selection, signed, with deleted lines at their consumed value. Deleted lines count in
-- LINES like any other selected line, at what was consumed (COMMIT_*), never at their net. A company, month and currency
-- whose lines are all held, blocked or unreleased still gets a row, with LINES 0: the app stages it that way (coverage),
-- so a view that left it out would be refused ("Control totals differ").
CREATE VIEW <REF>.CTL_COMMITTED AS (
  SELECT BUKRS, SUBSTRING(DOC_DATE,1,6) AS PERIOD, 'DOCUMENT' AS BASIS, CCY_DOC AS CCY,
         SUM(CASE WHEN CATEGORY = 'PO' AND ITEM_STATE IN ('ACTIVE', 'DELETED') THEN 1 ELSE 0 END) AS LINES,
         SUM(CASE WHEN CATEGORY = 'PO' AND ITEM_STATE IN ('ACTIVE', 'DELETED') THEN SIGN_ * COMMIT_DOC ELSE 0 END) AS AMOUNT
  FROM <REF>.TR_LINE_EXP GROUP BY BUKRS, SUBSTRING(DOC_DATE,1,6), CCY_DOC
  UNION ALL
  SELECT BUKRS, SUBSTRING(DOC_DATE,1,6), 'LOCAL', CCY_LOCAL,
         SUM(CASE WHEN CATEGORY = 'PO' AND ITEM_STATE IN ('ACTIVE', 'DELETED') THEN 1 ELSE 0 END),
         SUM(CASE WHEN CATEGORY = 'PO' AND ITEM_STATE IN ('ACTIVE', 'DELETED') THEN SIGN_ * COMMIT_LOC ELSE 0 END)
  FROM <REF>.TR_LINE_EXP GROUP BY BUKRS, SUBSTRING(DOC_DATE,1,6), CCY_LOCAL);
-- map: company_code=BUKRS, period=PERIOD, basis=BASIS, currency=CCY, lines=LINES, total=AMOUNT

-- po_counts: PO headers (distinct POs) and PO lines per company for the selected population (PO category, ACTIVE and DELETED lines).
CREATE VIEW <REF>.CTL_PO_COUNTS AS (
  SELECT BUKRS, COUNT(DISTINCT EBELN) AS H, COUNT(*) AS L
  FROM <REF>.TR_LINE_EXP WHERE CATEGORY = 'PO' AND ITEM_STATE IN ('ACTIVE', 'DELETED') GROUP BY BUKRS);
-- map: company_code=BUKRS, po_headers=H, po_lines=L

-- people_orders: order headers (standard POs) per company, month and document currency, and the stored value of their
-- lines not marked for deletion, straight from the source. Not from TR_LINE_EXP: People counts every order created
-- (B11), also one whose lines are all held, blocked, unreleased, left out by the ledger, or absent. The run keeps the
-- months of the load's year, adds the currencies for the order count and shifts the value by the currency's places.
-- Orders with no currency come through as their own row (blank CURRENCY). The build leaves them out (owner decision D4,
-- docs/blank-source-values.md) and the run checks their number against that row; their value is not used.
-- A table, not a view: the source copy is dropped later. It keeps the day of the copy and the day it was made apart.
-- Scope rule: an order with a blank company code is left out. The load reads orders company by company (T001), so it can
-- never hold one. In the FY2025 copy this leaves out 1 order (found 2026-12-23); every company is still matched exactly.
-- Count them before creating the table, and record the number:
--   SELECT COUNT(DISTINCT EBELN) FROM <SRC>.EKKO
--   WHERE MANDT = '<CLIENT>' AND BSTYP = 'F' AND BEDAT LIKE '<YEAR>%' AND LENGTH(TRIM(BUKRS)) = 0;
CREATE COLUMN TABLE <REF>.CTL_PEOPLE_ORDERS AS (
  SELECT k.BUKRS, SUBSTRING(k.BEDAT,1,6) AS PERIOD, COALESCE(k.WAERS,'') AS CURRENCY, COUNT(DISTINCT k.EBELN) AS H,
         COALESCE(SUM(CASE WHEN LENGTH(TRIM(COALESCE(p.LOEKZ,''))) = 0 THEN p.NETWR ELSE 0 END),0) AS AMOUNT,
         TO_DATE('<COPIED>') AS COPIED_FROM_SAP_ON, CURRENT_DATE AS CREATED_ON
  FROM <SRC>.EKKO k LEFT JOIN <SRC>.EKPO p ON p.MANDT = k.MANDT AND p.EBELN = k.EBELN
  WHERE k.MANDT = '<CLIENT>' AND k.BSTYP = 'F' AND LENGTH(TRIM(k.BUKRS)) > 0
  GROUP BY k.BUKRS, SUBSTRING(k.BEDAT,1,6), COALESCE(k.WAERS,''));
-- map people_orders: company_code=BUKRS, period=PERIOD, currency=CURRENCY, po_headers=H, total=AMOUNT

-- allocation_accounts: per company, the EKKN account rows of the selected PO lines and how many of those lines have any
-- (TR_ALLOC, 80-allocation-fiscal-payables.sql: one row per account line; lines with none are the 'UNASSIGNED' rows).
-- A line whose weights add to zero is missing from TR_ALLOC altogether; the app refuses such a line, so a difference shows up as a refusal.
-- The oracle also has company, currency and distribution totals (EXP_ALLOCATION); only the account counts are used here, because the
-- split itself is the app's and the amounts it splits are already checked by the `committed` set.
CREATE VIEW <REF>.CTL_ALLOC AS (
  SELECT BUKRS, SUM(CASE WHEN DISTR = 'UNASSIGNED' THEN 0 ELSE 1 END) AS ROWS_,
         COUNT(DISTINCT CASE WHEN DISTR = 'UNASSIGNED' THEN NULL ELSE EBELN || EBELP END) AS ASSIGNED
  FROM <REF>.TR_ALLOC GROUP BY BUKRS);
-- map: company_code=BUKRS, account_rows=ROWS_, assigned_lines=ASSIGNED

-- lifecycle_statuses: delivery and invoice status per PO line, from the oracle's own status table (EXP_LIFECYCLE), with the
-- states ACTIVE and DELETED added together (the app's default selection) and category PO.
-- WARNING: EXP_LIFECYCLE is a materialized table built from TR_LINE_EXP (50-expected-po-side.sql), not a live view
-- over it. Rebuilding TR_PO_HIST/TR_LEDGER/TR_LINE_EXP does not refresh EXP_LIFECYCLE, and recreating this view
-- over the old table still reads stale statuses after a history-scope change. Rebuild EXP_LIFECYCLE first
-- (oracle-as-control-source.md step 3), then recreate this view (step 6).
CREATE VIEW <REF>.CTL_LIFECYCLE AS (
  SELECT BUKRS, CATEGORY, DIM, STATUS, CCY, SUM(LINES) AS LINES, SUM(NET_SIGNED) AS AMOUNT
  FROM <REF>.EXP_LIFECYCLE WHERE CATEGORY = 'PO' AND ITEM_STATE IN ('ACTIVE', 'DELETED') GROUP BY BUKRS, CATEGORY, DIM, STATUS, CCY);
-- map: company_code=BUKRS, category=CATEGORY, dimension=DIM, status=STATUS, currency=CCY, lines=LINES, total=AMOUNT
-- Note: a deleted line carries its net here (status CANCELLED), not what was consumed.

-- payables_ageing: normal vendor items (blank special G/L indicator) of the year, posted up to <AS_OF> and not
-- cleared by it, straight from the source copy, per company, basis and currency. <AS_OF> is YYYYMMDD, <YEAR> the load's
-- year. A table for one fixed <AS_OF>: drop and create it again for another key date.
-- Not from EXP_PAYABLES_AGEING: that takes open items as they were on the day of the copy, whatever their posting year.
-- A slice whose items are all cleared still gets a row, with 0 items and 0: the app stages it that way (coverage),
-- so a table that left it out would be refused.
-- The factor turns SAP's stored two decimals into the currency's own (TCURX); a currency without a row has two.
CREATE COLUMN TABLE <REF>.CTL_PAYABLES AS (
  WITH v AS (
    SELECT BUKRS, SHKZG, WAERS, WRBTR, DMBTR, AUGDT FROM <SRC>.BSIK
    WHERE MANDT = '<CLIENT>' AND GJAHR = '<YEAR>' AND BUDAT <= '<AS_OF>' AND LENGTH(TRIM(COALESCE(UMSKZ,''))) = 0
    UNION ALL
    SELECT BUKRS, SHKZG, WAERS, WRBTR, DMBTR, AUGDT FROM <SRC>.BSAK
    WHERE MANDT = '<CLIENT>' AND GJAHR = '<YEAR>' AND BUDAT <= '<AS_OF>' AND LENGTH(TRIM(COALESCE(UMSKZ,''))) = 0),
  i AS (
    SELECT v.BUKRS, v.WAERS AS CCY_DOC, t.WAERS AS CCY_LOC,
           CASE WHEN LENGTH(TRIM(COALESCE(v.AUGDT,''))) = 0 OR v.AUGDT = '00000000' OR v.AUGDT > '<AS_OF>' THEN 1 ELSE 0 END AS OPEN_,
           CASE v.SHKZG WHEN 'H' THEN 1 ELSE -1 END AS SIGN_, v.WRBTR, v.DMBTR
    FROM v JOIN <SRC>.T001 t ON t.BUKRS = v.BUKRS AND t.MANDT = '<CLIENT>'),
  x AS (
    SELECT BUKRS, 'DOCUMENT' AS BASIS, CCY_DOC AS CCY, OPEN_, SIGN_ * WRBTR AS AMOUNT FROM i
    UNION ALL
    SELECT BUKRS, 'LOCAL', CCY_LOC, OPEN_, SIGN_ * DMBTR FROM i)
  SELECT x.BUKRS, x.BASIS, x.CCY, SUM(x.OPEN_) AS ITEMS,
         SUM(x.OPEN_ * x.AMOUNT * CASE c.CURRDEC WHEN 0 THEN 100 WHEN 1 THEN 10 WHEN 3 THEN 0.1 WHEN 4 THEN 0.01
                                              WHEN 5 THEN 0.001 WHEN 6 THEN 0.0001 ELSE 1 END) AS AMOUNT,
         TO_DATE('<COPIED>') AS COPIED_FROM_SAP_ON, CURRENT_DATE AS CREATED_ON
  FROM x LEFT JOIN <SRC>.TCURX c ON c.CURRKEY = x.CCY
  GROUP BY x.BUKRS, x.BASIS, x.CCY);
-- map payables_ageing: company_code=BUKRS, basis=BASIS, currency=CCY, lines=ITEMS, total=AMOUNT

-- payables_ageing special G/L: standard SAP special G/L items shown separately, for a manual check against the
-- special_gl_item DataNote (not a run control; they are not part of the normal payable total and not Jones DPC chains).
CREATE VIEW <REF>.CTL_PAYABLES_SPECIAL AS (
  SELECT BUKRS, BASIS, CCY, SUM(ITEMS) AS ITEMS, SUM(AMOUNT) AS AMOUNT
  FROM <REF>.EXP_PAYABLES_AGEING WHERE KIND = 'SPECIAL_GL' GROUP BY BUKRS, BASIS, CCY);

-- Clean-up when the test is over:
-- DROP VIEW <REF>.CTL_NET; DROP VIEW <REF>.CTL_PROGRESS; DROP VIEW <REF>.CTL_OPEN; DROP VIEW <REF>.CTL_COMMITTED; DROP VIEW <REF>.CTL_PO_COUNTS; DROP TABLE <REF>.CTL_PEOPLE_ORDERS; DROP VIEW <REF>.CTL_ALLOC; DROP VIEW <REF>.CTL_LIFECYCLE; DROP TABLE <REF>.CTL_PAYABLES; DROP VIEW <REF>.CTL_PAYABLES_SPECIAL;
