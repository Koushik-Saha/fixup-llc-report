import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { canAssignRole, sessionActor } from '@/lib/company-scope'
import { EMAIL_RE, normalizeEmail } from '@/lib/csv'
import { effectiveInviteStatus } from '@/lib/invites'
import { createInvite } from '@/lib/invite-service'
import { rateLimit } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

async function requireActor() {
    const session = await getServerSession(authOptions)
    const actor = sessionActor(session)
    if (!actor || !['Admin', 'Manager'].includes(actor.role || '')) return null
    return actor
}

export async function GET() {
    const actor = await requireActor()
    if (!actor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const invites = await prisma.invite.findMany({
        where: {
            company_id: actor.companyId!,
            // Managers only see invites they sent; Admins see the company's.
            ...(actor.role === 'Manager' ? { invited_by_id: actor.id } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: {
            id: true, email: true, name: true, role: true, status: true,
            expires_at: true, createdAt: true, accepted_at: true,
            store: { select: { id: true, name: true } },
            invited_by: { select: { name: true } },
        },
    })
    return NextResponse.json((invites as Array<Record<string, unknown> & { status: string; expires_at: Date }>).map((i) => ({ ...i, status: effectiveInviteStatus(i) })))
}

export async function POST(req: Request) {
    const actor = await requireActor()
    if (!actor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!rateLimit(`invite-create:${actor.id}`, 50, 60 * 60 * 1000))
        return NextResponse.json({ error: 'Too many invites; try again later' }, { status: 429 })

    const body = await req.json().catch(() => ({}))
    const email = normalizeEmail(String(body.email || ''))
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const role = actor.role === 'Manager' ? 'Staff' : String(body.role || 'Staff')
    const storeId = body.store_id || body.storeId || null

    if (!EMAIL_RE.test(email)) return NextResponse.json({ error: 'Valid email is required' }, { status: 400 })
    // Role ceiling: strictly below the actor (Admin cannot invite Admin).
    if (!canAssignRole(actor, role))
        return NextResponse.json({ error: 'Cannot invite a user with that role' }, { status: 403 })

    const existingUser = await prisma.user.findUnique({ where: { email }, select: { id: true } })
    if (existingUser) return NextResponse.json({ error: 'A user with this email already exists' }, { status: 409 })

    if (storeId) {
        const store = await prisma.store.findFirst({
            where: { id: storeId, company_id: actor.companyId! }, select: { id: true },
        })
        if (!store) return NextResponse.json({ error: 'Store not found' }, { status: 404 })
        if (actor.role === 'Manager') {
            const member = await prisma.storeMember.findFirst({
                where: { user_id: actor.id, store_id: storeId, status: 'Active' }, select: { id: true },
            })
            if (!member) return NextResponse.json({ error: 'Store not found' }, { status: 404 })
        }
    }

    const company = await prisma.company.findUnique({
        where: { id: actor.companyId! }, select: { name: true, status: true },
    })
    if (!company || company.status === 'Deleted')
        return NextResponse.json({ error: 'Company not found' }, { status: 404 })

    const { invite, emailSent } = await createInvite({
        companyId: actor.companyId!, companyName: company.name, email,
        name: name || null, role, storeId, invitedById: actor.id!,
    })
    return NextResponse.json({ ...invite, emailSent }, { status: 201 })
}
