import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { fromCents } from '@/lib/money'
import { grossRevenueCents, digitalPaymentsCents } from '@/lib/metrics'
import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import timezone from 'dayjs/plugin/timezone'

dayjs.extend(utc)
dayjs.extend(timezone)

import { storeTimezone } from '@/lib/time'

function parseHours(t: string | null | undefined): number | null {
    if (!t) return null
    if (t.toLowerCase().includes('am') || t.toLowerCase().includes('pm')) {
        const [time, period] = t.split(' ')
        let [h, m] = time.split(':').map(Number)
        if (period.toLowerCase() === 'pm' && h !== 12) h += 12
        if (period.toLowerCase() === 'am' && h === 12) h = 0
        return isNaN(h) || isNaN(m) ? null : h + m / 60
    }
    const [h, m] = t.split(':').map(Number)
    return isNaN(h) || isNaN(m) ? null : h + m / 60
}

export async function GET(req: Request) {
    const session = await getServerSession(authOptions)
    if (!session?.user || session.user.role !== 'Staff') {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const userId = session.user.id as string

    // Fetch all active store memberships for this user
    const memberships = await prisma.storeMember.findMany({
        where: { user_id: userId, status: 'Active' },
        include: { store: { select: { id: true, name: true, createdAt: true, timezone: true, report_cutoff_time: true, report_grace_minutes: true } } },
        orderBy: { assigned_at: 'desc' }
    })

    if (memberships.length === 0) {
        return NextResponse.json({ error: 'No active store assigned' }, { status: 400 })
    }

    const { searchParams } = new URL(req.url)
    const targetStoreId = searchParams.get('store_id') || req.headers.get('cookie')?.split('; ').find(row => row.startsWith('activeStoreId='))?.split('=')[1]

    let activeMembership = memberships.find(m => m.store.id === targetStoreId)
    if (!activeMembership) {
        activeMembership = memberships[0] // fallback to the first assigned store
    }
    
    const storeId = activeMembership.store.id
    const storeName = activeMembership.store.name
    
    const assignedStores = memberships.map(m => ({ id: m.store.id, name: m.store.name }))

    const TIMEZONE = storeTimezone(activeMembership.store)
    const nowTz = dayjs().tz(TIMEZONE)
    const todayStr = nowTz.format('YYYY-MM-DD')
    const todayObj = new Date(`${todayStr}T00:00:00.000Z`)

    const SYSTEM_EPOCH = dayjs.tz('2026-03-01T00:00:00', TIMEZONE)
    const monthStart = nowTz.startOf('month')
    const effectiveStart = monthStart.isBefore(SYSTEM_EPOCH) ? SYSTEM_EPOCH : monthStart

    const startObj = new Date(`${effectiveStart.format('YYYY-MM-DD')}T00:00:00.000Z`)
    const endObj = new Date(`${todayStr}T00:00:00.000Z`)

    // Today's report
    const todayReport = await prisma.dailyReport.findFirst({
        where: { store_id: storeId, report_date: todayObj, deleted_at: null },
        select: { id: true, status: true, cash_amount: true, card_amount: true, zelle_amount: true, venmo_amount: true, cashapp_amount: true, apple_pay_amount: true, total_amount: true }
    })

    // All month reports for this store (for matching stats with monthly report)
    const [monthReports, adminExpenses] = await Promise.all([
        prisma.dailyReport.findMany({
            where: {
                store_id: storeId,
                report_date: { gte: startObj, lte: endObj },
                deleted_at: null
            },
            select: {
                id: true,
                report_date: true,
                cash_amount: true,
                card_amount: true, zelle_amount: true, venmo_amount: true, cashapp_amount: true, apple_pay_amount: true,
                total_amount: true,
                expenses_amount: true,
                payouts_amount: true,
                status: true,
                time_in: true,
                time_out: true,
                submitted_by_user_id: true,
                assignees: {
                    select: { id: true }
                }
            },
            orderBy: { report_date: 'desc' }
        }),
        prisma.storeExpense.findMany({
            where: {
                store_id: storeId,
                expense_date: { gte: startObj, lte: endObj },
                approval_status: 'Approved'
            },
            select: { amount: true, payment_method: true }
        })
    ])

    // Compute work hours strictly for reports where the user is an assignee or submitter
    let totalHours = 0
    monthReports.forEach(r => {
        const isUserAssigned = r.submitted_by_user_id === userId || r.assignees.some(a => a.id === userId)
        if (isUserAssigned) {
            const s = parseHours(r.time_in)
            const e = parseHours(r.time_out)
            if (s !== null && e !== null) {
                let d = e - s
                if (d < 0) d += 24
                totalHours += Math.max(0, d)
            }
        }
    })

    // Totals logic same as admin
    const adminTotalExp = adminExpenses.reduce((s, e) => s + Number(e.amount), 0)
    
    // Revenue = gross (cash + card + digital) from submitted reports
    const totalCashAmount = monthReports.reduce((s, r) => s + Number(r.cash_amount || 0), 0)
    const totalCardAmount = monthReports.reduce((s, r) => s + Number(r.card_amount || 0), 0)
    const totalDigitalAmount = monthReports.reduce((s, r) => s + fromCents(digitalPaymentsCents(r)), 0)
    const totalRevenue = monthReports.reduce((s, r) => s + fromCents(grossRevenueCents(r)), 0)

    // Expenses = report expenses + report payouts + ALL admin expenses
    const totalExpenses = monthReports.reduce((s, r) => s + Number(r.expenses_amount || 0) + Number(r.payouts_amount || 0), 0) + adminTotalExp
    
    // Balance = Revenue - Expenses
    const balance = totalRevenue - totalExpenses

    // Missing days count
    const daysInRange: string[] = []
    for (let d = effectiveStart; d.isBefore(nowTz) || d.isSame(nowTz, 'day'); d = d.add(1, 'day')) {
        daysInRange.push(d.format('YYYY-MM-DD'))
    }
    const reportedDates = new Set(monthReports.map(r => r.report_date.toISOString().split('T')[0]))
    const missingDays = daysInRange.filter(d => !reportedDates.has(d)).length

    // Payroll
    const currentMonth = nowTz.format('YYYY-MM')
    const payrollRecord = await (prisma as any).payrollRecord.findUnique({
        where: { user_id_month_year: { user_id: userId, month_year: currentMonth } },
        select: { total_paid: true }
    }).catch(() => null)

    const totalPaid = Number(payrollRecord?.total_paid || 0)

    // Streak: consecutive days submitted ending today
    let streak = 0
    for (let i = 0; i < daysInRange.length; i++) {
        const d = daysInRange[daysInRange.length - 1 - i]
        if (reportedDates.has(d)) streak++
        else break
    }

    return NextResponse.json({
        storeName,
        storeId,
        timezone: TIMEZONE,
        assignedStores,
        today: {
            dateLabel: nowTz.format('dddd, MMMM D'),
            report: todayReport
                ? { ...todayReport, total_amount: fromCents(grossRevenueCents(todayReport)) }
                : null
        },
        month: {
            label: nowTz.format('MMMM YYYY'),
            submittedCount: monthReports.length,
            missingDays,
            totalDays: daysInRange.length,
            totalHours: Math.round(totalHours * 10) / 10,
            totalCash: totalCashAmount,
            totalCard: totalCardAmount,
            totalDigital: totalDigitalAmount,
            totalRevenue,
            totalExpenses,
            balance,
            totalPaid,
            verifiedCount: monthReports.filter(r => r.status === 'Verified').length
        },
        streak,
        recentReports: monthReports.slice(0, 5)
    })
}
