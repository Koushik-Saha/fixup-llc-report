import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getStaffPermissions } from '@/lib/permissions'
import { fromCents } from '@/lib/money'
import { grossRevenueCents, digitalPaymentsCents } from '@/lib/metrics'
import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import timezone from 'dayjs/plugin/timezone'

dayjs.extend(utc)
dayjs.extend(timezone)

import { storeTimezone } from '@/lib/time'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
    const session = await getServerSession(authOptions)
    if (!session?.user || session.user.role !== 'Staff') {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const perms = await getStaffPermissions(session.user.companyId)
    if (!perms.monthly_report.view) return NextResponse.json({ error: 'Permission denied' }, { status: 403 })

    const storeId = session.user.storeId
    if (!storeId) {
        return NextResponse.json({ error: 'No active store assigned' }, { status: 400 })
    }

    const store = await prisma.store.findUnique({ where: { id: storeId } })
    if (!store) {
        return NextResponse.json({ error: 'Store not found' }, { status: 404 })
    }

    const { searchParams } = new URL(req.url)
    const startDateParam = searchParams.get('startDate')
    const endDateParam = searchParams.get('endDate')

    const TIMEZONE = storeTimezone(store)
    const nowTz = dayjs().tz(TIMEZONE)
    const SYSTEM_EPOCH = dayjs.tz('2026-03-01T00:00:00', TIMEZONE)

    // Current month boundaries
    const monthStart = nowTz.startOf('month')
    const monthEnd = nowTz.startOf('day') // up to today

    // Apply filters if provided, but stay within the current month
    let start = startDateParam ? dayjs.tz(`${startDateParam}T00:00:00`, TIMEZONE) : monthStart
    let end = endDateParam ? dayjs.tz(`${endDateParam}T00:00:00`, TIMEZONE) : monthEnd

    // Clamp boundaries for security: never go before SYSTEM_EPOCH or before the start of the current month
    if (start.isBefore(monthStart)) start = monthStart
    if (start.isBefore(SYSTEM_EPOCH)) start = SYSTEM_EPOCH
    if (end.isAfter(monthEnd)) end = monthEnd

    // Build array of dates from end down to start (inclusive), newest first
    const dates: string[] = []
    for (let d = end; d.isAfter(start) || d.isSame(start, 'day'); d = d.subtract(1, 'day')) {
        dates.push(d.format('YYYY-MM-DD'))
    }

    if (dates.length === 0) {
        return NextResponse.json({
            data: [],
            summary: { totalCash: 0, totalCard: 0, totalAmount: 0, totalExpenses: 0, submittedCount: 0, missingCount: 0 },
            storeName: store.name,
            timezone: TIMEZONE,
            month: nowTz.format('MMMM YYYY')
        })
    }

    const [reports, adminExpenses] = await Promise.all([
        prisma.dailyReport.findMany({
            where: {
                store_id: storeId,
                report_date: {
                    gte: new Date(`${dates[dates.length - 1]}T00:00:00.000Z`),
                    lte: new Date(`${dates[0]}T00:00:00.000Z`)
                },
                deleted_at: null
            },
            select: {
                id: true,
                report_date: true,
                cash_amount: true,
                card_amount: true, zelle_amount: true, venmo_amount: true, cashapp_amount: true, apple_pay_amount: true,
                refunds: true, tax_collected: true, tips: true,
                cash_float: true, cash_denominations: true,
                total_amount: true,
                expenses_amount: true,
                payouts_amount: true,
                status: true,
                notes: true,
                submitted_by: { select: { name: true } },
                store: { select: { name: true } }
            },
            orderBy: { report_date: 'desc' }
        }),
        prisma.storeExpense.findMany({
            where: {
                store_id: storeId,
                expense_date: {
                    gte: new Date(`${dates[dates.length - 1]}T00:00:00.000Z`),
                    lte: new Date(`${dates[0]}T00:00:00.000Z`)
                },
                approval_status: 'Approved'
            },
            select: {
                amount: true,
                expense_date: true,
                category: true,
                payment_method: true,
                notes: true,
                review_note: true,
                reviewed_by: { select: { name: true } },
                user: { select: { name: true } }
            }
        })
    ])

    const reportMap = new Map()
    reports.forEach(r => reportMap.set(r.report_date.toISOString().split('T')[0], r))

    const adminExpMap = new Map()
    adminExpenses.forEach(e => {
        const dateKey = e.expense_date.toISOString().split('T')[0]
        adminExpMap.set(dateKey, (adminExpMap.get(dateKey) || 0) + Number(e.amount))
    })

    let totalCash = 0
    let totalCard = 0
    let totalDigital = 0
    let totalAmount = 0
    let totalExpenses = 0
    let submittedCount = 0
    let missingCount = 0

    const finalData = dates.map(dateStr => {
        const adminExp = adminExpMap.get(dateStr) || 0
        if (reportMap.has(dateStr)) {
            const r = reportMap.get(dateStr)
            const grossRev = fromCents(grossRevenueCents(r)) // cash+card+digital
            const staffExp = Number(r.expenses_amount || 0) + Number(r.payouts_amount || 0)
            const netCash = Number(r.cash_amount || 0) - staffExp - adminExp
            
            totalCash += Number(r.cash_amount || 0)
            totalCard += Number(r.card_amount || 0)
            totalDigital += fromCents(digitalPaymentsCents(r))
            totalAmount += grossRev
            totalExpenses += (staffExp + adminExp)
            submittedCount++
            return { 
                ...r, 
                total_amount: grossRev,
                net_cash: netCash, 
                admin_expenses_amount: adminExp 
            }
        }
        
        const dayName = dayjs.utc(dateStr).format('dddd')
        const ops: any = typeof store.operating_hours === 'string' && store.operating_hours ? JSON.parse(store.operating_hours) : store.operating_hours;
        const isOpen = !ops || !ops[dayName] || ops[dayName].isOpen;

        if (isOpen) missingCount++
        return {
            id: `missing-${dateStr}`,
            report_date: new Date(`${dateStr}T00:00:00.000Z`),
            cash_amount: null,
            card_amount: null,
            total_amount: null,
            status: isOpen ? 'Missing' : 'Closed',
            store: { name: store.name }
        }
    })

    return NextResponse.json({
        data: finalData,
        summary: { totalCash, totalCard, totalDigital, totalAmount, totalExpenses, submittedCount, missingCount },
        expensesList: adminExpenses,
        storeName: store.name,
        timezone: TIMEZONE,
        month: nowTz.format('MMMM YYYY')
    })
}
