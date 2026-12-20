-- Invite-by-email + company soft-delete (finish-free-work Batch A, 2026-12-20).
-- Additive only, IF NOT EXISTS throughout, safe to re-run. Existing companies
-- get status 'Active', so no live user is affected.
--
-- Deploy order: apply BEFORE/WITH the code deploy. The new code selects
-- companies.status/deleted_at (auth, export, delete) and the invites table,
-- so new code against an unmigrated DB will error. As with the store-timezone
-- migration, this repo previously had no migrations history (schema via
-- `prisma db push`): baseline before `prisma migrate deploy` in prod, or
-- apply this file directly (psql / `prisma db execute`).

ALTER TABLE "companies"
    ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'Active',
    ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "invites" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "role" TEXT NOT NULL DEFAULT 'Staff',
    "store_id" TEXT,
    "token_hash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Pending',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "invited_by_id" TEXT NOT NULL,
    "accepted_by_id" TEXT,
    "accepted_at" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "invites_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "invites_token_hash_key" ON "invites"("token_hash");
CREATE INDEX IF NOT EXISTS "invites_company_id_status_idx" ON "invites"("company_id", "status");
CREATE INDEX IF NOT EXISTS "invites_email_idx" ON "invites"("email");

DO $$ BEGIN
    ALTER TABLE "invites" ADD CONSTRAINT "invites_company_id_fkey"
        FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "invites" ADD CONSTRAINT "invites_store_id_fkey"
        FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "invites" ADD CONSTRAINT "invites_invited_by_id_fkey"
        FOREIGN KEY ("invited_by_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "invites" ADD CONSTRAINT "invites_accepted_by_id_fkey"
        FOREIGN KEY ("accepted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
