import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { sessionActor } from '@/lib/company-scope'

export const dynamic = 'force-dynamic'

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
    const session = await getServerSession(authOptions)
    const actor = sessionActor(session)
    if (!actor || !['Admin', 'Manager'].includes(actor.role || ''))
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const { id } = await params
    const invite = await prisma.invite.findFirst({
        where: {
            id, company_id: actor.companyId!,
            ...(actor.role === 'Manager' ? { invited_by_id: actor.id } : {}),
        },
        select: { id: true, email: true, status: true },
    })
    if (!invite) return NextResponse.json({ error: 'Invite not found' }, { status: 404 })
    if (invite.status !== 'Pending')
        return NextResponse.json({ error: `Invite is already ${invite.status.toLowerCase()}` }, { status: 409 })
    await prisma.invite.update({ where: { id }, data: { status: 'Revoked' } })
    await prisma.systemLog.create({
        data: {
            user_id: actor.id!, action: 'INVITE_REVOKE', entity: 'Invite', entity_id: id,
            details: JSON.stringify({ email: invite.email }),
        },
    })
    return NextResponse.json({ ok: true })
}
