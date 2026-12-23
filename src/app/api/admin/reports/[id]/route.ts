import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/auth'
import { sendIrregularEditAlert } from '@/lib/email'
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { evaluateReportForAnomalies } from '@/lib/anomaly-engine'
import { roundCents } from '@/lib/money'
import { grossRevenue } from '@/lib/metrics'
import { parseCoreAmounts, parseReportPayments, parseSaleItems, parseInventoryUsage, PAYMENT_FIELDS } from '@/lib/report-payments'
import { storeTimezone, todayStr } from '@/lib/time'

export const dynamic = 'force-dynamic'

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
    const session = await getServerSession(authOptions)
    if (!session?.user || (session.user.role !== 'Admin' && session.user.role !== 'Manager')) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const id = (await params).id

    const report = await prisma.dailyReport.findFirst({
        where: { id, store: { company_id: session.user.companyId }, deleted_at: null },
        include: {
            images: true,
            sale_items: true,
            store: { select: { name: true, city: true, state: true } },
            submitted_by: { select: { name: true, email: true } },
            assignees: { select: { id: true, name: true, role: true } },
            edit_logs: {
                orderBy: { createdAt: 'desc' },
                include: {
                    user: { select: { name: true, role: true } }
                }
            }
        }
    })

    if (!report) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    if (session.user.role === 'Manager') {
        const isMember = await prisma.storeMember.findFirst({
            where: { store_id: report.store_id, user_id: session.user.id, status: 'Active' }
        })
        if (!isMember) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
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
            let img: any = report.images[i]
            img.raw_url = img.image_url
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

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
    const session = await getServerSession(authOptions)
    if (!session?.user || (session.user.role !== 'Admin' && session.user.role !== 'Manager')) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const id = (await params).id

    const body = await req.json()
    const { status, cash_amount, card_amount, time_in, time_out, notes, keptImageIds, newImageUrls, sale_items, inventory_usage, staff_ids } = body
    const editReason = typeof (body.edit_reason ?? body.editReason ?? body.reason) === 'string'
        ? (body.edit_reason ?? body.editReason ?? body.reason).trim() : ''

    try {
        const existingReport = await prisma.dailyReport.findFirst({
            where: { id, store: { company_id: session.user.companyId }, deleted_at: null },
            include: { images: true, store: true }
        })
        if (!existingReport) return NextResponse.json({ error: 'Not found' }, { status: 404 })

        if (session.user.role === 'Manager') {
            const isMember = await prisma.storeMember.findFirst({
                where: { store_id: existingReport.store_id, user_id: session.user.id, status: 'Active' }
            })
            if (!isMember) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 })
        }

        // ── Verified-edit guardrails (TRUST) ────────────────────────────────
        // Amount edits to a Verified report, and any status change away from
        // Verified, require an edit_reason (recorded in EditLog/SystemLog).
        // Period lock: amount edits to a report from before the current
        // month (store timezone) are locked — Managers cannot edit them at
        // all; Admins may override only with an edit_reason. Status-only
        // verify/correction-request of an unverified old report stays open
        // so late verification and the staff correction flow are not broken
        // (staff themselves can only edit current-month reports).
        // An edit touching any amount (incl. only payment-method fields)
        // counts as an amount edit for the verified/period-lock guards.
        const isAmountEdit = (cash_amount !== undefined && card_amount !== undefined)
            || PAYMENT_FIELDS.some(f => body[f] !== undefined)
            || body.cash_denominations !== undefined
            || body.expenses_amount !== undefined || body.payouts_amount !== undefined
        const isVerified = existingReport.status === 'Verified'
        const reportMonth = existingReport.report_date.toISOString().slice(0, 7)
        const currentMonth = todayStr(existingReport.store).slice(0, 7)
        const periodLocked = reportMonth < currentMonth
        const statusChangeFromVerified = !isAmountEdit && isVerified && !!status && status !== existingReport.status

        if (isAmountEdit && periodLocked && session.user.role !== 'Admin') {
            return NextResponse.json({
                error: 'Period locked: reports from before the current month can only be edited by an Admin with an edit reason.',
                code: 'PERIOD_LOCKED'
            }, { status: 403 })
        }
        if (statusChangeFromVerified && periodLocked && session.user.role !== 'Admin') {
            return NextResponse.json({
                error: 'Period locked: a Verified report from before the current month can only be changed by an Admin with an edit reason.',
                code: 'PERIOD_LOCKED'
            }, { status: 403 })
        }
        const reasonRequired =
            (isAmountEdit && (isVerified || periodLocked)) || statusChangeFromVerified
        if (reasonRequired && !editReason) {
            return NextResponse.json({
                error: isVerified
                    ? 'edit_reason is required when editing a Verified report.'
                    : 'edit_reason is required to override the period lock for a report from before the current month.',
                code: 'EDIT_REASON_REQUIRED'
            }, { status: 400 })
        }

        if (isAmountEdit) {
            // Admin is editing the actual amounts and images.
            // Cent-rounded via lib/money; total_amount = GROSS revenue
            // (cash + card + digital), the shared definition in lib/metrics.
            // Omitted fields keep existing values (old clients must not
            // zero payment fields they don't know about).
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
            // Assigned staff must belong to this company (assignees.set with
            // foreign ids would otherwise link another tenant's users).
            if (staff_ids && Array.isArray(staff_ids) && staff_ids.length > 0) {
                const users = await prisma.user.findMany({
                    where: { id: { in: staff_ids }, company_id: session.user.companyId, status: 'Active' },
                    select: { id: true }
                })
                if (users.length !== new Set(staff_ids).size) {
                    return NextResponse.json({ error: 'Some assigned users were not found or are inactive in your company.' }, { status: 400 })
                }
            }
            const { cash, card, expenses, payouts } = core.values
            const total = grossRevenue({ cash_amount: cash, card_amount: card, ...payments.values })

            let imagesChanged = false
            const existingImageIds = existingReport.images.map((img: any) => img.id)

            // Check if any old images were removed
            if (keptImageIds) {
                if (existingImageIds.length !== keptImageIds.length) imagesChanged = true
            }

            // Check if any new images were added
            if (newImageUrls && newImageUrls.length > 0) {
                imagesChanged = true
            }

            // Before/after audit payload (EditLog + SystemLog below).
            const changes: any = {
                cash: { old: roundCents(existingReport.cash_amount), new: cash },
                card: { old: roundCents(existingReport.card_amount), new: card },
                expenses: { old: roundCents(existingReport.expenses_amount), new: expenses },
                payouts: { old: roundCents(existingReport.payouts_amount), new: payouts },
                total: { old: roundCents(existingReport.total_amount), new: total },
                status: { old: existingReport.status, new: status || existingReport.status },
                time_in: { old: existingReport.time_in, new: time_in },
                time_out: { old: existingReport.time_out, new: time_out },
                notes: { old: existingReport.notes, new: notes },
                edit_reason: editReason || null,
                was_verified: isVerified,
                period_locked: periodLocked,
                period_lock_override: periodLocked && session.user.role === 'Admin',
                store_timezone: storeTimezone(existingReport.store)
            }

            for (const field of PAYMENT_FIELDS) {
                changes[field] = { old: roundCents(existingReport[field]), new: payments.values[field] }
            }
            changes.cash_denominations = {
                old: existingReport.cash_denominations ?? null,
                new: payments.denominations,
            }
            if (imagesChanged) {
                changes.images = "Modified (Images Added/Removed)"
            }

            const updatedReport = await prisma.$transaction(async (tx: any) => {
                const report = await tx.dailyReport.update({
                    where: { id },
                    data: {
                        status: status || existingReport.status,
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
                        ...(staff_ids && Array.isArray(staff_ids) && staff_ids.length > 0 ? {
                            assignees: {
                                set: staff_ids.map((uid: string) => ({ id: uid }))
                            }
                        } : {})
                    }
                })

                // Replace inventory usage if provided
                if (inventoryUsage.usage !== null) {
                    // 1. Fetch old usages to restore inventory quantities
                    const oldUsages = await tx.inventoryUsage.findMany({ where: { report_id: id } })
                    for (const old of oldUsages) {
                        await tx.inventoryItem.update({
                            where: { id: old.item_id },
                            data: { quantity: { increment: old.quantity_used } }
                        })
                    }

                    // 2. Delete old usages
                    await tx.inventoryUsage.deleteMany({ where: { report_id: id } })

                    // 3. Apply new usages (items verified for this store)
                    if (inventoryUsage.usage.length > 0) {
                        for (const usage of inventoryUsage.usage) {
                            const qty = usage.quantity

                            await tx.inventoryUsage.create({
                                data: {
                                    report_id: id,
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

                if (saleItems.items !== null) {
                    await tx.saleItem.deleteMany({ where: { report_id: id } })
                    if (saleItems.items.length > 0) {
                        await tx.saleItem.createMany({
                            data: saleItems.items.map(item => ({ report_id: id, ...item }))
                        })
                    }
                }

                // Handle Image Deletions
                if (keptImageIds) {
                    await tx.reportImage.deleteMany({
                        where: {
                            report_id: id,
                            id: { notIn: keptImageIds }
                        }
                    })
                }

                // Handle Image Additions
                if (newImageUrls && newImageUrls.length > 0) {
                    await tx.reportImage.createMany({
                        data: newImageUrls.map((url: string) => ({
                            report_id: id,
                            image_url: url
                        }))
                    })
                }

                await tx.editLog.create({
                    data: {
                        report_id: id,
                        user_id: session.user.id,
                        changes: JSON.stringify(changes)
                    }
                })

                await tx.systemLog.create({
                    data: {
                        user_id: session.user.id,
                        action: 'REPORT_EDIT',
                        entity: 'DailyReport',
                        entity_id: id,
                        details: JSON.stringify(changes)
                    }
                })
                return report
            })

            sendIrregularEditAlert({
                storeName: existingReport.store.name,
                reportDate: existingReport.report_date.toLocaleDateString('en-US', { timeZone: 'UTC' }),
                editorName: session.user.name || session.user.email || "Admin User",
                changesText: JSON.stringify(changes, null, 2)
            })

            evaluateReportForAnomalies(updatedReport.id).catch(console.error)

            return NextResponse.json(updatedReport)
        } else {
            // Admin is just updating status (Verify / Correction Requested).
            // Before/after + edit_reason are audited in EditLog and SystemLog.
            const statusChanges = {
                status: { old: existingReport.status, new: status },
                edit_reason: editReason || null,
                was_verified: isVerified,
                period_locked: periodLocked,
                period_lock_override: periodLocked && session.user.role === 'Admin'
            }
            const transaction = await prisma.$transaction(async (tx: any) => {
                const report = await tx.dailyReport.update({
                    where: { id },
                    data: { status }
                })

                await tx.editLog.create({
                    data: {
                        report_id: id,
                        user_id: session.user.id,
                        changes: JSON.stringify(statusChanges)
                    }
                })
                await tx.systemLog.create({
                    data: {
                        user_id: session.user.id,
                        action: 'REPORT_STATUS_UPDATE',
                        entity: 'DailyReport',
                        entity_id: id,
                        details: JSON.stringify(statusChanges)
                    }
                })
                return report
            })

            evaluateReportForAnomalies(transaction.id).catch(console.error)

            return NextResponse.json(transaction, { status: 200 })
        }
    } catch (error: any) {
        console.error(error)
        return NextResponse.json({ error: 'Failed to update report' }, { status: 500 })
    }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
    const session = await getServerSession(authOptions)
    if (!session?.user || session.user.role !== 'Admin') {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const id = (await params).id

    // Reason may arrive as JSON body { delete_reason | edit_reason | reason },
    // ?reason= query param, or x-delete-reason header (DELETE bodies are
    // dropped by some proxies, hence the fallbacks).
    let deleteReason = ''
    try {
        const body = await req.clone().json().catch(() => null)
        const raw = body?.delete_reason ?? body?.edit_reason ?? body?.reason
        if (typeof raw === 'string') deleteReason = raw.trim()
    } catch { /* no body */ }
    if (!deleteReason) {
        deleteReason = (new URL(req.url).searchParams.get('reason')
            || req.headers.get('x-delete-reason') || '').trim()
    }

    try {
        const existingReport = await prisma.dailyReport.findFirst({
            where: { id, store: { company_id: session.user.companyId }, deleted_at: null },
            include: { store: true }
        })

        if (!existingReport) {
            return NextResponse.json({ error: 'Report not found' }, { status: 404 })
        }

        // Verified / period-locked guard (mirrors PATCH): deleting a Verified
        // report, or any report from before the current month (store
        // timezone), requires a reason, recorded in the audit log. Ordinary
        // current-month unverified deletes keep working with no reason.
        const isVerified = existingReport.status === 'Verified'
        const reportMonth = existingReport.report_date.toISOString().slice(0, 7)
        const currentMonth = todayStr(existingReport.store).slice(0, 7)
        const periodLocked = reportMonth < currentMonth
        if ((isVerified || periodLocked) && !deleteReason) {
            return NextResponse.json({
                error: isVerified
                    ? 'delete_reason is required when deleting a Verified report.'
                    : 'delete_reason is required when deleting a report from before the current month (period locked).',
                code: 'DELETE_REASON_REQUIRED',
                was_verified: isVerified,
                period_locked: periodLocked,
            }, { status: 400 })
        }

        await prisma.$transaction([
            prisma.dailyReport.update({
                where: { id },
                data: { deleted_at: new Date() }
            }),
            prisma.systemLog.create({
                data: {
                    user_id: session.user.id,
                    action: 'REPORT_DELETE',
                    entity: 'DailyReport',
                    entity_id: id,
                    details: JSON.stringify({
                        store: existingReport.store_id,
                        report_date: existingReport.report_date,
                        status: existingReport.status,
                        cash: roundCents(existingReport.cash_amount),
                        card: roundCents(existingReport.card_amount),
                        total: roundCents(existingReport.total_amount),
                        delete_reason: deleteReason || null,
                        was_verified: isVerified,
                        period_locked: periodLocked,
                        store_timezone: storeTimezone(existingReport.store),
                    })
                }
            })
        ])

        return NextResponse.json({ success: true })
    } catch (error: any) {
        console.error('Delete error:', error)
        return NextResponse.json({ error: 'Failed to delete report' }, { status: 500 })
    }
}
