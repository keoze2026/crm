-- 036_pnl_days.sql
-- The P&L Sheet page: the month's profit and loss, one line per day.
--
--   DATE · CASE IN · CASE OUT · D COUNT · PPM          (the team's Excel sheet)
--   DATE · TRAFFIC SOURCE LEADS · CLIENT LEADS · DIFFERENCE · PROFIT   (the page)
--
-- CASE IN is the traffic sources' final count for the day, CASE OUT the clients' final
-- count, D COUNT the difference (never stored) and PPM the day's profit. The page works
-- all three out from the AHT Daily Billing records (call_records) wherever a day has any.
--
-- This table holds only what somebody TYPED: a figure for a day that has no billing
-- records (the months before the records were kept), or one typed over the automatic
-- figure. Each column stands alone and NULL means "not typed, use the automatic figure",
-- so typing over one cell of a day leaves the other two automatic. A row whose three
-- figures are all NULL is deleted by the API rather than kept.
--
-- PPM may be negative (a day that lost money); the counts may not.
--
-- Standalone: the retention job (database/cleanup.php) never touches it, so typed
-- history is kept indefinitely.
--
-- Without it, /api/pnl 500s with: relation "pnl_days" does not exist.
--
-- Safe to run multiple times.

CREATE TABLE IF NOT EXISTS pnl_days (
    day        DATE           PRIMARY KEY,
    case_in    INTEGER        CHECK (case_in  IS NULL OR case_in  >= 0),
    case_out   INTEGER        CHECK (case_out IS NULL OR case_out >= 0),
    ppm        NUMERIC(14, 2),
    created_at TIMESTAMPTZ    NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ    NOT NULL DEFAULT now()
);
