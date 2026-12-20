# P0 follow-up — owner clicks (not done by agent)
1. Make GitHub repo Koushik-Saha/fixup-llc-report PRIVATE.
2. Rotate passwords for every account that ever used a hardcoded seed password (see PR description list). Force reset; enable 2FA for Admin/SuperAdmin.
3. Purge secrets from git history (git filter-repo / BFG) then force-push; old clones still contain them — rotation in step 2 is the real fix.
4. Set SEED_PASSWORD env var (min 12 chars) wherever seeds run; set CRON_SECRET in production env (cron now fails closed without it).
5. Review + merge PR, deploy, then verify: cross-company user/payroll/analytics access denied, impersonation requires reason and blocks Admin targets, cron without secret returns 401.
6. Existing full tax_ids in DB: run a one-off update to keep last 4 only after confirming payroll needs.
