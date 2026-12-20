// Server-side invite creation shared by the invites API and CSV staff import.
// Callers enforce role ceiling / company scope before calling.
import prisma from '@/lib/prisma'
import { generateInviteToken, hashInviteToken, inviteExpiry } from '@/lib/invites'
import { sendInviteEmail } from '@/lib/email'
import { normalizeEmail } from '@/lib/csv'

export async function createInvite(opts: {
    companyId: string
    companyName: string
    email: string
    name?: string | null
    role: string
    storeId?: string | null
    invitedById: string
}): Promise<{ invite: { id: string; email: string; role: string; status: string; expires_at: Date }; emailSent: boolean }> {
    const email = normalizeEmail(opts.email)
    // Re-inviting replaces any still-pending invite for this email in the
    // company, so only the newest link works.
    await prisma.invite.updateMany({
        where: { company_id: opts.companyId, email, status: 'Pending' },
        data: { status: 'Revoked' },
    })
    const token = generateInviteToken()
    const expiresAt = inviteExpiry()
    const invite = await prisma.invite.create({
        data: {
            company_id: opts.companyId,
            email,
            name: opts.name?.trim() || null,
            role: opts.role,
            store_id: opts.storeId || null,
            token_hash: hashInviteToken(token),
            expires_at: expiresAt,
            invited_by_id: opts.invitedById,
        },
        select: { id: true, email: true, role: true, status: true, expires_at: true },
    })
    const emailSent = await sendInviteEmail({
        email, name: opts.name, companyName: opts.companyName,
        role: opts.role, token, expiresAt,
    })
    await prisma.systemLog.create({
        data: {
            user_id: opts.invitedById,
            action: 'INVITE_CREATE',
            entity: 'Invite',
            entity_id: invite.id,
            details: JSON.stringify({ email, role: opts.role, store_id: opts.storeId || null, email_sent: emailSent }),
        },
    })
    return { invite, emailSent }
}
