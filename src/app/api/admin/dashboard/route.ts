import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import prisma from "@/lib/prisma"
import dayjs from "dayjs"
import utc from "dayjs/plugin/utc"
import timezone from "dayjs/plugin/timezone"
import { toCents, fromCents, sumCents } from "@/lib/money"
import { activeStoreWhere, grossRevenueCents, summarizeReports, METRIC_DEFINITIONS } from "@/lib/metrics"
import {
    DEFAULT_TIMEZONE, storeTimezone, todayStr, dateOnlyUtc, addDaysStr,
    isStoreOpenOn, isReportDue, missingStatusForToday,
} from "@/lib/time"

dayjs.extend(utc)
dayjs.extend(timezone)

// Metric definitions (lib/metrics): active store = status Active + company;
// gross revenue = cash + card + digital payments; net cash = gross cash − report expenses −
// payouts − approved cash admin expenses. All sums in integer cents.
// Company-level windows (week/month/trend) use DEFAULT_TIMEZONE calendar
// dates; each store's "today"/Missing status uses the store's own timezone
// and cutoff+grace (lib/time).
export async function GET() {
    const session = await getServerSession(authOptions)
    if (!session?.user || (session.user.role !== 'Admin' && session.user.role !== 'Manager')) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const companyId = session.user.companyId
    const now = new Date()

    const nowDefault = dayjs(now).tz(DEFAULT_TIMEZONE)
    const todayStrDefault = nowDefault.format('YYYY-MM-DD')
    const todayObj = dateOnlyUtc(todayStrDefault)

    // This week: Mon → today (default-timezone calendar dates, date-only UTC)
    const weekStartObj = dateOnlyUtc(nowDefault.startOf('week').add(1, 'day').format('YYYY-MM-DD'))
    const monthStartObj = dateOnlyUtc(nowDefault.startOf('month').format('YYYY-MM-DD'))
    const last30Start = nowDefault.subtract(29, 'day').startOf('day')
    const last30StartObj = dateOnlyUtc(last30Start.format('YYYY-MM-DD'))

    // ── Active stores & users (one definition: Active + company) ─────────────
    const [activeStores, totalUsers] = await Promise.all([
        prisma.store.findMany({
            where: activeStoreWhere(companyId),
            select: {
                id: true, name: true, city: true, operating_hours: true,
                timezone: true, report_cutoff_time: true, report_grace_minutes: true,
            }
        }),
        prisma.user.count({ where: { company_id: companyId, status: 'Active' } }),
    ])
    const totalStores = activeStores.length
    const allStoreIds = activeStores.map(s => s.id)

    // Each store's own "today" (its timezone may be a day ahead/behind).
    const storeToday = new Map(activeStores.map(s => [s.id, todayStr(s, now)]))
    const distinctTodayDates = [...new Set(storeToday.values())]

    // ── Admin expenses (StoreExpense, approved, active stores only) ──────────
    const [todayAdminExpenses, monthAdminExpenses] = await Promise.all([
        prisma.storeExpense.findMany({
            where: {
                expense_date: { in: distinctTodayDates.map(d => dateOnlyUtc(d)) },
                store_id: { in: allStoreIds },
                approval_status: 'Approved'
            },
            select: { store_id: true, expense_date: true, amount: true, payment_method: true }
        }),
        prisma.storeExpense.findMany({
            where: {
                expense_date: { gte: monthStartObj, lte: todayObj },
                store_id: { in: allStoreIds },
                approval_status: 'Approved'
            },
            select: { amount: true, payment_method: true }
        })
    ])
    // Today's admin cash expenses count only on the owning store's today.
    const todayAdminCashExpCents = sumCents(todayAdminExpenses
        .filter(e => e.payment_method === 'Cash'
            && e.expense_date.toISOString().slice(0, 10) === storeToday.get(e.store_id))
        .map(e => e.amount))
    const monthAdminCashExpCents = sumCents(monthAdminExpenses.filter(e => e.payment_method === 'Cash').map(e => e.amount))
    const monthTotalAdminExpCents = sumCents(monthAdminExpenses.map(e => e.amount))

    // ── Today's reports (per store-local today) ──────────────────────────────
    const candidateReports = await prisma.dailyReport.findMany({
        where: {
            report_date: { in: distinctTodayDates.map(d => dateOnlyUtc(d)) },
            store_id: { in: allStoreIds },
            deleted_at: null
        },
        select: {
            id: true, store_id: true, report_date: true,
            cash_amount: true, card_amount: true, zelle_amount: true, venmo_amount: true, cashapp_amount: true, apple_pay_amount: true,
            refunds: true, tax_collected: true, tips: true,
            expenses_amount: true, payouts_amount: true,
            total_amount: true, status: true,
            submitted_by: { select: { name: true } }
        }
    })
    const todaysReports = candidateReports.filter(
        r => r.report_date.toISOString().slice(0, 10) === storeToday.get(r.store_id))
    const reportByStoreId = new Map(todaysReports.map(r => [r.store_id, r]))

    const todaySummary = summarizeReports(todaysReports, todayAdminCashExpCents)
    const todayCash = todaySummary.netCash // net cash (labelled alias below)
    const todayCard = todaySummary.grossCard
    const todayTotal = todaySummary.netTotal // net cash + card

    // Missing only once due (cutoff+grace in store tz, open days only);
    // before cutoff the store is Pending, not an alarm.
    let missingToday = 0
    let pendingToday = 0
    const todayStatus = activeStores.map(store => {
        const base = {
            store_id: store.id,
            store_name: store.name,
            store_city: store.city,
            timezone: storeTimezone(store),
            report_cutoff_time: store.report_cutoff_time,
            report_grace_minutes: store.report_grace_minutes,
        }
        const report = reportByStoreId.get(store.id)
        if (report) {
            return {
                ...base,
                submitted: true,
                report_id: report.id,
                submitted_by: report.submitted_by?.name || 'Unknown',
                // Gross revenue (cash+card+digital), not the stored total_amount.
                total_amount: fromCents(grossRevenueCents(report)),
                gross_revenue: fromCents(grossRevenueCents(report)),
                status: report.status
            }
        }
        const status = missingStatusForToday(store, now) // 'Closed' | 'Pending' | 'Missing'
        if (status === 'Missing') missingToday++
        if (status === 'Pending') pendingToday++
        return {
            ...base,
            submitted: false,
            report_id: null,
            submitted_by: null,
            total_amount: null,
            gross_revenue: null,
            status
        }
    }).sort((a, b) => {
        if (!a.submitted && b.submitted) return -1
        if (a.submitted && !b.submitted) return 1
        return a.store_name.localeCompare(b.store_name)
    })

    // ── This week / month gross revenue ──────────────────────────────────────
    const [weekReports, monthReportsData] = await Promise.all([
        prisma.dailyReport.findMany({
            where: { report_date: { gte: weekStartObj, lte: todayObj }, store_id: { in: allStoreIds }, deleted_at: null },
            select: { cash_amount: true, card_amount: true, zelle_amount: true, venmo_amount: true, cashapp_amount: true, apple_pay_amount: true, refunds: true, tax_collected: true, tips: true, expenses_amount: true, payouts_amount: true }
        }),
        prisma.dailyReport.findMany({
            where: { report_date: { gte: monthStartObj, lte: todayObj }, store_id: { in: allStoreIds }, deleted_at: null },
            select: { cash_amount: true, card_amount: true, zelle_amount: true, venmo_amount: true, cashapp_amount: true, apple_pay_amount: true, refunds: true, tax_collected: true, tips: true, expenses_amount: true, payouts_amount: true }
        }),
    ])
    const weekRevenue = summarizeReports(weekReports).grossRevenue
    const monthSummary = summarizeReports(monthReportsData, monthAdminCashExpCents)
    const monthRevenue = monthSummary.grossRevenue
    const monthCash = monthSummary.netCash
    const monthCard = monthSummary.grossCard
    const monthExpenses = fromCents(
        toCents(monthSummary.staffExpenses) + toCents(monthSummary.payouts) + monthTotalAdminExpCents)

    // ── Unverified report count ──────────────────────────────────────────────
    const unverifiedCount = await prisma.dailyReport.count({
        where: { status: 'Submitted', store_id: { in: allStoreIds }, deleted_at: null }
    })

    const last30Reports = await prisma.dailyReport.findMany({
        where: {
            report_date: { gte: last30StartObj, lte: todayObj },
            store_id: { in: allStoreIds },
            deleted_at: null
        },
        select: { report_date: true, cash_amount: true, card_amount: true, zelle_amount: true, venmo_amount: true, cashapp_amount: true, apple_pay_amount: true, }
    })
    const dailyCents: Record<string, number> = {}
    for (let i = 0; i <= 29; i++) dailyCents[last30Start.add(i, 'day').format('YYYY-MM-DD')] = 0
    last30Reports.forEach(r => {
        const key = r.report_date.toISOString().slice(0, 10)
        dailyCents[key] = (dailyCents[key] || 0) + grossRevenueCents(r)
    })
    const revenueTrend = Object.entries(dailyCents).map(([date, cents]) => ({
        date,
        label: dayjs(date).format('MMM D'),
        revenue: fromCents(cents) // gross revenue
    }))

    // ── Store performance (this month, gross revenue) ────────────────────────
    const storeMonthReports = await prisma.dailyReport.groupBy({
        by: ['store_id'],
        where: { report_date: { gte: monthStartObj, lte: todayObj }, store_id: { in: allStoreIds }, deleted_at: null },
        _sum: { cash_amount: true, card_amount: true, zelle_amount: true, venmo_amount: true, cashapp_amount: true, apple_pay_amount: true },
        _count: { id: true }
    })
    const storeMap = new Map(activeStores.map(s => [s.id, s]))
    const storePerformance = storeMonthReports
        .map(r => {
            const cashCents = toCents(r._sum.cash_amount)
            const cardCents = toCents(r._sum.card_amount)
            const digitalCents = toCents(r._sum.zelle_amount) + toCents(r._sum.venmo_amount)
                + toCents(r._sum.cashapp_amount) + toCents(r._sum.apple_pay_amount)
            return {
                store_id: r.store_id,
                name: storeMap.get(r.store_id)?.name || 'Unknown',
                city: storeMap.get(r.store_id)?.city || '',
                revenue: fromCents(cashCents + cardCents + digitalCents), // gross revenue
                grossRevenue: fromCents(cashCents + cardCents + digitalCents),
                cash: fromCents(cashCents),
                card: fromCents(cardCents),
                digital: fromCents(digitalCents),
                reports: r._count.id
            }
        })
        .sort((a, b) => b.revenue - a.revenue)

    // ── Missing report calendar (last 14 days, default-timezone dates) ──────
    const cal14StartStr = addDaysStr(todayStrDefault, -13)
    const cal14Reports = await prisma.dailyReport.findMany({
        where: { report_date: { gte: dateOnlyUtc(cal14StartStr), lte: todayObj }, store_id: { in: allStoreIds }, deleted_at: null },
        select: { store_id: true, report_date: true }
    })
    const cal14Set = new Set(cal14Reports.map(r => `${r.store_id}_${r.report_date.toISOString().slice(0, 10)}`))
    const calendarDays = []
    for (let i = 13; i >= 0; i--) {
        const dateStr = addDaysStr(todayStrDefault, -i)
        const dayName = dayjs.utc(dateStr).format('dddd')
        const openStores = activeStores.filter(s => isStoreOpenOn(s, dateStr))
        const submitted = openStores.filter(s => cal14Set.has(`${s.id}_${dateStr}`)).length
        // Today: not-yet-due stores are Pending, not Missing.
        let missing = openStores.length - submitted
        let pending = 0
        if (dateStr === todayStrDefault) {
            const unsubmitted = openStores.filter(s => !cal14Set.has(`${s.id}_${dateStr}`))
            missing = unsubmitted.filter(s => isReportDue(s, now, storeToday.get(s.id))).length
            pending = unsubmitted.length - missing
        }
        calendarDays.push({
            date: dateStr,
            label: dayjs(dateStr).format('MMM D'),
            dayName,
            submitted,
            total: openStores.length,
            missing,
            pending
        })
    }

    // ── Top submitters (this month, by report count) ─────────────────────────
    const topSubmitters = await prisma.dailyReport.groupBy({
        by: ['submitted_by_user_id'],
        where: { report_date: { gte: monthStartObj, lte: todayObj }, store_id: { in: allStoreIds }, deleted_at: null },
        _count: { id: true },
        _sum: { cash_amount: true, card_amount: true, zelle_amount: true, venmo_amount: true, cashapp_amount: true, apple_pay_amount: true },
        orderBy: { _count: { id: 'desc' } },
        take: 5
    })
    const submitterUsers = await prisma.user.findMany({
        where: { id: { in: topSubmitters.map(s => s.submitted_by_user_id) } },
        select: { id: true, name: true, role: true }
    })
    const submitterMap = new Map(submitterUsers.map(u => [u.id, u]))
    const topPerformers = topSubmitters.map(s => ({
        user_id: s.submitted_by_user_id,
        name: submitterMap.get(s.submitted_by_user_id)?.name || 'Unknown',
        role: submitterMap.get(s.submitted_by_user_id)?.role || '',
        reports: s._count.id,
        revenue: fromCents(toCents(s._sum.cash_amount) + toCents(s._sum.card_amount)
            + toCents(s._sum.zelle_amount) + toCents(s._sum.venmo_amount)
            + toCents(s._sum.cashapp_amount) + toCents(s._sum.apple_pay_amount)) // gross
    }))

    // ── Low stock inventory (active stores only) ─────────────────────────────
    const inventory = await prisma.inventoryItem.findMany({
        where: { store_id: { in: allStoreIds } },
        select: { id: true, name: true, sku: true, quantity: true, reorder_level: true, store: { select: { name: true } } }
    })
    const lowStockItems = inventory.filter(i => i.quantity <= i.reorder_level)

    return NextResponse.json({
        definitions: METRIC_DEFINITIONS,
        kpi: {
            // Legacy field names kept for the UI; labelled aliases alongside.
            todayCash, // = todayNetCash
            todayNetCash: todayCash,
            todayGrossCash: todaySummary.grossCash,
            todayCard,
            todayTotal, // = todayNetTotal
            todayNetTotal: todayTotal,
            todayGrossRevenue: todaySummary.grossRevenue,
            todayDigital: todaySummary.grossDigital,
            todayRefunds: todaySummary.refunds,
            todayTaxCollected: todaySummary.taxCollected,
            todayTips: todaySummary.tips,
            todayExpenses: fromCents(
                toCents(todaySummary.staffExpenses) + toCents(todaySummary.payouts) + todayAdminCashExpCents),
            weekRevenue, // gross
            weekGrossRevenue: weekRevenue,
            monthRevenue, // gross
            monthGrossRevenue: monthRevenue,
            monthCash, // = monthNetCash
            monthNetCash: monthCash,
            monthGrossCash: monthSummary.grossCash,
            monthCard,
            monthDigital: monthSummary.grossDigital,
            monthRefunds: monthSummary.refunds,
            monthTaxCollected: monthSummary.taxCollected,
            monthTips: monthSummary.tips,
            monthExpenses,
            totalStores, // active stores in company
            totalUsers,
            missingToday, // due (past cutoff+grace) and unsubmitted, open stores
            pendingToday, // open, unsubmitted, not yet due
            unverifiedCount
        },
        revenueTrend,
        storePerformance,
        calendarDays,
        topPerformers,
        todayStatus,
        lowStockItems
    })
}
