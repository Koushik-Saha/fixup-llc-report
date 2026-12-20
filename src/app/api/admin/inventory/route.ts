import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { clampPagination } from '@/lib/pagination'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
    try {
        const session = await getServerSession(authOptions)
        if (!session?.user || !['Admin', 'SuperAdmin', 'Manager'].includes(session.user.role)) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }

        const { searchParams } = new URL(req.url)
        const store_id = searchParams.get('store_id')

        let where: any = { store: { company_id: session.user.companyId } }
        if (store_id) where.store_id = store_id

        // Optional server pagination (?page=&limit=, limit ≤ 200). Without
        // params the list is capped at 1000 rows (the UI filters/searches
        // client-side over the loaded set).
        const paginated = searchParams.has('page') || searchParams.has('limit')
        const { page, limit, skip } = clampPagination(searchParams, { defaultLimit: 100, maxLimit: 200 })
        const [total, inventory] = await prisma.$transaction([
            prisma.inventoryItem.count({ where }),
            prisma.inventoryItem.findMany({
                where,
                ...(paginated ? { skip, take: limit } : { take: 1000 }),
                include: {
                    store: { select: { id: true, name: true } }
                },
                orderBy: [{ store_id: 'asc' }, { category: 'asc' }, { name: 'asc' }]
            }),
        ])

        return NextResponse.json({
            success: true,
            data: inventory,
            pagination: { total, page: paginated ? page : 1, totalPages: Math.ceil(total / (paginated ? limit : 1000)) },
        })
    } catch (error: any) {
        console.error('Failed to fetch inventory:', error)
        return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 })
    }
}

export async function POST(req: Request) {
    try {
        const session = await getServerSession(authOptions)
        if (!session?.user || !['Admin', 'SuperAdmin', 'Manager'].includes(session.user.role)) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }

        const body = await req.json()
        const { store_id, name, sku, quantity, unit_cost, reorder_level, category } = body

        if (!store_id || !name) {
            return NextResponse.json({ error: 'Store ID and Name are required' }, { status: 400 })
        }

        const validStore = await prisma.store.findFirst({
            where: { id: store_id, company_id: session.user.companyId }
        })
        if (!validStore) return NextResponse.json({ error: 'Unauthorized store access' }, { status: 403 })

        const newItem = await prisma.inventoryItem.create({
            data: {
                store_id,
                name,
                sku: sku || null,
                quantity: Number(quantity) || 0,
                unit_cost: Number(unit_cost) || 0,
                reorder_level: Number(reorder_level) || 0,
                category: category || 'General'
            },
            include: {
                store: { select: { id: true, name: true } }
            }
        })

        return NextResponse.json({ success: true, data: newItem })
    } catch (error: any) {
        console.error('Failed to create inventory item:', error)
        return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 })
    }
}
