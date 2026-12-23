import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import prisma from "@/lib/prisma"
import { toCents, fromCents } from "@/lib/money"
import { activeStoreWhere, grossRevenueCents, digitalPaymentsCents, METRIC_DEFINITIONS } from "@/lib/metrics"
import { DEFAULT_TIMEZONE, parseMonth } from "@/lib/time"

// Definitions (lib/metrics): active stores only (inactive stores previously
// made Reconciliation show more stores than Dashboard/Analytics); gross
// revenue = cash + card + digital payments; variance = actual cash − expected cash, in cents.
// Invalid/future ?month= is a 400 (lib/time parseMonth).
export async function GET(req: Request) {
    const session = await getServerSession(authOptions)
    if (!session?.user || (session.user.role !== 'Admin' && session.user.role !== 'Manager')) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const companyId = session.user.companyId

    const { searchParams } = new URL(req.url)
    const parsed = parseMonth(searchParams.get('month'), { timezone: DEFAULT_TIMEZONE })
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const storeId = searchParams.get('storeId') || ''

    const where = {
        report_date: { gte: parsed.startUtc, lte: parsed.endUtc },
        status: { not: 'Missing' },
        store: activeStoreWhere(companyId), // Active + company only
        deleted_at: null,
        // An inactive/foreign storeId simply matches nothing (filtered out).
        ...(storeId ? { store_id: storeId } : {})
    }

    const reports = await prisma.dailyReport.findMany({
        where,
        select: {
            id: true,
            store_id: true,
            report_date: true,
            cash_amount: true,
            card_amount: true, zelle_amount: true, venmo_amount: true, cashapp_amount: true, apple_pay_amount: true,
            refunds: true, tax_collected: true, tips: true,
            cash_float: true, cash_denominations: true,
            expected_cash: true,
            status: true,
            store: { select: { name: true, city: true } }
        },
        orderBy: { report_date: 'desc' }
    })

    const reportData = reports.map(r => {
        const cashCents = toCents(r.cash_amount)
        const expectedCents = r.expected_cash !== null ? toCents(r.expected_cash) : null
        const varianceCents = expectedCents !== null ? cashCents - expectedCents : null
        const grossCents = grossRevenueCents(r)
        return {
            id: r.id,
            date: r.report_date.toISOString().slice(0, 10),
            store_id: r.store_id,
            store_name: r.store.name,
            store_city: r.store.city,
            cash_amount: fromCents(cashCents),
            card_amount: fromCents(toCents(r.card_amount)),
            digital_amount: fromCents(digitalPaymentsCents(r)),
            zelle_amount: fromCents(toCents(r.zelle_amount)),
            venmo_amount: fromCents(toCents(r.venmo_amount)),
            cashapp_amount: fromCents(toCents(r.cashapp_amount)),
            apple_pay_amount: fromCents(toCents(r.apple_pay_amount)),
            refunds: fromCents(toCents(r.refunds)),
            tax_collected: fromCents(toCents(r.tax_collected)),
            tips: fromCents(toCents(r.tips)),
            cash_float: fromCents(toCents(r.cash_float)),
            cash_denominations: r.cash_denominations ?? null,
            // Gross revenue (cash+card+digital), recomputed — not stored total_amount.
            total_amount: fromCents(grossCents),
            gross_revenue: fromCents(grossCents),
            expected_cash: expectedCents !== null ? fromCents(expectedCents) : null,
            variance: varianceCents !== null ? fromCents(varianceCents) : null,
            status: r.status
        }
    })

    const storeMap: Record<string, { name: string; city: string; reports: number; varianceCents: number; flagged: number }> = {}
    let totalCashCents = 0, totalCardCents = 0, totalDigitalCents = 0
    reportData.forEach(r => {
        totalCashCents += toCents(r.cash_amount)
        totalCardCents += toCents(r.card_amount)
        totalDigitalCents += toCents(r.digital_amount)
        if (!storeMap[r.store_id]) {
            storeMap[r.store_id] = { name: r.store_name, city: r.store_city, reports: 0, varianceCents: 0, flagged: 0 }
        }
        storeMap[r.store_id].reports++
        if (r.variance !== null) {
            storeMap[r.store_id].varianceCents += toCents(r.variance)
            if (Math.abs(toCents(r.variance)) > 5000) storeMap[r.store_id].flagged++
        }
    })

    const storeSummary = Object.entries(storeMap)
        .map(([id, s]) => ({
            store_id: id, name: s.name, city: s.city, reports: s.reports,
            totalVariance: fromCents(s.varianceCents), flagged: s.flagged
        }))
        .sort((a, b) => Math.abs(b.totalVariance) - Math.abs(a.totalVariance))

    const withVariance = reportData.filter(r => r.variance !== null)
    const overageCents = withVariance.filter(r => (r.variance ?? 0) > 0)
        .reduce((a, r) => a + toCents(r.variance), 0)
    const shortageCents = withVariance.filter(r => (r.variance ?? 0) < 0)
        .reduce((a, r) => a + toCents(r.variance), 0)
    const flagged = withVariance.filter(r => Math.abs(toCents(r.variance)) > 5000).length

    return NextResponse.json({
        definitions: METRIC_DEFINITIONS,
        month: parsed.month,
        reports: reportData,
        storeSummary,
        stats: {
            totalOverage: fromCents(overageCents),
            totalShortage: fromCents(shortageCents),
            netVariance: fromCents(overageCents + shortageCents),
            flagged,
            total: reports.length,
            totalCash: fromCents(totalCashCents),
            totalCard: fromCents(totalCardCents),
            totalDigital: fromCents(totalDigitalCents),
            grossRevenue: fromCents(totalCashCents + totalCardCents + totalDigitalCents)
        }
    })
}
