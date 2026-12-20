# UI / TRUST batch — follow-up notes (2026-12-20)

Branch `fix/ui-trust`, PR target `staging/p0-merge`. API/lib/schema side only;
page UI is owned by the parallel UI agent. No merge/deploy from this batch.

## One source of truth (`src/lib/metrics.ts`, echoed as `definitions` in API responses)

- **Active store** = `status = 'Active'` + actor's company. Inactive stores are
  now excluded from Dashboard, Analytics, Analytics/Stores, Reconciliation,
  and Monthly Report (previously Analytics included inactive stores → 12 vs
  Dashboard 11; Reconciliation had no status filter → 13). Monthly Report for
  an inactive store returns `404 Store not found or inactive`; creating a
  report for an inactive store is likewise rejected. Historical reports of a
  since-deactivated store no longer appear in any rollup — if owners need
  closed-store history, add an explicit `includeInactive` admin option rather
  than loosening the default.
- **Gross revenue** = `cash_amount + card_amount`, everywhere. The stored
  `total_amount` column is **not trusted**: admin-created rows store gross,
  staff-edited rows store net-of-expenses (`staff/reports/[id]` PUT computes
  `total = netCash + card`). All touched APIs recompute gross; legacy fields
  (`monthRevenue`, `totalSales`, `totalAmount`, `totalRevenue`, …) now carry
  gross values, with labelled aliases alongside (`grossRevenue`,
  `monthGrossRevenue`, `todayGrossRevenue`, …).
- **Net cash** = gross cash − report expenses − report payouts − approved
  cash-paid admin expenses. Legacy `todayCash`/`monthCash`/`totalCash`
  (monthly) are net cash; aliases `todayNetCash`/`monthNetCash`/`netCash`
  added, plus `grossCash`. **Net total** = net cash + card (`todayTotal`).
- **Total expenses** (monthly) = report expenses + payouts + approved admin
  expenses (payouts were previously omitted); breakdown fields
  `staffExpenses`/`payouts`/`adminExpenses` added.
- Analytics `grossProfit`/`netProfit` keep their names but are profit *after*
  petty-cash/store expenses (and payroll); aliases
  `operatingProfitBeforePayroll`/`netProfitAfterPayroll` added.
- **Date boundaries**: Analytics previously compared `@db.Date` report dates
  against local *timestamps*, dropping the first day of the window — with the
  inactive-store leak, that was the ~$296 Dashboard-vs-Analytics difference.
  All touched APIs now use date-only UTC calendar boundaries, inclusive both
  ends. Analytics range semantics unchanged nominally (`1m` = same date last
  month → today, inclusive); custom ranges are validated (`400` on bad dates
  or start > end) and clamped to today.

## Per-store timezone / cutoff (`src/lib/time.ts`, schema + migration)

- New `Store` columns: `timezone` (default `America/Los_Angeles`),
  `report_cutoff_time` (default `21:00`), `report_grace_minutes` (default
  `60`). Migration: `prisma/migrations/20261220130000_store_timezone_cutoff/`
  (additive, `IF NOT EXISTS`, existing rows get the old hard-coded behaviour).
- **Deploy order matters**: apply the migration before/with the code deploy —
  the dashboard selects the new columns via Prisma, so new code against an
  unmigrated DB will error. This repo previously had **no migrations history**
  (schema via `db push`): baseline before using `prisma migrate deploy` in
  prod, or apply the SQL file directly (`psql` / `prisma db execute`).
  `prisma generate` runs in the existing build script.
- Dashboard `todayStatus`/`missingToday`: each store's "today" is its own
  timezone date; status is `Pending` before cutoff+grace, `Missing` only
  at/after it, `Closed` on closed days (never counted). `kpi.pendingToday`
  added; `missingToday` now counts only due stores (fixes the 3 PM alarm).
  Per-store `timezone`/`report_cutoff_time`/`report_grace_minutes` are in the
  response for UI labels. Company-level windows (week/month/trend/calendar)
  still use the default timezone calendar; the 14-day calendar's today row
  treats not-yet-due stores as `pending`, not `missing`.
