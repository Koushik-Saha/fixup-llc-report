import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getManagerPermissions } from '@/lib/permissions'
import { canAccessCompany } from '@/lib/company-scope'

export const dynamic = 'force-dynamic'

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
    const session = await getServerSession(authOptions)
    if (!session?.user || !['Admin', 'SuperAdmin', 'Manager'].includes(session.user.role)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const store_id = (await params).id

    const store = await prisma.store.findUnique({ where: { id: store_id }, select: { company_id: true } })
    if (!store || !canAccessCompany(session.user, store.company_id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (session.user.role === 'Manager') {
        const membership = await prisma.storeMember.findFirst({ where: { user_id: session.user.id, store_id, status: 'Active' } })
        if (!membership) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    const members = await prisma.storeMember.findMany({
        where: { store_id, store: { company_id: store.company_id }, user: { company_id: store.company_id } },
        include: {
            user: { select: { name: true, email: true, status: true, role: true } }
        },
        orderBy: { assigned_at: 'desc' }
    })

    return NextResponse.json(members)
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
    const session = await getServerSession(authOptions)
    if (!session?.user || !['Admin', 'SuperAdmin', 'Manager'].includes(session.user.role)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const store_id = (await params).id

    // Managers can only manage their own stores, and need permission
    if (session.user.role === 'Manager') {
        const [perms, membership] = await Promise.all([
            getManagerPermissions(session.user.companyId),
            prisma.storeMember.findFirst({ where: { user_id: session.user.id, store_id, status: 'Active' } })
        ])
        if (!perms.stores.manage_members) return NextResponse.json({ error: 'Permission denied' }, { status: 403 })
        if (!membership) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json()
    const { user_id, is_reporter } = body

    // Check limits
    const store = await prisma.store.findFirst({
        where: { id: store_id, ...(session.user.role === 'SuperAdmin' ? {} : { company_id: session.user.companyId }) },
        include: { _count: { select: { members: { where: { status: 'Active', user: { role: 'Staff' } } } } } }
    })

    if (!store) return NextResponse.json({ error: 'Store not found' }, { status: 404 })

    // If we are adding an active staff member, check the count
    const activeStaffCount = store._count.members

    const targetUser = await prisma.user.findUnique({ where: { id: user_id }, select: { role: true, company_id: true } })
    if (!targetUser || targetUser.company_id !== store.company_id) return NextResponse.json({ error: 'Target user not found' }, { status: 404 })
    if (session.user.role === 'Manager' && targetUser.role !== 'Staff') return NextResponse.json({ error: 'Managers can only assign Staff' }, { status: 403 })
    const isTargetStaff = targetUser.role === 'Staff'

    // Check if member already exists (including inactive ones)
    const existing = await prisma.storeMember.findUnique({
        where: { store_id_user_id: { store_id, user_id } }
    })

    if (existing?.status === 'Active') {
        return NextResponse.json({ error: 'User is already an active member of this store' }, { status: 400 })
    }

    if (isTargetStaff && activeStaffCount >= store.max_members && !existing) {
        return NextResponse.json({ error: `Cannot exceed maximum of ${store.max_members} active staff members` }, { status: 400 })
    }

    // If there's an existing inactive member, we reactivate it
    if (existing) {
        if (isTargetStaff && activeStaffCount >= store.max_members) {
            return NextResponse.json({ error: `Cannot exceed maximum of ${store.max_members} active staff members` }, { status: 400 })
        }
        const updated = await prisma.storeMember.update({
            where: { id: existing.id },
            data: { status: 'Active', is_reporter: Boolean(is_reporter) },
            include: {
                user: { select: { name: true, email: true, status: true, role: true } }
            }
        })

        await prisma.systemLog.create({
            data: {
                user_id: session.user.id,
                action: 'MEMBER_REACTIVATED',
                entity: 'StoreMember',
                entity_id: updated.id,
                details: JSON.stringify({ store_id, target_user: user_id, is_reporter })
            }
        })

        return NextResponse.json(updated)
    }

    const member = await prisma.storeMember.create({
        data: {
            store_id,
            user_id,
            is_reporter: Boolean(is_reporter),
            status: 'Active'
        },
        include: {
            user: { select: { name: true, email: true, status: true, role: true } }
        }
    })

    await prisma.systemLog.create({
        data: {
            user_id: session.user.id,
            action: 'MEMBER_ASSIGNED',
            entity: 'StoreMember',
            entity_id: member.id,
            details: JSON.stringify({ store_id, target_user: user_id, is_reporter })
        }
    })

    return NextResponse.json(member)
}
