-- 90-cleanup.sql: drop the helper views created by 10-invoiced.sql and 20-paid.sql (they hold no data).
DROP VIEW JOD_PILOT.RC_PAID_EVT;
DROP VIEW JOD_PILOT.RC_INV;
DROP VIEW JOD_PILOT.RC_FACT;
