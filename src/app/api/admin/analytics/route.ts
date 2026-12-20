import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import timezone from 'dayjs/plugin/timezone'
import { toCents, fromCents, type MoneyInput } from '@/lib/money'
import { activeStoreRelationWhere, grossRevenueCents, digitalPaymentsCents, reportOutflowsCents, METRIC_DEFINITIONS } from '@/lib/metrics'
import { DEFAULT_TIMEZONE, dateOnlyUtc, parseDateStr, todayStr } from '@/lib/time'

dayjs.extend(utc)
dayjs.extend(timezone)

export const dynamic = 'force-dynamic'

// Definitions (lib/metrics): active stores only (status Active + company) —
// inactive stores previously leaked into Analytics and inflated revenue vs
// the Dashboard. Gross revenue = cash + card + digital payments. Date boundaries are date-only
// UTC calendar dates (like the Dashboard): report_date is a @db.Date, so
// comparing it to local timestamps dropped the first day of the window —
// the other half of the Dashboard-vs-Analytics revenue difference.
export async function GET(req: Request) {
    const session = await getServerSession(authOptions)
    if (session?.user?.role !== 'Admin') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const companyId = session.user.companyId

    const { searchParams } = new URL(req.url)
    const range = searchParams.get('range') || '1m' // 1d, 3d, 1w, 15d, 1m, 3m, 6m, 1y, 2y, custom
    const customStart = searchParams.get('startDate')
    const customEnd = searchParams.get('endDate')

    const endStr = todayStr(DEFAULT_TIMEZONE)
    let startStr: string
    let endDateStr = endStr

    if (range === 'custom') {
        const s = parseDateStr(customStart)
        const e = parseDateStr(customEnd)
        if (!s || !e) {
            return NextResponse.json({ error: 'custom range requires startDate and endDate as YYYY-MM-DD' }, { status: 400 })
        }
        if (s > e) return NextResponse.json({ error: 'startDate must be on or before endDate' }, { status: 400 })
        startStr = s
        endDateStr = e > endStr ? endStr : e // never count future days
    } else {
        const end = dayjs.tz(`${endStr}T00:00:00`, DEFAULT_TIMEZONE)
        let start = end.clone()
        if (range === '1d') start = start.subtract(1, 'day')
        else if (range === '3d') start = start.subtract(3, 'day')
        else if (range === '1w') start = start.subtract(7, 'day')
        else if (range === '15d') start = start.subtract(15, 'day')
        else if (range === '1m') start = start.subtract(1, 'month')
        else if (range === '3m') start = start.subtract(3, 'month')
        else if (range === '6m') start = start.subtract(6, 'month')
        else if (range === '1y') start = start.subtract(1, 'year')
        else if (range === '2y') start = start.subtract(2, 'year')
        else return NextResponse.json({ error: `Invalid range "${range}"` }, { status: 400 })
        startStr = start.format('YYYY-MM-DD')
    }

    // Date-only UTC boundaries, inclusive both ends — same as Dashboard.
    const startDate = dateOnlyUtc(startStr)
    const endDate = dateOnlyUtc(endDateStr)
    const dateRange = { gte: startDate, lte: endDate }

    const [reports, storeExpensesQuery, payrollPaymentsQuery] = await Promise.all([
        prisma.dailyReport.findMany({
            where: {
                report_date: dateRange,
                ...activeStoreRelationWhere(companyId), // Active + company only
                deleted_at: null
            },
            select: {
                report_date: true,
                cash_amount: true,
                card_amount: true, zelle_amount: true, venmo_amount: true, cashapp_amount: true, apple_pay_amount: true,
                refunds: true, tax_collected: true, tips: true,
                expenses_amount: true,
                payouts_amount: true,
                store: { select: { name: true } }
            },
            orderBy: { report_date: 'asc' }
        }),
        prisma.storeExpense.findMany({
            where: {
                expense_date: dateRange,
                ...activeStoreRelationWhere(companyId)
            },
            select: { amount: true }
        }),
        prisma.payrollPayment.findMany({
            where: {
                payment_date: dateRange,
                record: { user: { company_id: companyId } }
            },
            select: { amount: true }
        }),
    ])

    // All aggregation in integer cents.
    const groupedCents: Record<string, { date: string; cash: number; card: number; digital: number; total: number; pettyCash: number }> = {}
    const storeCents: Record<string, number> = {}
    let totalSalesCents = 0 // gross revenue
    let totalDigitalCents = 0, totalRefundsCents = 0, totalTaxCents = 0, totalTipsCents = 0
    let totalPettyCashCents = 0 // report expenses + payouts

    for (const r of reports) {
        const dateStr = r.report_date.toISOString().slice(0, 10)
        const grossCents = grossRevenueCents(r)
        const pettyCents = reportOutflowsCents(r)
        if (!groupedCents[dateStr]) groupedCents[dateStr] = { date: dateStr, cash: 0, card: 0, digital: 0, total: 0, pettyCash: 0 }
        groupedCents[dateStr].cash += toCents(r.cash_amount)
        groupedCents[dateStr].card += toCents(r.card_amount)
        groupedCents[dateStr].digital += digitalPaymentsCents(r)
        totalDigitalCents += digitalPaymentsCents(r)
        totalRefundsCents += toCents(r.refunds)
        totalTaxCents += toCents(r.tax_collected)
        totalTipsCents += toCents(r.tips)
        groupedCents[dateStr].total += grossCents
        groupedCents[dateStr].pettyCash += pettyCents
        if (r.store?.name) storeCents[r.store.name] = (storeCents[r.store.name] || 0) + grossCents
        totalSalesCents += grossCents
        totalPettyCashCents += pettyCents
    }

    const totalStoreExpensesCents = storeExpensesQuery.reduce((sum: number, exp: { amount: MoneyInput }) => sum + toCents(exp.amount), 0)
    const totalPayrollCents = payrollPaymentsQuery.reduce((sum: number, pay: { amount: MoneyInput }) => sum + toCents(pay.amount), 0)

    // Legacy names kept; they are profit AFTER the listed costs, not gross.
    const grossProfitCents = totalSalesCents - totalPettyCashCents - totalStoreExpensesCents
    const netProfitCents = grossProfitCents - totalPayrollCents

    const totalSales = fromCents(totalSalesCents)
    const totalPettyCashExpenses = fromCents(totalPettyCashCents)
    const totalStoreExpenses = fromCents(totalStoreExpensesCents)
    const totalPayroll = fromCents(totalPayrollCents)
    const grossProfit = fromCents(grossProfitCents)
    const netProfit = fromCents(netProfitCents)

    return NextResponse.json({
        definitions: METRIC_DEFINITIONS,
        period: { start: startStr, end: endDateStr },
        chartData: Object.values(groupedCents).map(d => ({
            date: d.date,
            cash: fromCents(d.cash),
            card: fromCents(d.card),
            digital: fromCents(d.digital),
            total: fromCents(d.total), // gross revenue that day
            grossRevenue: fromCents(d.total),
            pettyCash: fromCents(d.pettyCash)
        })),
        storeData: Object.entries(storeCents)
            .map(([name, cents]) => ({ name, revenue: fromCents(cents), grossRevenue: fromCents(cents) }))
            .sort((a, b) => b.revenue - a.revenue),
        costBreakdown: [
            { name: 'Petty Cash', value: totalPettyCashExpenses },
            { name: 'Store Expenses', value: totalStoreExpenses },
            { name: 'Payroll', value: totalPayroll }
        ].filter(item => item.value > 0),
        funnelData: [
            { name: 'Gross Sales', value: totalSales },
            { name: 'Petty Cash', value: -totalPettyCashExpenses },
            { name: 'Store Exp', value: -totalStoreExpenses },
            { name: 'Gross Profit', value: grossProfit },
            { name: 'Payroll', value: -totalPayroll },
            { name: 'Net Profit', value: netProfit }
        ],
        summary: {
            totalSales, // = grossRevenue
            grossRevenue: totalSales,
            totalDigital: fromCents(totalDigitalCents), // part of gross
            totalRefunds: fromCents(totalRefundsCents), // separate, not in gross
            totalTaxCollected: fromCents(totalTaxCents),
            totalTips: fromCents(totalTipsCents),
            totalPettyCashExpenses,
            totalStoreExpenses,
            totalPayroll,
            grossProfit, // after petty cash + store expenses, before payroll
            operatingProfitBeforePayroll: grossProfit,
            netProfit, // after payroll too
            netProfitAfterPayroll: netProfit
        }
    })
}
