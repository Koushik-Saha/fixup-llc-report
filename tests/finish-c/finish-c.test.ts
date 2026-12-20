import assert from 'node:assert'
import { digestTargetDate, companyDigestPlan, digestDedupeKey } from '../../src/lib/owner-digest'
import {
    parseSnoozeDays, snoozedUntil, isSnoozed, parseSnoozeFilter,
    snoozeWhere, groupAnomaliesByStoreDay,
} from '../../src/lib/anomaly-snooze'
import { validateStoreTimeSettings } from '../../src/lib/store-settings'
import { clampPagination } from '../../src/lib/pagination'
import { isValidTimezone } from '../../src/lib/time'

// ── owner digest due logic ──────────────────────────────────────────────────
// LA store, default 21:00 cutoff + 60m grace => due from 22:00 local.
// 2026-12-20 is a Sunday; store open all days unless operating_hours says so.
const la = { id: 's1', name: 'LA', timezone: 'America/Los_Angeles', report_cutoff_time: '21:00', report_grace_minutes: 60 }
assert.equal(digestTargetDate(la, new Date('2026-12-21T05:30:00Z')), null) // 21:30 PST, in grace
assert.equal(digestTargetDate(la, new Date('2026-12-21T06:00:00Z')), '2026-12-20') // 22:00 PST exactly
assert.equal(digestTargetDate(la, new Date('2026-12-21T07:07:00Z')), '2026-12-20') // hourly 23:07 PST
// Catch-up: missed evening, 03:07 PST next morning still owes yesterday.
assert.equal(digestTargetDate(la, new Date('2026-12-21T11:07:00Z')), '2026-12-20')
// After 06:00 local the catch-up window closes.
assert.equal(digestTargetDate(la, new Date('2026-12-21T15:07:00Z')), null) // 07:07 PST
// Closed Sunday: no digest for that date.
const closedSun = { ...la, operating_hours: { Sunday: { isOpen: false } } }
assert.equal(digestTargetDate(closedSun, new Date('2026-12-21T06:30:00Z')), null)
// NY store becomes due earlier in absolute time (22:00 EST = 03:00 UTC).
const ny = { id: 's2', name: 'NY', timezone: 'America/New_York', report_cutoff_time: '21:00', report_grace_minutes: 60 }
assert.equal(digestTargetDate(ny, new Date('2026-12-21T03:07:00Z')), '2026-12-20')
assert.equal(digestTargetDate(la, new Date('2026-12-21T03:07:00Z')), null) // 19:07 PST
// Custom cutoff/grace: 20:00 + 0 => due 20:00 local.
const early = { ...la, report_cutoff_time: '20:00', report_grace_minutes: 0 }
assert.equal(digestTargetDate(early, new Date('2026-12-21T04:00:00Z')), '2026-12-20')
// Company plan: due when any store is due; dedupe date = latest due date.
const plan = companyDigestPlan([la, ny], new Date('2026-12-21T03:07:00Z'))
assert.equal(plan.due, true)
assert.equal(plan.digestDate, '2026-12-20')
assert.equal(companyDigestPlan([la], new Date('2026-12-21T03:07:00Z')).due, false)
assert.equal(digestDedupeKey('co1', '2026-12-20'), 'owner-digest:co1:2026-12-20')