- Monthly Report uses the store's timezone for month boundaries/today, and
  today shows `Pending` until due. Analytics/Stores `missingDays`/
  `reliabilityScore` now count **open days only** (`expectedDays` added) and
  never future days.

## Money (`src/lib/money.ts`)

`toCents`/`fromCents`/`roundCents`/`parseMoney`/`sumMoney`/`formatMoney`/
`formatCents`. Decimal-safe string parsing, half-away-from-zero; float
artifacts clean up (`57.869998…` → `$57.87`). All touched APIs aggregate in
integer cents and return cent-rounded numbers. Report create/edit reject
negative/non-numeric amounts with `400`.

## Month validation (`parseMonth` in `src/lib/time.ts`)

Reconciliation, Monthly Report, and Analytics/Stores: `?month=` must be
`YYYY-MM`, month 01–12, not after the current month (store/default timezone)
— otherwise `400`. `2026-13` no longer rolls into Jan 2027 and future days
are never counted missing. Missing month defaults to the current month.

## Verified-report edits (`PATCH /api/admin/reports/[id]`)

- Amount edits to a **Verified** report, and status changes away from
  Verified, require **`edit_reason`** in the JSON body (`editReason`/`reason`
  also accepted). Missing reason → `400 { code: 'EDIT_REASON_REQUIRED' }`.
  **UI must send this field** (prompt when editing a Verified report).
- **Period lock**: amount edits to reports from before the current month
  (store timezone) are locked. Managers get `403 { code: 'PERIOD_LOCKED' }`;
  Admins may override only with an `edit_reason`. (SuperAdmin is not an
  allowed role on this route — unchanged.) Status-only verify /
  correction-request on an unverified old report stays open, so late
  verification and the staff correction flow (staff: current month only,
  untouched) keep working.
- **Audit**: before/after per field + `edit_reason`, `was_verified`,
  `period_locked`, `period_lock_override` written to both `EditLog` and
  `SystemLog` in the same transaction — including status-only changes, which
  previously logged only the new status.

## Remaining / not in this batch

- Hard-coded `America/Los_Angeles` remains in 18 page files (UI agent) and in
  API routes outside this batch's scope: `admin/expenses`, `admin/logs`,
  `admin/notifications`, `admin/schedule`, `admin/work-hours/[userId]`,
  `cron/daily-reminders`, `staff/dashboard`, `staff/monthly-report`,
  `staff/reports`, `staff/reports/[id]`. Migrate these to `lib/time`
  (`DEFAULT_TIMEZONE` / `storeTimezone(store)`) in a follow-up; staff routes
  should use their store's timezone.
- Staff report create/edit (`staff/reports`, `staff/reports/[id]`) still
  stores net-of-expenses `total_amount` and accepts unvalidated amounts.
  Rollups no longer read the column, but fix the writers (gross total +
  `parseMoney`) so the column can be trusted again / backfilled.
- `DELETE /api/admin/reports/[id]` (Admin-only soft delete) has no
  verified/period-lock guard or reason requirement yet.
- Bulk-verify (`admin/reports/bulk-verify`) untouched; consider period-lock
  awareness there.
- Store settings UI/API to edit `timezone`/`report_cutoff_time`/
  `report_grace_minutes` per store does not exist yet (defaults apply);
  validate timezone with `isValidTimezone` when adding it.
- Category reports are not part of the revenue definitions above.

## Tests

- `npx tsx tests/trust/trust.test.ts` — money, revenue definitions,
  active-store, timezone/cutoff/grace (incl. closed days, post-midnight
  deadline, NY vs LA), month parsing. **Passes.**
- `npx tsx tests/security/company-scope.test.ts` — still passes.
- ESLint clean on all files changed in this batch except pre-existing
  `any`/unused warnings in `admin/reports/*` (not introduced here).
- `npx tsc --noEmit` cannot pass in this worktree: the Prisma client is not
  generated (`node_modules/.prisma` absent) and `prisma generate`/`validate`
  fail here on engine-download network errors (ECONNRESET). 158 errors
  repo-wide including untouched files — pre-existing. Lib + trust tests
  typecheck clean standalone (`tsc --strict`). Re-run `prisma generate &&
  tsc --noEmit` where the engines are available before merging.
