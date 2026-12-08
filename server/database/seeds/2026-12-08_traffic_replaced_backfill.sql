-- 2026-12-08_traffic_replaced_backfill.sql
-- One-off for the day the Traffic Source Cost table changes over to "Replaced is typed,
-- Final Count follows" (Final Count = Answered − Replaced), as Client Billing works.
--
-- Until that change the sheet and the Complete Report never read a campaign record's stored
-- `replacement` (PDSO apart): they showed Answered − Final Count instead. They now show the
-- stored figure. The sheet has been saving that same number into the column all along, so
-- most rows already agree; this brings the rest (rows older than the auto-fill, or keyed in
-- by a seed) into line, so no past day's Replaced changes on screen. PDSO was always typed
-- and is left alone. Counts and bills are not touched — `total_bill` comes from `counted`.
--
-- Run it ONCE, with the deploy. It is not safe to re-run later: from then on a Final Count
-- typed over on purpose is a real entry, and this would rewrite its Replaced to match.
--
-- To see what it will change first:
--   SELECT record_date, source, answered, replacement, counted
--   FROM call_records
--   WHERE record_type = 'campaign' AND upper(btrim(COALESCE(source, ''))) <> 'PDSO'
--     AND replacement <> GREATEST(0, answered - counted)
--   ORDER BY record_date;

UPDATE call_records
SET replacement = GREATEST(0, answered - counted)
WHERE record_type = 'campaign'
  AND upper(btrim(COALESCE(source, ''))) <> 'PDSO'
  AND replacement <> GREATEST(0, answered - counted);
