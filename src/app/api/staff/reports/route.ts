import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getStaffPermissions } from '@/lib/permissions'
import { sendDailySummary } from '@/lib/email'
import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import timezone from 'dayjs/plugin/timezone'
import { evaluateReportForAnomalies } from '@/lib/anomaly-engine'
import { fromCents, toCents } from '@/lib/money'
import { grossRevenue, grossRevenueCents, digitalPaymentsCents, REPORT_AMOUNT_SELECT } from '@/lib/metrics'
import { parseCoreAmounts, parseReportPayments, parseSaleItems, parseInventoryUsage } from '@/lib/report-payments'
import { todayStr, addDaysStr, parseDateStr } from '@/lib/time'

dayjs.extend(utc)
dayjs.extend(timezone)

import { storeTimezone } from '@/lib/time'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
    const session = await getServerSession(authOptions)
    if (!session?.user || session.user.role !== 'Staff') {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const perms = await getStaffPermissions(session.user.companyId)
    if (!perms.reports.submit) return NextResponse.json({ error: 'Permission denied' }, { status: 403 })

    const body = await req.json()
    const { store_id, report_date, time_in, time_out, notes, imageUrls, sale_items, inventory_usage } = body

    const memberships = await prisma.storeMember.findMany({
        where: { user_id: session.user.id, status: 'Active' },
        select: { store_id: true, store: { select: { timezone: true } } }
    })

    if (memberships.length === 0) {
        return NextResponse.json({ error: 'No active store assigned to you' }, { status: 403 })
    }

    let finalStoreId = store_id || req.headers.get('cookie')?.split('; ').find(row => row.startsWith('activeStoreId='))?.split('=')[1]
    if (!finalStoreId) {
        finalStoreId = memberships[0].store_id
    } else if (!memberships.some(m => m.store_id === finalStoreId)) {
        return NextResponse.json({ error: 'You are not assigned to the selected store' }, { status: 403 })
    }
    const storeId = finalStoreId

    // Store must be active and in the actor's company (membership alone is
    // not proof after a transfer/deactivation).
    const targetStore = await prisma.store.findFirst({
        where: { id: storeId, company_id: session.user.companyId, status: 'Active' }
    })
    if (!targetStore) {
        return NextResponse.json({ error: 'Store not found, inactive, or unauthorized' }, { status: 404 })
    }

    // All amounts validated via parseMoney (integer cents); omitted payment
    // fields default to 0 so old clients keep working. total_amount stores
    // GROSS revenue = cash + card + digital payments (lib/metrics).
    const core = parseCoreAmounts(body)
    if (!core.ok) return NextResponse.json({ error: core.error }, { status: 400 })
    const payments = parseReportPayments(body)
    if (!payments.ok) return NextResponse.json({ error: payments.error }, { status: 400 })
    const saleItems = parseSaleItems(sale_items)
    if (!saleItems.ok) return NextResponse.json({ error: saleItems.error }, { status: 400 })
    const inventoryUsage = parseInventoryUsage(inventory_usage)
    if (!inventoryUsage.ok) return NextResponse.json({ error: inventoryUsage.error }, { status: 400 })
    if (inventoryUsage.usage && inventoryUsage.usage.length > 0) {
        const items = await prisma.inventoryItem.findMany({
            where: { id: { in: inventoryUsage.usage.map(u => u.item_id) }, store_id: storeId },
            select: { id: true }
        })
        if (items.length !== new Set(inventoryUsage.usage.map(u => u.item_id)).size) {
            return NextResponse.json({ error: 'Inventory item not found for this store' }, { status: 400 })
        }
    }
    const { cash, card, expenses, payouts } = core.values
    const total = grossRevenue({ cash_amount: cash, card_amount: card, ...payments.values })
    const netCash = fromCents(toCents(cash) - toCents(expenses) - toCents(payouts))

    // Today/yesterday in the STORE's timezone (lib/time), not hard-coded LA.
    const storeTodayStr = todayStr(targetStore)
    const yesterdayStr = addDaysStr(storeTodayStr, -1)

    const targetDateStr = report_date ? String(report_date).split('T')[0] : storeTodayStr
    if (!parseDateStr(targetDateStr)) {
        return NextResponse.json({ error: 'report_date must be a valid YYYY-MM-DD date.' }, { status: 400 })
    }
    
    // Explicitly construct purely local Date object at midnight to avoid timezone shifting
    // E.g., Date("2026-03-07T00:00:00") aligns nicely with Prisma db.Date insertions
    const reportDateObj = new Date(`${targetDateStr}T00:00:00`)

    if (targetDateStr !== storeTodayStr && targetDateStr !== yesterdayStr) {
        return NextResponse.json({ error: 'You may only submit reports for Today or Yesterday. Please contact an Administrator.' }, { status: 400 })
    }

    // Use targetDateStr for messaging
    const dateString = targetDateStr

    // Check if report already exists for the specific target date
    const existingReport = await prisma.dailyReport.findUnique({
        where: {
            store_id_report_date: {
                store_id: storeId,
                report_date: reportDateObj
            }
        }
    })

    if (existingReport) {
        return NextResponse.json({ error: `A report for ${dateString} has already been submitted for this store.` }, { status: 400 })
    }

    try {
        // We use a transaction to create the report and the images together
        const report = await prisma.$transaction(async (tx: any) => {
            const newReport = await tx.dailyReport.create({
                data: {
                    store_id: storeId,
                    report_date: reportDateObj,
                    submitted_by_user_id: session.user.id,
                    assignees: {
                        connect: { id: session.user.id }
                    },
                    cash_amount: cash,
                    card_amount: card,
                    expenses_amount: expenses,
                    payouts_amount: payouts,
                    ...payments.values,
                    cash_denominations: payments.denominations && Object.keys(payments.denominations).length > 0
                        ? payments.denominations : undefined,
                    total_amount: total,
                    time_in: time_in || null,
                    time_out: time_out || null,
                    notes: notes || null,
                    status: 'Submitted',
                    sale_items: saleItems.items && saleItems.items.length > 0 ? {
                        create: saleItems.items
                    } : undefined
                }
            })

            // Process Inventory Usage (items verified to belong to this store)
            if (inventoryUsage.usage && inventoryUsage.usage.length > 0) {
                for (const usage of inventoryUsage.usage) {
                    const qty = usage.quantity

                    await tx.inventoryUsage.create({
                        data: {
                            report_id: newReport.id,
                            item_id: usage.item_id,
                            quantity_used: qty
                        }
                    })

                    await tx.inventoryItem.update({
                        where: { id: usage.item_id },
                        data: { quantity: { decrement: qty } }
                    })
                }
            }

            if (imageUrls && imageUrls.length > 0) {
                await tx.reportImage.createMany({
                    data: imageUrls.map((url: string) => ({
                        report_id: newReport.id,
                        image_url: url
                    }))
                })
            }

            await tx.systemLog.create({
                data: {
                    user_id: session.user.id,
                    action: 'REPORT_CREATE',
                    entity: 'DailyReport',
                    entity_id: newReport.id,
                    details: JSON.stringify({ cash: newReport.cash_amount, card: newReport.card_amount, digital: fromCents(digitalPaymentsCents(newReport)), total: newReport.total_amount, refunds: newReport.refunds, tax_collected: newReport.tax_collected, tips: newReport.tips })
                }
            })

            sendDailySummary({
                storeName: targetStore.name,
                reportDate: reportDateObj.toLocaleDateString('en-US', { timeZone: 'UTC' }),
                netCash,
                cardAmount: card,
                // Deposit = net cash + card + digital (gross minus expenses/payouts).
                totalDeposit: fromCents(toCents(netCash) + toCents(card) + digitalPaymentsCents(payments.values)),
                notes: notes || null
            })

            return newReport
        })

        // Fire and forget anomaly evaluation
        evaluateReportForAnomalies(report.id).catch(console.error)

        return NextResponse.json(report, { status: 201 })
    } catch (error: any) {
        console.error('Error creating report:', error)
        // To handle unique constraint technically just in case of race condition
        if (error.code === 'P2002') {
            return NextResponse.json({ error: 'Report already exists for today' }, { status: 400 })
        }
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
    }
}