// ── anomaly snooze ──────────────────────────────────────────────────────────
assert.equal(parseSnoozeDays(1), 1)
assert.equal(parseSnoozeDays(7), 7)
assert.equal(parseSnoozeDays('7'), 7)
assert.equal(parseSnoozeDays(3), null)
assert.equal(parseSnoozeDays(0), null)
assert.equal(parseSnoozeDays(null), null)
assert.equal(parseSnoozeDays('tomorrow'), null)
const now = new Date('2026-12-20T12:00:00Z')
assert.equal(snoozedUntil(now, 1).toISOString(), '2026-12-21T12:00:00.000Z')
assert.equal(snoozedUntil(now, 7).toISOString(), '2026-12-27T12:00:00.000Z')
assert.equal(isSnoozed({ snoozed_until: snoozedUntil(now, 1) }, now), true)
assert.equal(isSnoozed({ snoozed_until: new Date('2026-12-20T11:59:00Z') }, now), false)
assert.equal(isSnoozed({ snoozed_until: null }, now), false)
assert.equal(isSnoozed({}, now), false)
assert.equal(parseSnoozeFilter(null), 'exclude')
assert.equal(parseSnoozeFilter('only'), 'only')
assert.equal(parseSnoozeFilter('include'), 'include')
assert.equal(parseSnoozeFilter('bogus'), 'exclude')
assert.deepEqual(snoozeWhere('include', now), {})
assert.deepEqual(snoozeWhere('only', now), { snoozed_until: { gt: now } })
assert.deepEqual(snoozeWhere('exclude', now), { OR: [{ snoozed_until: null }, { snoozed_until: { lte: now } }] })

const groups = groupAnomaliesByStoreDay([
    { severity: 'High', status: 'Open', report: { report_date: new Date('2026-12-20T00:00:00Z'), store: { name: 'A' } } },
    { severity: 'Low', status: 'Investigating', report: { report_date: '2026-12-20', store: { name: 'A' } } },
    { severity: 'High', status: 'Open', report: { report_date: '2026-12-19', store: { name: 'B' } } },
    { severity: 'Medium', status: 'Open', createdAt: '2026-12-20T10:00:00Z', report: null },
])
assert.deepEqual(groups[0], { store: 'A', day: '2026-12-20', count: 2, high: 1, open: 1 })
assert.equal(groups.length, 3)
assert.equal(groups.find(g => g.store === 'Unknown Store')?.day, '2026-12-20')

// ── store timezone / cutoff validation ──────────────────────────────────────
assert.equal(isValidTimezone('America/New_York'), true)
assert.equal(isValidTimezone('Not/AZone'), false)
assert.deepEqual(validateStoreTimeSettings({}), { ok: true, value: {} })
assert.deepEqual(
    validateStoreTimeSettings({ timezone: 'America/Chicago', report_cutoff_time: '9:05', report_grace_minutes: '30' }),
    { ok: true, value: { timezone: 'America/Chicago', report_cutoff_time: '09:05', report_grace_minutes: 30 } },
)
assert.equal(validateStoreTimeSettings({ timezone: 'Mars/Olympus' }).ok, false)
assert.equal(validateStoreTimeSettings({ timezone: '' }).ok, false)
assert.equal(validateStoreTimeSettings({ report_cutoff_time: '24:00' }).ok, false)
assert.equal(validateStoreTimeSettings({ report_cutoff_time: '21:60' }).ok, false)
assert.equal(validateStoreTimeSettings({ report_cutoff_time: '9pm' }).ok, false)
assert.equal(validateStoreTimeSettings({ report_grace_minutes: -1 }).ok, false)
assert.equal(validateStoreTimeSettings({ report_grace_minutes: 721 }).ok, false)
assert.equal(validateStoreTimeSettings({ report_grace_minutes: 1.5 }).ok, false)
assert.equal(validateStoreTimeSettings({ report_grace_minutes: 0 }).ok, true)
assert.equal(validateStoreTimeSettings({ report_grace_minutes: 720 }).ok, true)

// ── pagination clamping ─────────────────────────────────────────────────────
assert.deepEqual(clampPagination(new URLSearchParams('')), { page: 1, limit: 50, skip: 0 })
assert.deepEqual(clampPagination(new URLSearchParams('page=3&limit=20')), { page: 3, limit: 20, skip: 40 })
assert.deepEqual(clampPagination(new URLSearchParams('page=-2&limit=100000')), { page: 1, limit: 100, skip: 0 })
assert.deepEqual(clampPagination(new URLSearchParams('page=abc&limit=xyz')), { page: 1, limit: 50, skip: 0 })

console.log('finish-c tests passed')
