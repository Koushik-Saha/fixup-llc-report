import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { clampPagination } from '@/lib/pagination'

export async function GET(req: Request) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user || session.user.role !== 'Admin') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { searchParams } = new URL(req.url)
    const store_id = searchParams.get('store_id')
    const user_id = searchParams.get('user_id')
    const from = searchParams.get('from')
    const to = searchParams.get('to')

    let where: any = { store: { company_id: session.user.companyId } }

    if (store_id) where.store_id = store_id
    if (user_id) where.user_id = user_id
    
    if (from || to) {
      where.clock_in = {}
      if (from) where.clock_in.gte = new Date(from)
      if (to) {
        const toDate = new Date(to)
        toDate.setHours(23, 59, 59, 999)
        where.clock_in.lte = toDate
      }
    }

    const { page, limit, skip } = clampPagination(searchParams, { defaultLimit: 200, maxLimit: 500 })
    const [total, logs] = await prisma.$transaction([
      prisma.timeLog.count({ where }),
      prisma.timeLog.findMany({
        where,
        skip,
        take: limit,
        include: {
          user: { select: { id: true, name: true, role: true } },
          store: { select: { id: true, name: true } },
        },
        orderBy: { clock_in: 'desc' }
      }),
    ])

    return NextResponse.json({
      success: true, count: logs.length, data: logs,
      pagination: { total, page, totalPages: Math.ceil(total / limit) },
    })
  } catch (error: any) {
    console.error('Failed to fetch time logs:', error)
    return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 })
  }
}

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user || session.user.role !== 'Admin') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json()
    const { user_id, store_id, clock_in, clock_out, status, notes } = body

    const validStore = await prisma.store.findFirst({
      where: { id: store_id, company_id: session.user.companyId }
    })
    if (!validStore) return NextResponse.json({ error: 'Unauthorized store access' }, { status: 403 })

    const newLog = await prisma.timeLog.create({
      data: {
        user_id,
        store_id,
        clock_in: new Date(clock_in),
        clock_out: clock_out ? new Date(clock_out) : null,
        status: status || 'Approved',
        notes: notes || null
      },
      include: {
        user: { select: { id: true, name: true, role: true } },
        store: { select: { id: true, name: true } },
      }
    })

    return NextResponse.json({ success: true, data: newLog })
  } catch (error: any) {
    console.error('Failed to create time log:', error)
    return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 })
  }
}
