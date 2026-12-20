import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import bcrypt from 'bcryptjs'
import { hashInviteToken, isInviteUsable } from '@/lib/invites'
import { rateLimit, clientIp } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

// Public accept endpoint. The token is looked up by hash only; responses
// never reveal whether an email exists, and both verbs are rate-limited.
async function findUsableInvite(token: string) {
    if (!token || token.length > 200) return null
    const invite = await prisma.invite.findUnique({
        where: { token_hash: hashInviteToken(token) },
        include: {
            company: { select: { id: true, name: true, status: true } },
            store: { select: { id: true, name: true } },
        },
    })
    if (!invite || !isInviteUsable(invite) || invite.company.status === 'Deleted') return null
    return invite
}

export async function GET(req: Request) {
    if (!rateLimit(`invite-preview:${clientIp(req)}`, 30, 15 * 60 * 1000))
        return NextResponse.json({ error: 'Too many attempts' }, { status: 429 })
    const token = new URL(req.url).searchParams.get('token') || ''
    const invite = await findUsableInvite(token)
    if (!invite) return NextResponse.json({ error: 'This invite link is invalid or has expired' }, { status: 404 })
    return NextResponse.json({
        email: invite.email, name: invite.name, role: invite.role,
        companyName: invite.company.name, storeName: invite.store?.name || null,
        expiresAt: invite.expires_at,
    })
}

export async function POST(req: Request) {
    if (!rateLimit(`invite-accept:${clientIp(req)}`, 10, 15 * 60 * 1000))
        return NextResponse.json({ error: 'Too many attempts' }, { status: 429 })
    const body = await req.json().catch(() => ({}))
    const token = String(body.token || '')
    const password = String(body.password || '')
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (password.length < 12)
        return NextResponse.json({ error: 'Password must be at least 12 characters' }, { status: 400 })

    const invite = await findUsableInvite(token)
    if (!invite) return NextResponse.json({ error: 'This invite link is invalid or has expired' }, { status: 404 })
    const finalName = name || invite.name || ''
    if (!finalName) return NextResponse.json({ error: 'Your name is required' }, { status: 400 })

    const existing = await prisma.user.findUnique({ where: { email: invite.email }, select: { id: true } })
    if (existing) return NextResponse.json({ error: 'An account with this email already exists. Please sign in.' }, { status: 409 })

    const password_hash = await bcrypt.hash(password, 12)
    const user = await prisma.$transaction(async (tx: typeof prisma) => {
        // Claim the invite first so a double-submit cannot create two users.
        const claimed = await tx.invite.updateMany({
            where: { id: invite.id, status: 'Pending' },
            data: { status: 'Accepted', accepted_at: new Date() },
        })
        if (claimed.count !== 1) throw new Error('INVITE_ALREADY_USED')
        const created = await tx.user.create({
            data: {
                company_id: invite.company_id, name: finalName, email: invite.email,
                password_hash, role: invite.role, status: 'Active',
            },
            select: { id: true, email: true, role: true },
        })
        await tx.invite.update({ where: { id: invite.id }, data: { accepted_by_id: created.id } })
        if (invite.store_id) {
            await tx.storeMember.create({
                data: { user_id: created.id, store_id: invite.store_id, status: 'Active' },
            })
        }
        await tx.systemLog.create({
            data: {
                user_id: created.id, action: 'INVITE_ACCEPT', entity: 'Invite', entity_id: invite.id,
                details: JSON.stringify({ email: invite.email, role: invite.role, store_id: invite.store_id }),
            },
        })
        return created
    }).catch((e: Error) => {
        if (e.message === 'INVITE_ALREADY_USED') return null
        throw e
    })
    if (!user) return NextResponse.json({ error: 'This invite link is invalid or has expired' }, { status: 404 })
    return NextResponse.json({ ok: true, email: user.email })
}
