import assert from 'node:assert'
import { toCents, fromCents, roundCents, parseMoney, sumMoney, formatMoney, formatCents } from '../../src/lib/money'
import {
    DEFAULT_TIMEZONE, storeTimezone, todayStr, parseMonth, parseDateStr,
    isReportDue, missingStatusForToday, isStoreOpenOn, dateOnlyUtc, addDaysStr,
} from '../../src/lib/time'
import {
    activeStoreWhere, isActiveStore, grossRevenue, grossRevenueCents,
    netCashCents, summarizeReports,
} from '../../src/lib/metrics'

// ── money: cents, Decimal-safe, float-artifact cleanup ──────────────────────
assert.equal(toCents(57.869998931884766), 5787)
assert.equal(roundCents(57.869998931884766), 57.87)
assert.equal(toCents('57.87'), 5787)
assert.equal(toCents({ toString: () => '1234.50' }), 123450) // Prisma Decimal shape
assert.equal(toCents('1.005'), 101) // half away from zero, no float trap
assert.equal(toCents('-1.005'), -101)
assert.equal(toCents(0.1) + toCents(0.2), toCents(0.3))
assert.equal(toCents(null), 0)
assert.equal(toCents(undefined), 0)
assert.ok(Number.isNaN(toCents('abc')))
assert.equal(fromCents(5787), 57.87)
assert.equal(parseMoney('12.345'), 12.35)
assert.equal(parseMoney(12), 12)
assert.equal(parseMoney(''), null)
assert.equal(parseMoney('nope'), null)
assert.equal(parseMoney(null), null)
assert.equal(sumMoney([0.1, 0.2, '0.30', null]), 0.6)
assert.equal(formatMoney(57.869998931884766), '$57.87')
assert.equal(formatMoney(1234.5), '$1,234.50')
assert.equal(formatCents(-500), '-$5.00')

// ── revenue definitions: gross = cash+card+digital, net cash labelled ──────
const report = { cash_amount: '100.10', card_amount: '50.20', expenses_amount: '10.00', payouts_amount: '5.05' }
assert.equal(grossRevenueCents(report), 15030)
assert.equal(grossRevenue(report), 150.3)
assert.equal(netCashCents(report), 8505) // 100.10 - 10 - 5.05
assert.equal(netCashCents(report, 500), 8005) // minus $5 admin cash expense
const summary = summarizeReports([report, report], 1000)
assert.deepEqual(summary, {
    reportCount: 2, grossCash: 200.2, grossCard: 100.4, grossDigital: 0, grossRevenue: 300.6,
    refunds: 0, taxCollected: 0, tips: 0,
    staffExpenses: 20, payouts: 10.1, netCash: 160.1, netTotal: 260.5,
})
// Stored total_amount must not influence gross revenue.
assert.equal(grossRevenue({ ...report, total_amount: 999 } as typeof report), 150.3)

// ── active-store definition ──────────────────────────────────────────────────
assert.deepEqual(activeStoreWhere('co1'), { company_id: 'co1', status: 'Active' })
assert.equal(isActiveStore({ status: 'Active', company_id: 'co1' }, 'co1'), true)
assert.equal(isActiveStore({ status: 'Inactive', company_id: 'co1' }, 'co1'), false)
assert.equal(isActiveStore({ status: 'Active', company_id: 'other' }, 'co1'), false)

// ── timezone / cutoff / grace ────────────────────────────────────────────────
assert.equal(storeTimezone(null), DEFAULT_TIMEZONE)
assert.equal(storeTimezone({ timezone: 'America/New_York' }), 'America/New_York')
assert.equal(storeTimezone({ timezone: 'Not/AZone' }), DEFAULT_TIMEZONE)

// 2026-12-20 is a Sunday. 23:30 UTC = 15:30 PST (before 21:00+60 cutoff).
const afternoonPT = new Date('2026-12-20T23:30:00.000Z')
const laStore = { timezone: 'America/Los_Angeles', report_cutoff_time: '21:00', report_grace_minutes: 60 }
assert.equal(todayStr(laStore, afternoonPT), '2026-12-20')
assert.equal(isReportDue(laStore, afternoonPT), false) // 3:30 PM alarm fixed
assert.equal(missingStatusForToday(laStore, afternoonPT), 'Pending')

// 05:30 UTC next day = 21:30 PST: past cutoff, inside grace -> still Pending.
assert.equal(missingStatusForToday(laStore, new Date('2026-12-21T05:30:00.000Z')), 'Pending')
// 06:30 UTC = 22:30 PST: cutoff+grace passed -> Missing.
assert.equal(missingStatusForToday(laStore, new Date('2026-12-21T06:30:00.000Z')), 'Missing')
assert.equal(isReportDue(laStore, new Date('2026-12-21T06:30:00.000Z'), '2026-12-20'), true)

