import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import prisma from "@/lib/prisma"
import dayjs from "dayjs"
import utc from "dayjs/plugin/utc"
import timezone from "dayjs/plugin/timezone"

dayjs.extend(utc)
dayjs.extend(timezone)

import { DEFAULT_TIMEZONE, dateOnlyUtc, isReportDue, todayStr as storeTodayStr } from "@/lib/time"

const TIMEZONE = DEFAULT_TIMEZONE // company-level dates (payroll reminder)

// GET — list notifications (latest 50)
export async function GET() {
    const session = await getServerSession(authOptions)
    if (!session?.user || (session.user.role !== 'Admin' && session.user.role !== 'Manager')) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const notifications = await prisma.notification.findMany({
        where: { company_id: session.user.companyId },
        orderBy: { createdAt: 'desc' },
        take: 50
    })
    const unreadCount = await prisma.notification.count({ where: { is_read: false, company_id: session.user.companyId } })

    return NextResponse.json({ notifications, unreadCount })
}

// POST — trigger notification generation (check missing reports + unverified)
export async function POST() {
    const session = await getServerSession(authOptions)
    if (!session?.user || session.user.role !== 'Admin') {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const now = dayjs().tz(TIMEZONE)
    const todayStr = now.format('YYYY-MM-DD')
    const todayObj = new Date(`${todayStr}T00:00:00.000Z`)

    const activeStores = await prisma.store.findMany({
        where: { status: 'Active', company_id: session.user.companyId },
        select: {
            id: true, name: true, timezone: true,
            report_cutoff_time: true, report_grace_minutes: true, operating_hours: true,
        }
    })

    // Each store's "today" is its own timezone date, and it is only
    // Missing at/after its cutoff + grace (before that: Pending, no alarm).
    const nowDate = new Date()
    const storeToday = new Map(activeStores.map(s => [s.id, storeTodayStr(s, nowDate)]))
    const distinctDates = Array.from(new Set(storeToday.values()))
    const todaysReports = await prisma.dailyReport.findMany({
        where: {
            report_date: { in: distinctDates.map(d => dateOnlyUtc(d)) },
            store: { company_id: session.user.companyId },
            deleted_at: null,
        },
        select: { store_id: true, report_date: true }
    })

    const reportedKeys = new Set(todaysReports.map(r => `${r.store_id}|${r.report_date.toISOString().slice(0, 10)}`))
    const missingStores = activeStores.filter(s =>
        isReportDue(s, nowDate, storeToday.get(s.id)) &&
        !reportedKeys.has(`${s.id}|${storeToday.get(s.id)}`))

    const created = []

    // Create one notification per missing store (if not already created today)
    for (const store of missingStores) {
        const existing = await prisma.notification.findFirst({
            where: {
                company_id: session.user.companyId,
                type: 'MISSING_REPORT',
                store_id: store.id,
                createdAt: { gte: todayObj }
            }
        })
        if (!existing) {
            const n = await prisma.notification.create({
                data: {
                    company_id: session.user.companyId,
                    type: 'MISSING_REPORT',
                    title: `Missing Report — ${store.name}`,
                    message: `${store.name} has not submitted a daily report for ${storeToday.get(store.id)}.`,
                    store_id: store.id
                }
            })
            created.push(n)
        }
    }

    // Unverified report count alert
    const unverifiedCount = await prisma.dailyReport.count({ where: { status: 'Submitted', store: { company_id: session.user.companyId } } })
    if (unverifiedCount > 0) {
        const existing = await prisma.notification.findFirst({
            where: { company_id: session.user.companyId, type: 'UNVERIFIED_REPORT', createdAt: { gte: todayObj } }
        })
        if (!existing) {
            const n = await prisma.notification.create({
                data: {
                    company_id: session.user.companyId,
                    type: 'UNVERIFIED_REPORT',
                    title: `${unverifiedCount} Reports Awaiting Verification`,
                    message: `There are ${unverifiedCount} submitted reports that have not been verified yet.`
                }
            })
            created.push(n)
        }
    }

    // Payroll reminder — 1st or 15th of month
    const dayOfMonth = now.date()
    if (dayOfMonth === 1 || dayOfMonth === 15) {
        const existing = await prisma.notification.findFirst({
            where: { company_id: session.user.companyId, type: 'PAYROLL_DUE', createdAt: { gte: todayObj } }
        })
        if (!existing) {
            const n = await prisma.notification.create({
                data: {
                    company_id: session.user.companyId,
                    type: 'PAYROLL_DUE',
                    title: 'Payroll Review Reminder',
                    message: `Today is the ${dayOfMonth === 1 ? '1st' : '15th'} — please review and process payroll for staff.`
                }
            })
            created.push(n)
        }
    }

    return NextResponse.json({ created: created.length, notifications: created })
}

// PATCH — mark all as read
export async function PATCH() {
    const session = await getServerSession(authOptions)
    if (!session?.user || (session.user.role !== 'Admin' && session.user.role !== 'Manager')) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    await prisma.notification.updateMany({
        where: { is_read: false, company_id: session.user.companyId },
        data: { is_read: true }
    })

    return NextResponse.json({ success: true })
}
