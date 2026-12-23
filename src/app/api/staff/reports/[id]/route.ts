import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getStaffPermissions } from '@/lib/permissions'
import { sendIrregularEditAlert } from '@/lib/email'
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

import { roundCents } from '@/lib/money'
import { grossRevenue } from '@/lib/metrics'
import { parseCoreAmounts, parseReportPayments, parseSaleItems, parseInventoryUsage, PAYMENT_FIELDS } from '@/lib/report-payments'
import { todayStr } from '@/lib/time'
export const dynamic = 'force-dynamic'

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
    const session = await getServerSession(authOptions)
    if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const report_id = (await params).id

    const report = await prisma.dailyReport.findFirst({
        where: { id: report_id, deleted_at: null },
        include: {
            images: true,
            store: { select: { name: true, city: true, state: true, timezone: true } },
            submitted_by: { select: { name: true, email: true } }
        }
    })

    if (!report) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    // Company scope for every role (SuperAdmin excepted): an Admin/Manager
    // from another company must not read this report.
    const reportStore = await prisma.store.findUnique({
        where: { id: report.store_id }, select: { company_id: true, timezone: true }
    })
    if (session.user.role !== 'SuperAdmin' && reportStore?.company_id !== session.user.companyId) {
        return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    // If staff, verify accessing their own store's report and only for current month
    if (session.user.role === 'Staff') {
        if (session.user.storeId !== report.store_id) {
            return NextResponse.json({ error: 'Unauthorized to view this report' }, { status: 403 })
        }
        // report_date is @db.Date: its month is the date-only month,
        // never shifted by a timezone conversion; current month is in
        // the store's timezone (lib/time todayStr).
        const reportMonth = report.report_date.toISOString().slice(0, 7)
        const currentMonth = todayStr(reportStore).slice(0, 7)
        if (reportMonth !== currentMonth) {
            return NextResponse.json({ error: 'Staff members can only access reports for the current month.' }, { status: 403 })
        }
    }

    // Sign URLs for secure viewing if AWS is configured
    if (report.images && report.images.length > 0 && process.env.AWS_S3_BUCKET_NAME && process.env.AWS_ACCESS_KEY_ID) {
        const s3 = new S3Client({
            region: process.env.AWS_REGION || 'us-east-1',
            credentials: {
                accessKeyId: process.env.AWS_ACCESS_KEY_ID,
                secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
            }
        })
        const bucketUrl = `https://${process.env.AWS_S3_BUCKET_NAME}.s3.${process.env.AWS_REGION}.amazonaws.com/`

        for (let i = 0; i < report.images.length; i++) {
            let img = report.images[i]
            if (img.image_url.startsWith(bucketUrl)) {
                const key = img.image_url.replace(bucketUrl, '')
                const command = new GetObjectCommand({
                    Bucket: process.env.AWS_S3_BUCKET_NAME,
                    Key: decodeURIComponent(key)
                })
                img.image_url = await getSignedUrl(s3, command, { expiresIn: 3600 })
            }
        }
    }

    return NextResponse.json(report)
}

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
    const session = await getServerSession(authOptions)
    if (!session?.user || session.user.role !== 'Staff') {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const perms = await getStaffPermissions(session.user.companyId)
    if (!perms.reports.edit) return NextResponse.json({ error: 'Permission denied — editing reports is disabled' }, { status: 403 })

    const report_id = (await params).id
    const store_id = session.user.storeId

    // Fetch current report to verify ownership and edit count
    const existingReport = await prisma.dailyReport.findFirst({
        where: { id: report_id, deleted_at: null },
        include: { store: true }
    })

    if (!existingReport) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (existingReport.store_id !== store_id || existingReport.store.company_id !== session.user.companyId) {
        return NextResponse.json({ error: 'Unauthorized to edit this report' }, { status: 403 })
    }
    // Membership must still be active (session storeId can be stale).
    const membership = await prisma.storeMember.findFirst({
        where: { store_id: existingReport.store_id, user_id: session.user.id, status: 'Active' },
        select: { id: true }
    })
    if (!membership) {
        return NextResponse.json({ error: 'Unauthorized to edit this report' }, { status: 403 })
    }

    const reportMonth = existingReport.report_date.toISOString().slice(0, 7)
    const currentMonth = todayStr(existingReport.store).slice(0, 7)
    if (reportMonth !== currentMonth) {
        return NextResponse.json({ error: 'Staff members can only edit reports for the current month.' }, { status: 403 })
    }

    if (existingReport.staff_edit_count >= 2) {
        return NextResponse.json({ error: 'Maximum edit limit (2) reached for this report.' }, { status: 400 })
    }

    const body = await req.json()
    const { time_in, time_out, notes, sale_items, inventory_usage } = body

    // Validated amounts (parseMoney, non-negative). Omitted fields keep
    // their existing values; total_amount stores GROSS revenue
    // (cash + card + digital), never net-of-expenses (lib/metrics).
    const core = parseCoreAmounts(body, existingReport)
    if (!core.ok) return NextResponse.json({ error: core.error }, { status: 400 })
    const payments = parseReportPayments(body, existingReport)
    if (!payments.ok) return NextResponse.json({ error: payments.error }, { status: 400 })
    const saleItems = parseSaleItems(sale_items)
    if (!saleItems.ok) return NextResponse.json({ error: saleItems.error }, { status: 400 })
    const inventoryUsage = parseInventoryUsage(inventory_usage)
    if (!inventoryUsage.ok) return NextResponse.json({ error: inventoryUsage.error }, { status: 400 })
    if (inventoryUsage.usage && inventoryUsage.usage.length > 0) {
        const items = await prisma.inventoryItem.findMany({
            where: { id: { in: inventoryUsage.usage.map(u => u.item_id) }, store_id: existingReport.store_id },
            select: { id: true }
        })
        if (items.length !== new Set(inventoryUsage.usage.map(u => u.item_id)).size) {
            return NextResponse.json({ error: 'Inventory item not found for this store' }, { status: 400 })
        }
    }
    const { cash, card, expenses, payouts } = core.values
    const total = grossRevenue({ cash_amount: cash, card_amount: card, ...payments.values })

    const changes: Record<string, unknown> = {
        cash: { old: roundCents(existingReport.cash_amount), new: cash },
        card: { old: roundCents(existingReport.card_amount), new: card },
        expenses: { old: roundCents(existingReport.expenses_amount), new: expenses },
        payouts: { old: roundCents(existingReport.payouts_amount), new: payouts },
        total: { old: roundCents(existingReport.total_amount), new: total },
        time_in: { old: existingReport.time_in, new: time_in },
        time_out: { old: existingReport.time_out, new: time_out },
        notes: { old: existingReport.notes, new: notes }
    }
    for (const field of PAYMENT_FIELDS) {
        changes[field] = { old: roundCents(existingReport[field]), new: payments.values[field] }
    }
    changes.cash_denominations = {
        old: existingReport.cash_denominations ?? null,
        new: payments.denominations,
    }

    try {
        const updatedReport = await prisma.$transaction(async (tx: any) => {
            // Update the report fields and increment the edit count
            const report = await tx.dailyReport.update({
                where: { id: report_id },
                data: {
                    cash_amount: cash,
                    card_amount: card,
                    expenses_amount: expenses,
                    payouts_amount: payouts,
                    ...payments.values,
                    cash_denominations: payments.denominations === null ? undefined
                        : (Object.keys(payments.denominations).length > 0 ? payments.denominations : null),
                    total_amount: total,
                    time_in: time_in || null,
                    time_out: time_out || null,
                    notes: notes || null,
                    staff_edit_count: { increment: 1 }
                }
            })

            // Replace sale items if provided (validated above)
            if (saleItems.items !== null) {
                await tx.saleItem.deleteMany({ where: { report_id: report_id } })
                if (saleItems.items.length > 0) {
                    await tx.saleItem.createMany({
                        data: saleItems.items.map(item => ({ report_id, ...item }))
                    })
                }
            }

            // Replace inventory usage if provided
            if (inventoryUsage.usage !== null) {
                // 1. Fetch old usages to restore inventory quantities
                const oldUsages = await tx.inventoryUsage.findMany({ where: { report_id: report_id } })
                for (const old of oldUsages) {
                    await tx.inventoryItem.update({
                        where: { id: old.item_id },
                        data: { quantity: { increment: old.quantity_used } }
                    })
                }

                // 2. Delete old usages
                await tx.inventoryUsage.deleteMany({ where: { report_id: report_id } })

                // 3. Apply new usages (items verified to belong to this store)
                if (inventoryUsage.usage.length > 0) {
                    for (const usage of inventoryUsage.usage) {
                        const qty = usage.quantity

                        await tx.inventoryUsage.create({
                            data: {
                                report_id: report_id,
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
            }

            // Log the edit using legacy EditLog
            await tx.editLog.create({
                data: {
                    report_id: report_id,
                    user_id: session.user.id,
                    changes: JSON.stringify(changes)
                }
            })

            // Log the edit using universal SystemLog
            await tx.systemLog.create({
                data: {
                    user_id: session.user.id,
                    action: 'REPORT_EDIT',
                    entity: 'DailyReport',
                    entity_id: report_id,
                    details: JSON.stringify(changes)
                }
            })

            return report
        })

        sendIrregularEditAlert({
            storeName: existingReport.store.name,
            reportDate: existingReport.report_date.toLocaleDateString('en-US', { timeZone: 'UTC' }),
            editorName: session.user.name || session.user.email || "Staff Member",
            changesText: JSON.stringify(changes, null, 2)
        })

        return NextResponse.json(updatedReport)
    } catch (err) {
        console.error('Error updating report:', err)
        return NextResponse.json({ error: 'Failed to update report' }, { status: 500 })
    }
}
