-- Fatia 1b: recurring operating result excludes financial and "other" expenses.
-- Idempotent data migration for databases seeded before this formula decision.
UPDATE managerial_categories
SET affects_operating_result = FALSE
WHERE code IN (
  'DESP_FIN',
  'DESP_FIN_TAR',
  'DESP_OUT',
  'DESP_OUT_UNI',
  'DESP_OUT_REM',
  'DESP_OUT_EVT',
  'DESP_OUT_OUT'
);