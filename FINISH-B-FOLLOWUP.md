# Batch B — finish-free-work follow-up (2026-12-20)

Branch `feat/finish-b`. Local commit only; no push/PR/merge/deploy.

## Gross-revenue decision (read this first)

**Gross revenue = cash + card + digital payments** (`zelle_amount` +
`venmo_amount` + `cashapp_amount` + `apple_pay_amount`), in `lib/metrics`
(`grossRevenueCents`, `summarizeReports`, `METRIC_DEFINITIONS`) and in the
stored `total_amount` written by every report writer. Digital sales are
revenue like cash/card; excluding them would make gross drop the moment
staff stop lumping Zelle into cash. **Refunds, `tax_collected` and `tips`
are recorded and reported separately and are NOT in gross** (money returned
/ held for the state / owed to staff). `cash_float` (starting drawer float)
and `cash_denominations` (physical count) are counting aids, not revenue.
Net cash is unchanged (cash − expenses − payouts − approved cash admin
expenses); net total = net cash + card + digital.

Rollups updated to select the digital fields (otherwise gross would
silently drop them): admin dashboard (incl. groupBy store/submitter sums),
analytics, analytics/stores, monthly report, reconciliation, staff
dashboard/monthly/reports, anomaly engine, monthly PDF/CSV export, and the
admin monthly / admin reports / staff reports tables. New labelled fields
(`todayDigital`, `monthDigital`, `totalDigital`, refunds/tax/tips totals,
per-row `digital_amount`) are additive; legacy field names keep their
meanings. **Live-user impact:** numbers only change for reports that
actually record digital payments (previously impossible); historical
reports have digital = 0, so existing totals do not move.

## Schema / migration

`DailyReport` gains `refunds`, `tax_collected`, `tips`, `zelle_amount`,
`venmo_amount`, `cashapp_amount`, `apple_pay_amount`, `cash_float`
(Decimal(10,2) default 0) and `cash_denominations` (Json, nullable:
`{ "100": n, "50": n, "20": n, "10": n, "5": n, "1": n, "coins": dollars }`,
bills are counts, coins is an amount). Migration
`prisma/migrations/20261220141000_report_payment_methods/` is additive
`IF NOT EXISTS` only. **Deploy order: apply the migration before/with the
code** (Prisma selects the new columns), same caveat as the timezone
migration — baseline first if using `prisma migrate deploy`, or apply the
SQL directly. Rollback = drop the new columns.

## Writers (staff + admin create/edit)

All four writers validate via `lib/report-payments` (`parseCoreAmounts` +
`parseReportPayments`, integer cents via `parseMoney`, non-negative, 400 on
bad input) and store gross `total_amount`. Omitted payment fields default
to 0 on create and **preserve existing values on edit**, so old clients
keep working and can't zero fields they don't know. Sale items and
inventory usage are validated (positive integer quantities, non-negative
prices) and inventory items must belong to the report's store (previously
any item id could be decremented). Admin PATCH assignees must be active
users in the actor's company. Staff create/edit now check store
active + company and use the store's timezone for today/yesterday and the
current-month edit window; staff report GET is company-scoped for every
role. Staff edit now actually applies `sale_items` (the form always sent
them; the API ignored them). Also fixed a pre-existing bug: admin report
create referenced an undefined `netCash` (would 500 on every admin-created
report once reached). Daily-summary email "Total Calculated Deposit" is
now net cash + card + digital.

## DELETE + bulk-verify guards

- `DELETE /api/admin/reports/[id]`: deleting a **Verified** report or any
  report from **before the current month** (store timezone) requires a
  reason (`delete_reason`/`edit_reason`/`reason` in JSON body, `?reason=`,
  or `x-delete-reason` header) → otherwise `400 DELETE_REASON_REQUIRED`.
  Reason + `was_verified`/`period_locked` go into the SystemLog audit.
  Current-month unverified deletes are unchanged. Admin reports UI prompts
  for the reason and retries.
- `PATCH /api/admin/reports/bulk-verify`: period-locked reports are
  **skipped, never silently verified**, returned as `skippedLockedIds`.
  An Admin may re-send with `{ confirm_period_locked: true,
  override_reason }` (reason required, audit-logged); Managers get 403 on
  override. Response adds `verifiedIds`, `skippedLockedCount`,
  `skippedOtherCount` (missing/foreign/already-verified are only counted,
  not identified). UI asks before overriding. Single status-only verify of
  an old report via PATCH `[id]` remains open, as before.

## Entry forms + mobile

Shared `src/components/PaymentMethodsFields.tsx` on staff new/edit and
admin new/edit: Digital Payments / Refunds, Tax & Tips / Cash Drawer Count
(float + 100/50/20/10/5/1 bill counters + coins $, counted cash with
variance vs net cash + float). Report detail pages show a non-zero payment
breakdown and label gross correctly. Mobile: `inputMode="decimal"` /
`"numeric"`, ≥52px inputs, sticky bottom submit bar on all four forms.

## Offline PWA queue (basic, honest limits)

Staff entry form queues the JSON payload in localStorage when offline or
on network failure (`src/lib/offline-queue.ts`), shows queued/failed state
with retry/discard, and auto-retries on reconnect (form + `PwaRegister`
flush on load/`online`, single in-flight flush). Service worker bumped to
`fixitup-v2`: navigations network-first with same-page cache fallback (the
entry form opens offline after one online visit), API/non-GET untouched.
Limits: **receipt photos are not queued** (form warns); localStorage is
per-device and clearable, entries cap at 20 and expire after 7 days; no
server idempotency key — a lost-response retry is rejected as a duplicate
and shown as failed for manual discard (never creates a duplicate); 4xx
marks failed, 401/403/5xx/network stay pending. Admin forms are not queued
(online-only, unchanged).

## Tests / verification

- `npx tsx tests/finish-b/finish-b.test.ts` — gross definition, digital
  totals, denomination sum, payment/core/sale-item/inventory validation,
  form-state round-trip, offline queue flush semantics. **Passes.**
- `tests/trust/trust.test.ts` (summary shape updated for digital fields)
  and `tests/security/company-scope.test.ts` still pass.
- ESLint: new files clean; changed legacy files keep their pre-existing
  `any`/unescaped-entity errors (not introduced here).
- `npx tsc --noEmit` still cannot pass in this worktree (Prisma client not
  generated; 171 errors vs 158 pre-existing, all implicit-any cascades
  from the missing client). New libs + tests typecheck clean standalone
  (`tsc --strict`). Re-run `prisma generate && tsc --noEmit` where engines
  are available before merging. No live DB/browser verification was done.
