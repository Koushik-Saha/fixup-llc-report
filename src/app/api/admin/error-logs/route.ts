import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { clampPagination } from '@/lib/pagination'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
    const session = await getServerSession(authOptions)
    if (session?.user?.role !== 'Admin') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { searchParams } = new URL(req.url)
    const { page, limit } = clampPagination(searchParams, { defaultLimit: 50, maxLimit: 100 })

    const logs = await prisma.errorLog.findMany({
        where: { company_id: session.user.companyId },
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: (page - 1) * limit,
        include: {
            user: { select: { name: true, email: true } },
        }
    })

    const total = await prisma.errorLog.count({
        where: { company_id: session.user.companyId }
    })

    return NextResponse.json({ logs, total, page, limit })
}
