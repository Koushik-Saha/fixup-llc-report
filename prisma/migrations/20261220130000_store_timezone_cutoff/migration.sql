-- Per-store timezone + report cutoff/grace (TRUST batch, 2026-12-20).
-- Additive only: existing rows get the previous hard-coded behaviour
-- (America/Los_Angeles, 21:00 cutoff, 60-minute grace), so this is safe to
-- apply before/with the code deploy. It MUST be applied before the new code
-- serves traffic: the dashboard selects these columns via Prisma.
--
-- NOTE: this repo previously had no prisma/migrations history (schema was
-- managed with `prisma db push`). Before using `prisma migrate deploy` in
-- production, baseline the existing schema first (see UI-TRUST-FOLLOWUP.md);
-- alternatively apply this file directly with psql / `prisma db execute`.

ALTER TABLE "stores"
    ADD COLUMN IF NOT EXISTS "timezone" TEXT NOT NULL DEFAULT 'America/Los_Angeles',
    ADD COLUMN IF NOT EXISTS "report_cutoff_time" TEXT NOT NULL DEFAULT '21:00',
    ADD COLUMN IF NOT EXISTS "report_grace_minutes" INTEGER NOT NULL DEFAULT 60;
