import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth/next'
import { authOptions } from '@/lib/auth'
import { clampPagination } from '@/lib/pagination'
import { groupAnomaliesByStoreDay, parseSnoozeFilter, snoozeWhere } from '@/lib/anomaly-snooze'

export const dynamic = 'force-dynamic'

// GET /api/admin/anomalies
//   ?status=Open|Investigating|Resolved|Dismissed|All (default Open)
//   ?snoozed=exclude|only|include (default exclude: snoozed anomalies are
//     hidden from the inbox until snoozed_until passes)
//   ?severity=High|Medium|Low   ?storeId=…   ?page=&limit= (limit ≤ 100)
// Response includes server-side store/day `groups` over the FULL filtered
// set (bounded scan, `groupsTruncated` flags the cap), not just this page.
export async function GET(req: Request) {
    const session = await getServerSession(authOptions)
    if (!session?.user || (session.user.role !== 'Admin' && session.user.role !== 'Manager')) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    try {
        const { searchParams } = new URL(req.url)
        const { page, limit, skip } = clampPagination(searchParams, { defaultLimit: 50, maxLimit: 100 })
        const status = searchParams.get('status') || 'Open'
        const severity = searchParams.get('severity')
        const storeId = searchParams.get('storeId')
        const snoozed = parseSnoozeFilter(searchParams.get('snoozed'))

        let allowedStoreIds: string[] | null = null
        if (session.user.role === 'Manager') {
            const memberships = await prisma.storeMember.findMany({
                where: { user_id: session.user.id, status: 'Active' },
                select: { store_id: true }
            })
            allowedStoreIds = memberships.map(m => m.store_id)
            if (allowedStoreIds.length === 0) {
                return NextResponse.json({ data: [], groups: [], pagination: { total: 0, page: 1, totalPages: 0 } })
            }
        }

        const where: any = {
            report: { store: { company_id: session.user.companyId } },
            ...snoozeWhere(snoozed),
        }
        if (status && status !== 'All') where.status = status
        if (severity && ['High', 'Medium', 'Low'].includes(severity)) where.severity = severity
        if (storeId) where.report.store_id = storeId
        if (allowedStoreIds) where.report.store_id = { in: allowedStoreIds }

        const GROUP_SCAN_CAP = 5000
        const [total, anomalies, groupRows] = await prisma.$transaction([
            prisma.anomaly.count({ where }),
            prisma.anomaly.findMany({
                where,
                skip,
                take: limit,
                orderBy: { createdAt: 'desc' },
                include: {
                    report: {
                        include: {
                            store: { select: { id: true, name: true, timezone: true } },
                            submitted_by: { select: { name: true } }
                        }
                    }
                }
            }),
            prisma.anomaly.findMany({
                where,
                take: GROUP_SCAN_CAP,
                orderBy: { createdAt: 'desc' },
                select: {
                    severity: true, status: true, createdAt: true,
                    report: { select: { report_date: true, store: { select: { name: true } } } },
                },
            }),
        ])

        return NextResponse.json({
            data: anomalies,
            groups: groupAnomaliesByStoreDay(groupRows),
            groupsTruncated: total > GROUP_SCAN_CAP,
            pagination: { total, page, totalPages: Math.ceil(total / limit) }
        })
    } catch (error) {
        console.error('Error fetching anomalies:', error)
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
    }
}