// Same instant, New York store (18:30 EST) with 17:00 cutoff + 30m grace -> due.
const nyStore = { timezone: 'America/New_York', report_cutoff_time: '17:00', report_grace_minutes: 30 }
assert.equal(todayStr(nyStore, afternoonPT), '2026-12-20')
assert.equal(missingStatusForToday(nyStore, afternoonPT), 'Missing')

// Defaults when fields are missing (pre-migration rows): 21:00 + 60, LA.
assert.equal(missingStatusForToday({}, afternoonPT), 'Pending')

// Closed Sundays: never Missing/Pending, past or today.
const closedSunday = { ...laStore, operating_hours: { Sunday: { isOpen: false }, Monday: { isOpen: true } } }
assert.equal(isStoreOpenOn(closedSunday, '2026-12-20'), false)
assert.equal(isStoreOpenOn(closedSunday, '2026-12-21'), true)
assert.equal(missingStatusForToday(closedSunday, new Date('2026-12-21T06:30:00.000Z')), 'Closed')
assert.equal(isReportDue(closedSunday, afternoonPT, '2026-12-13'), false) // past closed Sunday
assert.equal(isReportDue(laStore, afternoonPT, '2026-12-19'), true) // past open day
assert.equal(isReportDue(laStore, afternoonPT, '2026-12-21'), false) // future

// operating_hours stored as JSON string also works.
assert.equal(isStoreOpenOn({ operating_hours: JSON.stringify({ Sunday: { isOpen: false } }) }, '2026-12-20'), false)

// Post-midnight deadline: cutoff 23:30 + 60m grace -> due 00:30 next day.
const lateStore = { timezone: 'America/Los_Angeles', report_cutoff_time: '23:30', report_grace_minutes: 60 }
assert.equal(isReportDue(lateStore, new Date('2026-12-21T08:15:00.000Z'), '2026-12-20'), false) // 00:15 PST
assert.equal(isReportDue(lateStore, new Date('2026-12-21T08:45:00.000Z'), '2026-12-20'), true) // 00:45 PST

// ── month parsing/validation ─────────────────────────────────────────────────
const now = new Date('2026-12-20T23:30:00.000Z') // Dec 20 in LA
const dec = parseMonth('2026-12', { now })
assert.ok(dec.ok && dec.isCurrentMonth && dec.startDate === '2026-12-01' && dec.endDate === '2026-12-31')
assert.ok(dec.ok && dec.startUtc.toISOString() === '2026-12-01T00:00:00.000Z')
const nov = parseMonth('2026-11', { now })
assert.ok(nov.ok && !nov.isCurrentMonth && nov.endDate === '2026-11-30')
const feb = parseMonth('2024-02', { now })
assert.ok(feb.ok && feb.endDate === '2024-02-29') // leap year
assert.equal(parseMonth('2026-13', { now }).ok, false) // must not roll to Jan 2027
assert.equal(parseMonth('2026-00', { now }).ok, false)
assert.equal(parseMonth('2027-01', { now }).ok, false) // future month
assert.equal(parseMonth('2026-1', { now }).ok, false)
assert.equal(parseMonth('garbage', { now }).ok, false)
assert.equal(parseMonth('2026/12', { now }).ok, false)
const defaulted = parseMonth(null, { now })
assert.ok(defaulted.ok && defaulted.month === '2026-12')
assert.equal(parseMonth(null, { now, defaultCurrent: false }).ok, false)
// Timezone matters: Jan 1 04:00 UTC is still Dec 31 in LA, Jan 1 in NY.
const newYearUtc = new Date('2027-01-01T04:00:00.000Z')
assert.equal(parseMonth('2027-01', { now: newYearUtc, timezone: 'America/Los_Angeles' }).ok, false)
assert.equal(parseMonth('2027-01', { now: newYearUtc, timezone: 'America/New_York' }).ok, false) // 23:00 Dec 31 EST
assert.equal(parseMonth('2027-01', { now: new Date('2027-01-01T06:00:00.000Z'), timezone: 'America/New_York' }).ok, true)

// ── date helpers ─────────────────────────────────────────────────────────────
assert.equal(parseDateStr('2026-02-29'), null) // 2026 not a leap year
assert.equal(parseDateStr('2026-12-20'), '2026-12-20')
assert.equal(dateOnlyUtc('2026-12-20').toISOString(), '2026-12-20T00:00:00.000Z')
assert.equal(addDaysStr('2026-12-31', 1), '2027-01-01')
assert.equal(addDaysStr('2026-03-01', -1), '2026-02-28')

console.log('trust tests passed')
