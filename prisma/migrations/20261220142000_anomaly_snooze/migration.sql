-- Anomaly snooze (Batch C, 2026-12-20). Additive only: existing rows get
-- NULL snoozed_until/snoozed_by = not snoozed, so this is safe to apply
-- before/with the code deploy. It MUST be applied before the new code
-- serves traffic: the anomalies API selects/filters these columns.
--
-- NOTE: this repo previously had no prisma/migrations history (schema was
-- managed with `prisma db push`). Before using `prisma migrate deploy` in
-- production, baseline the existing schema first (see UI-TRUST-FOLLOWUP.md);
-- alternatively apply this file directly with psql / `prisma db execute`.

ALTER TABLE "anomalies"
    ADD COLUMN IF NOT EXISTS "snoozed_until" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "snoozed_by" TEXT;

CREATE INDEX IF NOT EXISTS "anomalies_status_snoozed_until_idx"
    ON "anomalies" ("status", "snoozed_until");
