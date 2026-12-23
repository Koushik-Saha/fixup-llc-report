import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { sessionActor } from '@/lib/company-scope'

export const dynamic = 'force-dynamic'

// Soft-delete the actor's own company. Admin-only, typed confirmation of the
// exact company name. Data is retained (status='Deleted', deleted_at set);
// logins for the company's users are blocked in src/lib/auth.ts and pending
// invites are revoked. There is no self-service undo — restoring is a
// support/DB operation, which the UI states plainly.
export async function DELETE(req: Request) {
    const session = await getServerSession(authOptions)
    const actor = sessionActor(session)
    if (!actor || actor.role !== 'Admin')
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const body = await req.json().catch(() => ({}))
    const company = await prisma.company.findUnique({
        where: { id: actor.companyId! }, select: { id: true, name: true, status: true },
    })
    if (!company || company.status === 'Deleted')
        return NextResponse.json({ error: 'Company not found' }, { status: 404 })
    if (String(body.confirmation || '') !== company.name)
        return NextResponse.json(
            { error: 'Type the exact company name to confirm deletion' }, { status: 400 })

    await prisma.$transaction([
        prisma.invite.updateMany({
            where: { company_id: company.id, status: 'Pending' },
            data: { status: 'Revoked' },
        }),
        prisma.company.update({
            where: { id: company.id },
            data: { status: 'Deleted', deleted_at: new Date() },
        }),
        prisma.systemLog.create({
            data: {
                user_id: actor.id!, action: 'COMPANY_DELETE', entity: 'Company', entity_id: company.id,
                details: JSON.stringify({ name: company.name, soft_delete: true }),
            },
        }),
    ])
    return NextResponse.json({ ok: true })
}
