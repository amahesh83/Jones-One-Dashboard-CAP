-- 00-ref-tables.sql  (read-only on <SRC>; writes only to <REF>)
-- <SRC> = pilot schema holding the FY2025 QAS copy (JOD_PILOT). <REF> = private oracle schema (JOD_TESTREF).
-- Placeholders are replaced by hand before running. No client numbers, hosts or credentials belong in this file.

-- Currency decimals. SAP stores every amount with 2 decimals; external = internal * 10^(2 - CURRDEC).
-- A currency missing from TCURX has 2 decimals (FACT 1).
CREATE TABLE <REF>.TR_CURR AS (
  SELECT CURRKEY, CURRDEC, POWER(10, 2 - CURRDEC) AS FACT FROM <SRC>.TCURX);

-- Local currency per company code.
CREATE TABLE <REF>.TR_CO AS (
  SELECT BUKRS, WAERS AS LOCAL_CCY FROM <SRC>.T001 WHERE MANDT = '<CLIENT>');

-- Exchange-rate factors, rate type M. TCURF.GDATU is the inverted date: valid-from = 99999999 - GDATU.
CREATE TABLE <REF>.TR_TCURF AS (
  SELECT FCURR, TCURR, TO_NVARCHAR(99999999 - TO_INTEGER(GDATU)) AS VALID_FROM, FFACT, TFACT
  FROM <SRC>.TCURF WHERE MANDT = '<CLIENT>' AND KURST = 'M');
