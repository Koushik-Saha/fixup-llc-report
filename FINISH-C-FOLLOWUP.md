# Finish-free-work Batch C — follow-up notes (2026-12-20)

Branch `feat/finish-c` on top of the P0 + UI/trust + email-fallback
integration. Local commit only; no push/PR/merge/deploy from this batch.

## 1. Owner 9 PM email digest — `GET /api/cron/owner-digest`

- Auth matches the existing cron routes and **fails closed**: without
  `CRON_SECRET` set, every request is `401`; otherwise
  `Authorization: Bearer <CRON_SECRET>` is required.
- Designed for an **hourly** host cron; the endpoint decides per company
  whether a digest is due: at least one active store's store-local time has
  passed its `report_cutoff_time` (default 21:00) + `report_grace_minutes`.
  Catch-up until 06:00 store-local next morning sends yesterday's digest if
  the evening runs were missed. Closed days never produce a digest.
- One email per company to its active **Admin** users (via `src/lib/email.ts`
  `sendOwnerDigest`): per-store gross today (cash + card, integer cents),
  Reported / Missing / Pending / Closed per store (Pending = before that
  store's cutoff + grace, never alarmed early), open+investigating anomaly
  count excluding snoozed, dashboard + anomalies links.
- Dedupe: `SystemLog` row `OWNER_DIGEST_SENT` / entity `Company`, details
  contains `owner-digest:<companyId>:<digestDate>`, written **only after a
  successful send** — a failed send (e.g. Resend down) retries next hour.
  No-admin companies get no dedupe row, so adding an admin later that
  evening still sends. Response contains counts/status only, no addresses
  or secrets.
- Host cron line (hourly at :07; secret from an env file, never inline):

  ```
  7 * * * * . /path/to/fixup.env && curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://YOUR_HOST/api/cron/owner-digest
  ```

  Requires `CRON_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`/`SMTP_FROM_EMAIL`,
  and `NEXTAUTH_URL` (for links) in the app environment. **Owner click:**
  add this cron line on the host after deploy; nothing sends until then.

## 2. Anomaly snooze

- Migration `prisma/migrations/20261220142000_anomaly_snooze/` — additive
  `snoozed_until TIMESTAMP(3)`, `snoozed_by TEXT`, index
  `(status, snoozed_until)`. Existing rows = not snoozed. **Apply before/with
  the code deploy** (the anomalies API filters these columns); same
  baseline caveat as the store-timezone migration (repo had no migrations
  history — baseline before `prisma migrate deploy`, or apply the SQL
  directly).
- `PATCH /api/admin/anomalies/[id]` `{ snooze_days: 1 | 7 }` snoozes,
  `{ snooze_days: null }` / `{ unsnooze: true }` unsnoozes; status unchanged
  so it resurfaces automatically. Resolving/dismissing clears the snooze.
  Company-scoped, Managers limited to their stores (previously PATCH had no
  manager store check), audited (`ANOMALY_SNOOZE` / `ANOMALY_UNSNOOZE` /
  `UPDATE_ANOMALY_STATUS`) in the same transaction.
- `GET /api/admin/anomalies?snoozed=exclude|only|include` (default
  `exclude`), plus `?severity=` and server-side store/day `groups` over the
  full filtered set (5,000-row scan cap, `groupsTruncated` flag).
- UI: Snooze 1d/7d + Unsnooze buttons, snoozed-until badge, snoozed filter;
  grouping now server-side (page-scoped fallback kept).

## 3. Store timezone / cutoff settings

- Edit-store page gains a "Reporting Clock" section: IANA timezone (with
  common-zone suggestions), report cutoff time, grace minutes.
- `PUT /api/admin/stores/[id]` and `POST /api/admin/stores` accept
  `timezone` / `report_cutoff_time` / `report_grace_minutes`, validated by
  `src/lib/store-settings.ts` (`isValidTimezone`, HH:MM 00:00–23:59, grace
  integer 0–720); invalid → `400`, never silently defaulted. Company-scoped
  as before; audit log carries before/after time settings.

## 4. Hard-coded timezone sweep

- `America/Los_Angeles` occurrences in `src/`: **29 → 2** (the
  `DEFAULT_TIMEZONE` definition in `src/lib/time.ts`, and the user-facing
  common-timezone option list on the edit-store page).
- API routes: `admin/expenses`, `admin/schedule`, `admin/work-hours/[userId]`
  now use date-only UTC bounds for `@db.Date` columns (the old tz-timestamp
  bounds could shift a day); `admin/logs` uses `DEFAULT_TIMEZONE`;
  `admin/notifications` and `cron/daily-reminders` evaluate today/yesterday
  and Missing **per store timezone + cutoff/grace** (notifications no longer
  alarm before cutoff); `staff/dashboard`, `staff/monthly-report`,
  `staff/reports`, `staff/reports/[id]` use the staff member's store
  timezone (dashboard/monthly responses now include `timezone`). Staff
  current-month checks compare the date-only report month, unshifted.
- 18 page files import `DEFAULT_TIMEZONE` from `lib/time` instead of a
  hard-coded string. Client pages still render company-default dates where
  the API payload carries no per-store timezone — server-side dates are
  authoritative.

## 5. CI, xlsx, NextAuth

- `.github/workflows/ci.yml`: `npm ci`, `prisma generate` (dummy
  `DATABASE_URL`), lint, the three tsx test suites, `next build` — dummy
  env only, no secrets. Not run here (no GitHub push from this batch);
  first CI run after push is the proof.
- **xlsx:** the npm `xlsx` dependency is **unused in code** (inventory
  import loads SheetJS 0.20.3 from the SheetJS CDN in the browser). This
  batch adds a dependency-free **CSV import** path (same column mapping,
  category from file name) so Excel parsing is no longer required, pins the
  npm package exactly (`0.18.5`, no `^`) so it cannot float, and keeps the
  CDN parser pinned at 0.20.3 for `.xlsx`/`.xls`. Recommended follow-up
  (owner decision): drop the npm `xlsx` dependency and the CDN script
  entirely once CSV import is proven in use, or vendor a maintained parser.
  Until then the CDN script is a third-party script on an admin page —
  treat that as the known residual risk.
- **NextAuth v4** (`next-auth@4.24.13`): left as-is, no auth migration in
  this batch. A v5/Auth.js migration changes session/config shape across
  every route and needs its own scoped batch with login regression tests.

## 6. Loading skeletons, pagination, overflow

- New `loading.tsx` skeletons (24): admin reports, anomalies, stores,
  users, expenses, inventory, analytics, monthly-report, reconciliation,
  payroll, todays-reports, logs, work-hours, schedule, categories,
  notifications, sales, time-logs, error-logs; staff reports,
  monthly-report, schedule; super-admin companies, users. (Dashboard and
  staff home already had them.)
- Pagination/bounds: shared `src/lib/pagination.ts` clamping applied to
  anomalies, logs, error-logs, time-logs (now paginated, default 200/max
  500), inventory (opt-in `?page=&limit=`, else 1,000-row cap + pagination
  meta), expenses (1,000-row caps per source + opt-in page/limit);
  limit/page clamped in admin reports, category reports, staff reports;
  stores/users/categories capped at 500. Response shapes unchanged except
  additive `pagination`/`groups` fields.
- Overflow-x wrappers: sales page tables (the only main tables without
  one), inventory import-preview table, settlement modal table. All other
  main tables already had `overflow-x-auto`.

## Tests

- `npx tsx tests/finish-c/finish-c.test.ts` — digest due logic (cutoff,
  grace, catch-up, closed day, NY vs LA, company plan), snooze
  parse/until/filter/grouping, timezone/cutoff/grace validation, pagination
  clamping. **Passes.** Trust + security suites still pass.
- ESLint on changed files and `tsc` results are in the batch report
  (Prisma client is not generated in this worktree, so full `tsc` has
  pre-existing errors; CI generates the client first).

## Deploy checklist (owner)

1. Apply migrations `20261220130000_store_timezone_cutoff` (if not yet) and
   `20261220142000_anomaly_snooze` before/with deploy.
2. Set `CRON_SECRET` (cron endpoints fail closed without it) and add the
   hourly owner-digest cron line above.
3. Verify: digest arrives after 21:00+grace store-local, once per company
   per day; snoozed anomaly disappears and resurfaces; store timezone edit
   changes that store's Pending/Missing timing.
