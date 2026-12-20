import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import timezone from 'dayjs/plugin/timezone'
import { toCents, fromCents, roundCents } from '@/lib/money'
import { grossRevenueCents, digitalPaymentsCents, netCashCents, METRIC_DEFINITIONS } from '@/lib/metrics'
import {
    storeTimezone, todayStr, dateOnlyUtc, addDaysStr, parseDateStr, parseMonth,
    isStoreOpenOn, isReportDue,
} from '@/lib/time'

dayjs.extend(utc)
dayjs.extend(timezone)

const SYSTEM_EPOCH = '2026-03-01'

// Definitions (lib/metrics): active stores only; gross = cash + card + digital
// (summary.totalAmount, recomputed — stored total_amount mixes gross/net);
// summary.totalCash is NET cash; totalExpenses = report expenses + payouts +
// approved admin expenses. Month boundaries/"today" use the store's own
// timezone; today is Pending until cutoff+grace, then Missing; closed days
// are Closed and never counted missing. Invalid/future ?month= is a 400.
export async function GET(req: Request) {
    const session = await getServerSession(authOptions)
    if (!session?.user || (session.user.role !== 'Admin' && session.user.role !== 'Manager')) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { searchParams } = new URL(req.url)
    const storeId = searchParams.get('storeId')
    const monthParam = searchParams.get('month') // YYYY-MM
    const startDateParam = searchParams.get('startDate') // YYYY-MM-DD
    const endDateParam = searchParams.get('endDate') // YYYY-MM-DD

    if (!storeId) {
        return NextResponse.json({ error: 'storeId required' }, { status: 400 })
    }

    // Active-store definition applies here too: inactive stores are excluded.
    const store = await prisma.store.findFirst({
        where: { id: storeId, company_id: session.user.companyId, status: 'Active' }
    })
    if (!store) {
        return NextResponse.json({ error: 'Store not found or inactive' }, { status: 404 })
    }
    const tz = storeTimezone(store)
    const now = new Date()
    const today = todayStr(store, now)

    const parsed = parseMonth(monthParam, { now, timezone: tz })
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })

    // Current month runs to store-local today; past months to month end.
    let effectiveStart = parsed.startDate
    let effectiveEnd = parsed.isCurrentMonth ? today : parsed.endDate

    if (startDateParam) {
        const s = parseDateStr(startDateParam)
        if (!s) return NextResponse.json({ error: 'Invalid startDate: expected YYYY-MM-DD' }, { status: 400 })
        if (s > effectiveStart) effectiveStart = s
    }
    if (endDateParam) {
        const e = parseDateStr(endDateParam)
        if (!e) return NextResponse.json({ error: 'Invalid endDate: expected YYYY-MM-DD' }, { status: 400 })
        if (e < effectiveEnd) effectiveEnd = e
    }
    if (effectiveStart < SYSTEM_EPOCH) effectiveStart = SYSTEM_EPOCH
    if (effectiveEnd > today) effectiveEnd = today // never future days

    const emptySummary = {
        totalCash: 0, netCash: 0, grossCash: 0, totalCard: 0, totalDigital: 0,
        totalRefunds: 0, totalTaxCollected: 0, totalTips: 0, totalAmount: 0, grossRevenue: 0,
        totalExpenses: 0, staffExpenses: 0, payouts: 0, adminExpenses: 0,
        submittedCount: 0, missingCount: 0, pendingCount: 0, verifiedCount: 0, unverifiedCount: 0
    }
    const monthLabel = dayjs.tz(`${parsed.month}-01T00:00:00`, tz).format('MMMM YYYY')

    if (effectiveEnd < effectiveStart) {
        return NextResponse.json({
            definitions: METRIC_DEFINITIONS,
            data: [], summary: emptySummary, expensesList: [],
            storeName: store.name, storeCity: store.city, month: monthLabel
        })
    }

    // Dates newest first
    const dates: string[] = []
    for (let d = effectiveEnd; d >= effectiveStart; d = addDaysStr(d, -1)) dates.push(d)

    const range = { gte: dateOnlyUtc(effectiveStart), lte: dateOnlyUtc(effectiveEnd) }
    const [reports, adminExpenses] = await Promise.all([
        prisma.dailyReport.findMany({
            where: { store_id: storeId, report_date: range, deleted_at: null },
            select: {
                id: true, report_date: true,
                cash_amount: true, card_amount: true, zelle_amount: true, venmo_amount: true, cashapp_amount: true, apple_pay_amount: true,
                refunds: true, tax_collected: true, tips: true,
                cash_float: true, cash_denominations: true,
                total_amount: true,
                expenses_amount: true, payouts_amount: true,
                status: true, notes: true,
                submitted_by: { select: { name: true } }
            },
            orderBy: { report_date: 'desc' }
        }),
        prisma.storeExpense.findMany({
            where: { store_id: storeId, expense_date: range, approval_status: 'Approved' },
            select: {
                expense_date: true, amount: true, payment_method: true,
                category: true, notes: true, review_note: true,
                reviewed_by: { select: { name: true } },
                user: { select: { name: true } }
            }
        })
    ])

    const reportMap = new Map(reports.map(r => [r.report_date.toISOString().slice(0, 10), r]))
    const adminExpMap = new Map<string, typeof adminExpenses>()
    adminExpenses.forEach(e => {
        const key = e.expense_date.toISOString().slice(0, 10)
        if (!adminExpMap.has(key)) adminExpMap.set(key, [])
        adminExpMap.get(key)!.push(e)
    })

    // Integer-cents accumulators.
    let grossCashCents = 0, cardCents = 0, digitalCents = 0, netCashTotalCents = 0
    let refundsCents = 0, taxCents = 0, tipsCents = 0
    let staffExpCents = 0, payoutCents = 0, adminExpTotalCents = 0
    let submittedCount = 0, missingCount = 0, pendingCount = 0, verifiedCount = 0, unverifiedCount = 0

    const finalData = dates.map(dateStr => {
        const dayAdminExps = adminExpMap.get(dateStr) || []
        const cashAdminExpCents = dayAdminExps
            .filter(e => e.payment_method === 'Cash')
            .reduce((a, e) => a + toCents(e.amount), 0)
        const totalAdminExpCents = dayAdminExps.reduce((a, e) => a + toCents(e.amount), 0)
        adminExpTotalCents += totalAdminExpCents

        const r = reportMap.get(dateStr)
        if (r) {
            const dayNetCashCents = netCashCents(r, cashAdminExpCents)
            const dayGrossCents = grossRevenueCents(r)
            grossCashCents += toCents(r.cash_amount)
            cardCents += toCents(r.card_amount)
            digitalCents += digitalPaymentsCents(r)
            refundsCents += toCents(r.refunds)
            taxCents += toCents(r.tax_collected)
            tipsCents += toCents(r.tips)
            netCashTotalCents += dayNetCashCents
            staffExpCents += toCents(r.expenses_amount)
            payoutCents += toCents(r.payouts_amount)
            submittedCount++
            if (r.status === 'Verified') verifiedCount++
            else unverifiedCount++

            return {
                ...r,
                report_date: `${dateStr}T00:00:00.000Z`,
                // Cent-rounded numbers (no float artifacts, no Decimal strings).
                cash_amount: roundCents(r.cash_amount),
                card_amount: roundCents(r.card_amount),
                zelle_amount: roundCents(r.zelle_amount),
                venmo_amount: roundCents(r.venmo_amount),
                cashapp_amount: roundCents(r.cashapp_amount),
                apple_pay_amount: roundCents(r.apple_pay_amount),
                digital_amount: fromCents(digitalPaymentsCents(r)),
                refunds: roundCents(r.refunds),
                tax_collected: roundCents(r.tax_collected),
                tips: roundCents(r.tips),
                cash_float: roundCents(r.cash_float),
                expenses_amount: roundCents(r.expenses_amount),
                payouts_amount: roundCents(r.payouts_amount),
                // Gross revenue, recomputed; stored total_amount is not trusted.
                total_amount: fromCents(dayGrossCents),
                gross_revenue: fromCents(dayGrossCents),
                admin_expenses_amount: fromCents(totalAdminExpCents),
                net_cash: fromCents(dayNetCashCents)
            }
        }

        // No report: admin cash expenses still reduce net cash.
        netCashTotalCents -= cashAdminExpCents
        const status = !isStoreOpenOn(store, dateStr)
            ? 'Closed'
            : isReportDue(store, now, dateStr) ? 'Missing' : 'Pending'
        if (status === 'Missing') missingCount++
        if (status === 'Pending') pendingCount++

        return {
            id: `missing-${dateStr}`,
            report_date: `${dateStr}T00:00:00.000Z`,
            cash_amount: null,
            card_amount: null,
            total_amount: null,
            gross_revenue: null,
            expenses_amount: null,
            payouts_amount: null,
            admin_expenses_amount: fromCents(totalAdminExpCents),
            net_cash: fromCents(-cashAdminExpCents),
            status,
            submitted_by: null
        }
    })

    const grossRevenue = fromCents(grossCashCents + cardCents + digitalCents)
    const netCash = fromCents(netCashTotalCents)

    return NextResponse.json({
        definitions: METRIC_DEFINITIONS,
        data: finalData,
        summary: {
            totalCash: netCash, // legacy name; this is NET cash
            netCash,
            grossCash: fromCents(grossCashCents),
            totalCard: fromCents(cardCents),
            totalDigital: fromCents(digitalCents),
            totalRefunds: fromCents(refundsCents),
            totalTaxCollected: fromCents(taxCents),
            totalTips: fromCents(tipsCents),
            totalAmount: grossRevenue, // legacy name; this is GROSS revenue
            grossRevenue,
            totalExpenses: fromCents(staffExpCents + payoutCents + adminExpTotalCents),
            staffExpenses: fromCents(staffExpCents),
            payouts: fromCents(payoutCents),
            adminExpenses: fromCents(adminExpTotalCents),
            submittedCount, missingCount, pendingCount, verifiedCount, unverifiedCount
        },
        expensesList: adminExpenses,
        storeName: store.name,
        storeCity: store.city,
        storeTimezone: tz,
        month: monthLabel
    })
}
