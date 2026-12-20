import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/auth'
import { parseSnoozeDays, snoozedUntil } from '@/lib/anomaly-snooze'

// PATCH /api/admin/anomalies/[id]
//   { status }                 -> status change (existing behaviour)
//   { snooze_days: 1 | 7 }     -> snooze (status unchanged, resurfaces later)
//   { snooze_days: null }      -> unsnooze (also { unsnooze: true })
// Company-scoped; Managers additionally limited to their own stores.
// Every change is audited in SystemLog in the same transaction.
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
    const session = await getServerSession(authOptions)
    if (!session?.user || (session.user.role !== 'Admin' && session.user.role !== 'Manager')) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    try {
        const { id } = await params
        const body = await req.json().catch(() => ({}))
        const isSnooze = 'snooze_days' in body || body.unsnooze === true

        const existing = await prisma.anomaly.findUnique({
            where: { id },
            include: { report: { select: { store_id: true, store: { select: { company_id: true } } } } },
        })
        if (!existing || existing.report.store.company_id !== session.user.companyId) {
            return NextResponse.json({ error: 'Not found' }, { status: 404 })
        }
        if (session.user.role === 'Manager') {
            const membership = await prisma.storeMember.findFirst({
                where: { user_id: session.user.id, store_id: existing.report.store_id, status: 'Active' },
                select: { id: true },
            })
            if (!membership) return NextResponse.json({ error: 'Not found' }, { status: 404 })
        }

        let data: Record<string, unknown>
        let action: string
        let details: Record<string, unknown>

        if (isSnooze) {
            if (body.unsnooze === true || body.snooze_days === null) {
                data = { snoozed_until: null, snoozed_by: null }
                action = 'ANOMALY_UNSNOOZE'
                details = { previous_snoozed_until: existing.snoozed_until }
            } else {
                const days = parseSnoozeDays(body.snooze_days)
                if (!days) {
                    return NextResponse.json({ error: 'snooze_days must be 1 or 7 (or null to unsnooze)' }, { status: 400 })
                }
                const until = snoozedUntil(new Date(), days)
                data = { snoozed_until: until, snoozed_by: session.user.id }
                action = 'ANOMALY_SNOOZE'
                details = { snooze_days: days, snoozed_until: until.toISOString(), previous_snoozed_until: existing.snoozed_until }
            }
        } else {
            const { status } = body
            if (!status || !['Open', 'Investigating', 'Resolved', 'Dismissed'].includes(status)) {
                return NextResponse.json({ error: 'Invalid status provided' }, { status: 400 })
            }
            data = { status }
            // Resolving/dismissing clears any snooze so a reopened anomaly
            // is not silently hidden.
            if (status === 'Resolved' || status === 'Dismissed') {
                data.snoozed_until = null
                data.snoozed_by = null
            }
            action = 'UPDATE_ANOMALY_STATUS'
            details = { old_status: existing.status, new_status: status }
        }

        const anomaly = await prisma.$transaction(async (tx) => {
            const updated = await tx.anomaly.update({ where: { id }, data })
            await tx.systemLog.create({
                data: {
                    user_id: session.user.id,
                    action,
                    entity: 'Anomaly',
                    entity_id: id,
                    details: JSON.stringify(details),
                },
            })
            return updated
        })

        return NextResponse.json(anomaly)
    } catch (error) {
        console.error('Error updating anomaly:', error)
        return NextResponse.json({ error: 'Internal server error while updating anomaly' }, { status: 500 })
    }
}
