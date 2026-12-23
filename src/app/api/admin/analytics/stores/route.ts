import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import prisma from '@/lib/prisma'
import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import timezone from 'dayjs/plugin/timezone'
import { toCents, fromCents } from '@/lib/money'
import { activeStoreWhere, grossRevenueCents, digitalPaymentsCents, METRIC_DEFINITIONS } from '@/lib/metrics'
import { DEFAULT_TIMEZONE, dateOnlyUtc, addDaysStr, parseMonth, todayStr, isStoreOpenOn } from '@/lib/time'

dayjs.extend(utc)
dayjs.extend(timezone)

function parseHours(t: string | null | undefined): number | null {
    if (!t) return null
    const cleaned = t.trim()
    if (/am|pm/i.test(cleaned)) {
        const [time, period] = cleaned.split(' ')
        let [h] = time.split(':').map(Number)
        const m = Number(time.split(':')[1])
        if (/pm/i.test(period) && h !== 12) h += 12
        if (/am/i.test(period) && h === 12) h = 0
        return isNaN(h) || isNaN(m) ? null : h + m / 60
    }
    const [h, m] = cleaned.split(':').map(Number)
    return isNaN(h) || isNaN(m) ? null : h + m / 60
}

// Definitions (lib/metrics): active stores only; gross = cash + card + digital;
// date-only UTC boundaries; missing/reliability count open days only and
// never future days. Invalid/future ?month= is a 400 (lib/time parseMonth).
export async function GET(req: Request) {
    const session = await getServerSession(authOptions)
    if (!session?.user || (session.user.role !== 'Admin' && session.user.role !== 'Manager')) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const companyId = session.user.companyId

    const { searchParams } = new URL(req.url)
    const monthParam = searchParams.get('month') // e.g. "2026-03"
    const rangeParam = searchParams.get('range') // e.g. "90" (days)

    const today = todayStr(DEFAULT_TIMEZONE)
    let startStr: string
    let endStr: string

    if (rangeParam && !monthParam) {
        const days = Number(rangeParam)
        if (!Number.isInteger(days) || days < 1 || days > 730) {
            return NextResponse.json({ error: 'range must be an integer number of days between 1 and 730' }, { status: 400 })
        }
        endStr = today
        startStr = addDaysStr(today, -(days - 1))
    } else {
        const parsed = parseMonth(monthParam, { timezone: DEFAULT_TIMEZONE })
        if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
        startStr = parsed.startDate
        endStr = parsed.endDate > today ? today : parsed.endDate // current month: up to today
    }
    const totalDays = Math.round((dateOnlyUtc(endStr).getTime() - dateOnlyUtc(startStr).getTime()) / 86400000) + 1

    const activeStores = await prisma.store.findMany({
        where: activeStoreWhere(companyId),
        select: { id: true, name: true, city: true, operating_hours: true }
    })
    const allStoreIds = activeStores.map(s => s.id)

    const reports = await prisma.dailyReport.findMany({
        where: {
            store_id: { in: allStoreIds },
            report_date: { gte: dateOnlyUtc(startStr), lte: dateOnlyUtc(endStr) },
            deleted_at: null
        },
        select: {
            id: true, store_id: true, report_date: true,
            cash_amount: true, card_amount: true, zelle_amount: true, venmo_amount: true, cashapp_amount: true, apple_pay_amount: true,
            refunds: true, tax_collected: true, tips: true,
            status: true, time_in: true, time_out: true
        }
    })

    const storeStats = activeStores.map(store => {
        const storeReports = reports.filter(r => r.store_id === store.id)

        let revenueCents = 0, cashCents = 0, cardCents = 0, digitalCents = 0
        let refundsCents = 0, taxCents = 0, tipsCents = 0
        for (const r of storeReports) {
            revenueCents += grossRevenueCents(r)
            cashCents += toCents(r.cash_amount)
            cardCents += toCents(r.card_amount)
            digitalCents += digitalPaymentsCents(r)
            refundsCents += toCents(r.refunds)
            taxCents += toCents(r.tax_collected)
            tipsCents += toCents(r.tips)
        }
        const submittedDays = storeReports.length
        const verifiedDays = storeReports.filter(r => r.status === 'Verified').length

        // Expected = open days in the period (closed days are not missing).
        let expectedDays = 0
        for (let d = startStr; d <= endStr; d = addDaysStr(d, 1)) {
            if (isStoreOpenOn(store, d)) expectedDays++
        }
        const missingDays = Math.max(0, expectedDays - submittedDays)
        const reliabilityScore = expectedDays > 0 ? Math.min(100, Math.round((submittedDays / expectedDays) * 100)) : 0

        let totalHours = 0
        storeReports.forEach(r => {
            const s = parseHours(r.time_in)
            const e = parseHours(r.time_out)
            if (s !== null && e !== null) {
                let d = e - s
                if (d < 0) d += 24
                totalHours += Math.max(0, d)
            }
        })
        const totalRevenue = fromCents(revenueCents)

        return {
            store_id: store.id,
            store_name: store.name,
            store_city: store.city,
            totalRevenue, // gross revenue
            grossRevenue: totalRevenue,
            totalCash: fromCents(cashCents),
            totalCard: fromCents(cardCents),
            totalDigital: fromCents(digitalCents),
            totalRefunds: fromCents(refundsCents),
            totalTaxCollected: fromCents(taxCents),
            totalTips: fromCents(tipsCents),
            avgDailyRevenue: submittedDays > 0 ? fromCents(Math.round(revenueCents / submittedDays)) : 0,
            submittedDays,
            expectedDays,
            missingDays,
            verifiedDays,
            reliabilityScore,
            totalHours: Math.round(totalHours * 10) / 10,
            revenuePerHour: totalHours > 0 ? fromCents(Math.round(revenueCents / totalHours)) : 0
        }
    })

    const dailyCents: Record<string, number> = {}
    reports.forEach(r => {
        const key = r.report_date.toISOString().slice(0, 10)
        dailyCents[key] = (dailyCents[key] || 0) + grossRevenueCents(r)
    })

    return NextResponse.json({
        definitions: METRIC_DEFINITIONS,
        period: { start: startStr, end: endStr, totalDays },
        storeStats: [...storeStats].sort((a, b) => b.totalRevenue - a.totalRevenue),
        dailyTrend: Object.entries(dailyCents)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([date, cents]) => ({
                date,
                label: dayjs(date).format('MMM D'),
                revenue: fromCents(cents) // gross revenue
            }))
    })
}
