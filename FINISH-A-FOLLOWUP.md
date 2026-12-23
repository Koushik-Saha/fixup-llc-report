# Finish-free-work Batch A — follow-up notes (2026-12-20)

Branch `feat/finish-a`. No push/PR/merge/deploy from this batch.

## Deploy order (important)
Apply `prisma/migrations/20261220140000_invites/migration.sql` BEFORE/WITH
the code deploy (additive, `IF NOT EXISTS`, re-runnable): it adds
`companies.status`/`deleted_at` (existing rows → `Active`) and the `invites`
table. New code selects these via Prisma (auth, invites, export, delete), so
new code against an unmigrated DB will error. Same baseline caveat as the
store-timezone migration: baseline before `prisma migrate deploy`, or apply
the SQL directly (`psql` / `prisma db execute`). `prisma generate` runs in
the existing build script.

## What shipped
1. **Onboarding wizard** `/admin/onboarding`: company basics (new
   `PATCH /api/user/company`, Admin-only) → first store → invite staff.
   Registration no longer creates the placeholder "Main Location / Update Me /
   00000" store (or the invalid category `description` field, or a null
   subdomain); existing placeholder stores are edited in place by the wizard.
   Store create/update now accept a validated `timezone`.
2. **CSV import** `/admin/import` + `POST /api/admin/import` (Admin-only,
   company-scoped, rate-limited, 512 KB / 500-row caps): stores and staff,
   preview with per-row errors + duplicate detection, template download
   (`GET /api/admin/import/template`). Staff rows become email invites — no
   passwords in CSV.
3. **Invite-by-email**: `Invite` model (SHA-256 token hash only, 7-day
   expiry, company/role/optional store/invitedBy/status), Admin/Manager
   create with role ceiling (Manager = Staff-only, own stores; Admin cannot
   invite Admin), list/revoke UI `/admin/invites`, public accept page
   `/invite/accept` + rate-limited API (password ≥ 12, single-use claim in a
   transaction). Re-inviting revokes the previous pending invite. Email via
   `sendInviteEmail` in `src/lib/email.ts`; if Resend is unconfigured the
   invite is still created and the UI says the email could not be sent
   (re-invite after fixing email settings). Raw tokens are never returned
   by any API or written to logs.
4. **Legal pages** `/privacy`, `/terms`, `/dpa` — plain text, no
   "accountant-ready" claims; linked from login, register, invite-accept.
   Operator contact is described generically (support channel on the
   account) — add a real support email before public launch.
5. **Data export + delete company** `/admin/settings/data`:
   `GET /api/admin/company/export?format=json|reports-csv` (Admin-only,
   company-scoped, no password_hash/tax_id/TOTP/reset secrets; audit-logged)
   and `DELETE /api/admin/company` (Admin-only, typed exact company name,
   soft delete + pending invites revoked + audit log). Login/session
   enforcement IS implemented in `src/lib/auth.ts` (authorize + JWT re-sync;
   SuperAdmin exempt). No self-service undo; restore is a DB operation.
   Retention/purge after soft delete is a policy/ops job, not automated here.
6. **QuickBooks CSV** `GET /api/admin/exports/quickbooks?from&to`
   (Admin-only, company-scoped, ≤366 days): journal-style
   Date/Account/Debit/Credit/Memo/Name, balanced per report (cash net of
   expenses/payouts, card clearing, expenses, payouts vs sales revenue) plus
   approved store expenses; formula-escaped; audit-logged. UI on the Data &
   Exports page with the mapping/verify caveat.

## Tests / checks
- `npx tsx tests/finish-a/finish-a.test.ts` — CSV parse/validation/dedupe,
  role ceiling, invite token hash/expiry, QB balance/date/escaping. Passes.
  Existing security + trust tests still pass.
- ESLint clean on all new files; pre-existing `any` errors remain in touched
  legacy files (`auth.ts`, `admin/stores/*`, `register/page.tsx`).
- `npx tsc --noEmit`: 153 errors repo-wide (baseline 158 in UI-TRUST notes),
  all from the Prisma client not being generated in this worktree; no errors
  in Batch A files. Re-run `prisma generate && tsc --noEmit` where engines
  are available before merging.
- Not exercised against a live DB (no DATABASE_URL here): invite accept,
  import commit, export, and delete flows need a staging smoke test after
  the migration is applied.
