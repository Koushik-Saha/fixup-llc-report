-- Report payment methods (Batch B, 2026-12-20).
-- Additive only: every new column has a default (0 / NULL), so existing rows
-- and old clients that omit the fields keep working unchanged. Gross revenue
-- is now cash + card + digital payments (zelle/venmo/cashapp/apple_pay);
-- refunds, tax_collected and tips are recorded separately and are NOT in
-- gross; cash_float / cash_denominations are drawer-counting aids.
-- See src/lib/report-payments.ts and src/lib/metrics.ts.
--
-- Deploy order matters (same as 20261220130000_store_timezone_cutoff): apply
-- this migration before/with the code deploy — Prisma selects the new
-- columns, so new code against an unmigrated DB will error. This repo
-- previously had no migrations history (schema via `db push`): baseline
-- before using `prisma migrate deploy` in prod, or apply this SQL directly
-- (psql / `prisma db execute`). Rollback is dropping these columns; no
-- existing column is altered.

ALTER TABLE "daily_reports"
    ADD COLUMN IF NOT EXISTS "refunds" DECIMAL(10,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "tax_collected" DECIMAL(10,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "tips" DECIMAL(10,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "zelle_amount" DECIMAL(10,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "venmo_amount" DECIMAL(10,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "cashapp_amount" DECIMAL(10,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "apple_pay_amount" DECIMAL(10,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "cash_float" DECIMAL(10,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "cash_denominations" JSONB;
