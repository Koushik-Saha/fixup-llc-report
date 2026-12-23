import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { todayStr } from '@/lib/time'

export const dynamic = 'force-dynamic'

// Bulk-verify with period-lock awareness (Batch B):
// - Only 'Submitted' reports in stores the actor may access (Admin: own
//   company; Manager: own active memberships within the company) verify.
// - Period-locked reports (report month before the current month in the
//   store's timezone) are SKIPPED by default — never silently verified —
//   and returned in `skippedLockedIds` so the UI can ask explicitly.
// - An Admin may then re-send with { confirm_period_locked: true,
//   override_reason: "..." } to verify them; the reason is audit-logged.
//   Managers can never bulk-verify period-locked reports (mirrors the
//   PATCH period lock). Single status-only verify of an old report via
//   PATCH /api/admin/reports/[id] remains available as before.
// - Ids that are missing / already verified / foreign are reported only as
//   a count (`skippedOtherCount`), without revealing which case applies.
export async function PATCH(req: Request) {
    const session = await getServerSession(authOptions)
    if (!session?.user || (session.user.role !== 'Admin' && session.user.role !== 'Manager')) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    try {
        const body = await req.json()
        const { reportIds } = body
        const confirmPeriodLocked = body.confirm_period_locked === true || body.confirmPeriodLocked === true
        const overrideReason = typeof (body.override_reason ?? body.overrideReason ?? body.reason) === 'string'
            ? (body.override_reason ?? body.overrideReason ?? body.reason).trim() : ''

        if (!reportIds || !Array.isArray(reportIds) || reportIds.length === 0
            || !reportIds.every((id: unknown) => typeof id === 'string')) {
            return NextResponse.json({ error: 'No reports selected for verification' }, { status: 400 })
        }
        const requestedIds = [...new Set(reportIds as string[])]

        if (confirmPeriodLocked && session.user.role !== 'Admin') {
            return NextResponse.json({
                error: 'Period locked: only an Admin can bulk-verify reports from before the current month.',
                code: 'PERIOD_LOCKED',
            }, { status: 403 })
        }
        if (confirmPeriodLocked && !overrideReason) {
            return NextResponse.json({
                error: 'override_reason is required to bulk-verify period-locked reports.',
                code: 'OVERRIDE_REASON_REQUIRED',
            }, { status: 400 })
        }

        // Stores the actor may access, always company-scoped.
        let allowedStoreIds: string[] = []
        if (session.user.role === 'Manager') {
            const memberships = await prisma.storeMember.findMany({
                where: {
                    user_id: session.user.id, status: 'Active',
                    store: { company_id: session.user.companyId },
                },
                select: { store_id: true }
            })
            allowedStoreIds = memberships.map(m => m.store_id)
        } else {
            const companyStores = await prisma.store.findMany({
                where: { company_id: session.user.companyId },
                select: { id: true }
            })
            allowedStoreIds = companyStores.map(s => s.id)
        }

        if (allowedStoreIds.length === 0) {
            return NextResponse.json({ error: 'No authorized stores available for verification' }, { status: 403 })
        }

        const candidates = await prisma.dailyReport.findMany({
            where: {
                id: { in: requestedIds },
                status: 'Submitted',
                store_id: { in: allowedStoreIds },
                deleted_at: null,
            },
            select: {
                id: true, report_date: true,
                store: { select: { timezone: true } },
            },
        })

        const now = new Date()
        const lockedIds: string[] = []
        const verifiableIds: string[] = []
        for (const report of candidates) {
            const reportMonth = report.report_date.toISOString().slice(0, 7)
            const currentMonth = todayStr(report.store, now).slice(0, 7)
            if (reportMonth < currentMonth && !confirmPeriodLocked) lockedIds.push(report.id)
            else verifiableIds.push(report.id)
        }
        const skippedOtherCount = requestedIds.length - candidates.length

        let verifiedCount = 0
        if (verifiableIds.length > 0) {
            // Re-check status/store in the update itself (race-safe).
            const updateResult = await prisma.dailyReport.updateMany({
                where: {
                    id: { in: verifiableIds },
                    status: 'Submitted',
                    store_id: { in: allowedStoreIds },
                    deleted_at: null,
                },
                data: { status: 'Verified' }
            })
            verifiedCount = updateResult.count
        }

        if (verifiedCount > 0 || lockedIds.length > 0) {
            await prisma.systemLog.create({
                data: {
                    user_id: session.user.id,
                    action: 'BULK_VERIFY_REPORTS',
                    entity: 'DailyReport',
                    entity_id: 'bulk',
                    details: JSON.stringify({
                        verified_count: verifiedCount,
                        verified_ids: verifiableIds,
                        skipped_locked_ids: lockedIds,
                        skipped_other_count: skippedOtherCount,
                        requested_ids: requestedIds,
                        period_lock_override: confirmPeriodLocked,
                        override_reason: confirmPeriodLocked ? overrideReason : null,
                    })
                }
            })
        }

        return NextResponse.json({
            message: `Successfully verified ${verifiedCount} reports.`
                + (lockedIds.length > 0
                    ? ` ${lockedIds.length} period-locked report(s) were skipped (before the current month).`
                    : ''),
            count: verifiedCount,
            verifiedIds: verifiableIds,
            skippedLockedIds: lockedIds,
            skippedLockedCount: lockedIds.length,
            skippedOtherCount,
        })

    } catch (err) {
        console.error('Error during bulk verification:', err)
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
    }
}
