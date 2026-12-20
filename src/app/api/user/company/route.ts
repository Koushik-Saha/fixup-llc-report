import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { sessionActor } from '@/lib/company-scope'

export async function GET() {
    const session = await getServerSession(authOptions)
    if (!session?.user?.companyId) return NextResponse.json(null)

    const company = await prisma.company.findUnique({
        where: { id: session.user.companyId },
        select: { id: true, name: true, logo_url: true, primary_color: true, status: true }
    })
    return NextResponse.json(company)
}

// Company basics for the onboarding wizard. Admin-only, own company only.
export async function PATCH(req: Request) {
    const session = await getServerSession(authOptions)
    const actor = sessionActor(session)
    if (!actor || actor.role !== 'Admin')
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const body = await req.json().catch(() => ({}))
    const data: { name?: string; primary_color?: string } = {}
    if (body.name !== undefined) {
        const name = String(body.name).trim()
        if (!name || name.length > 120)
            return NextResponse.json({ error: 'Company name is required (max 120 characters)' }, { status: 400 })
        data.name = name
    }
    if (body.primary_color !== undefined) {
        if (!/^#[0-9a-fA-F]{6}$/.test(String(body.primary_color)))
            return NextResponse.json({ error: 'primary_color must be a hex color like #6366f1' }, { status: 400 })
        data.primary_color = String(body.primary_color)
    }
    if (Object.keys(data).length === 0)
        return NextResponse.json({ error: 'Nothing to update' }, { status: 400 })

    const company = await prisma.company.update({
        where: { id: actor.companyId! },
        data,
        select: { id: true, name: true, logo_url: true, primary_color: true, status: true },
    })
    await prisma.systemLog.create({
        data: {
            user_id: actor.id!, action: 'COMPANY_UPDATE', entity: 'Company', entity_id: company.id,
            details: JSON.stringify(data),
        },
    })
    return NextResponse.json(company)
}