export async function GET(req: Request) {
    const session = await getServerSession(authOptions)
    if (!session?.user || session.user.role !== 'Staff') {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const perms = await getStaffPermissions(session.user.companyId)
    if (!perms.reports.view_history) return NextResponse.json({ error: 'Permission denied' }, { status: 403 })

    const { searchParams } = new URL(req.url)
    const limit = Math.min(100, Math.max(1, Number(searchParams.get('limit')) || 30))
    const page = Math.max(1, Number(searchParams.get('page')) || 1)
    const targetStoreId = searchParams.get('store_id') || req.headers.get('cookie')?.split('; ').find(row => row.startsWith('activeStoreId='))?.split('=')[1]

    const memberships = await prisma.storeMember.findMany({
        where: { user_id: session.user.id, status: 'Active' },
        select: { store_id: true }
    })

    if (memberships.length === 0) {
        return NextResponse.json({ error: 'No active store assigned' }, { status: 403 })
    }

    let finalStoreId = targetStoreId
    if (!finalStoreId) {
        finalStoreId = memberships[0].store_id
    } else if (!memberships.some(m => m.store_id === finalStoreId)) {
        return NextResponse.json({ error: 'You are not assigned to the selected store' }, { status: 403 })
    }
    const storeId = finalStoreId

    const store = await prisma.store.findUnique({ where: { id: storeId } })
    if (!store) {
        return NextResponse.json({ error: 'Store not found' }, { status: 404 })
    }

    const TIMEZONE = storeTimezone(store)
    const nowTz = dayjs().tz(TIMEZONE)
    const SYSTEM_EPOCH = dayjs.tz('2026-03-01T00:00:00', TIMEZONE)
    const monthStart = nowTz.startOf('month')
    const effectiveStart = monthStart.isBefore(SYSTEM_EPOCH) ? SYSTEM_EPOCH : monthStart

    const totalDays = Math.max(1, nowTz.startOf('day').diff(effectiveStart.startOf('day'), 'day') + 1);
    const totalPages = Math.ceil(totalDays / limit)

    // Generate dates based on page offset within the current month
    const end = nowTz.subtract((page - 1) * limit, 'day').startOf('day')
    const start = end.subtract(limit - 1, 'day').startOf('day')

    const dates: string[] = []
    for (let d = end; d.isAfter(start) || d.isSame(start, 'day'); d = d.subtract(1, 'day')) {
        if (d.isBefore(effectiveStart, 'day')) break;
        dates.push(d.format('YYYY-MM-DD'))
    }

    if (dates.length === 0) {
        return NextResponse.json({
            data: [],
            pagination: {
                total: totalDays,
                page,
                totalPages: Math.max(1, totalPages)
            }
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
                ...REPORT_AMOUNT_SELECT,
                total_amount: true,
                cash_float: true,
                cash_denominations: true,
                status: true,
                staff_edit_count: true,
                store: {
                    select: {
                        name: true
                    }
                }
            }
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
            select: { amount: true, expense_date: true }
        })
    ])

    const reportMap = new Map()
    reports.forEach(r => reportMap.set(r.report_date.toISOString().split('T')[0], r))

    const adminExpMap = new Map()
    adminExpenses.forEach(e => {
        const dateKey = e.expense_date.toISOString().split('T')[0]
        adminExpMap.set(dateKey, (adminExpMap.get(dateKey) || 0) + Number(e.amount))
    })

    const finalData = dates.map(dateStr => {
        const adminExp = adminExpMap.get(dateStr) || 0
        if (reportMap.has(dateStr)) {
            const r = reportMap.get(dateStr)
            return { 
                ...r, 
                total_amount: fromCents(grossRevenueCents(r)), // gross incl. digital
                admin_expenses_amount: adminExp 
            }
        }
        return {
            id: `missing-${dateStr}`,
            report_date: new Date(`${dateStr}T00:00:00.000Z`),
            cash_amount: null,
            card_amount: null,
            total_amount: null,
            expenses_amount: null,
            payouts_amount: null,
            admin_expenses_amount: adminExp,
            status: 'Missing',
            staff_edit_count: 0,
            store: {
                name: store?.name || 'Store'
            }
        }
    })

    return NextResponse.json({
        data: finalData,
        pagination: {
            total: totalDays,
            page,
            totalPages: Math.max(1, totalPages)
        }
    })
}
