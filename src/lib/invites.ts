// Invite-by-email tokens. The raw token is emailed once and never stored;
// only its SHA-256 hash is kept (same pattern as a password-reset token, but
// hashed at rest). Accepting an invite compares hashes in constant time.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

export const INVITE_TTL_DAYS = 7
export const INVITE_STATUSES = ['Pending', 'Accepted', 'Revoked', 'Expired'] as const

export function generateInviteToken(): string {
    return randomBytes(32).toString('base64url')
}

export function hashInviteToken(token: string): string {
    return createHash('sha256').update(token).digest('hex')
}

export function verifyInviteToken(token: string, storedHash: string): boolean {
    if (!token || !storedHash) return false
    const a = Buffer.from(hashInviteToken(token), 'hex')
    const b = Buffer.from(storedHash, 'hex')
    return a.length === b.length && timingSafeEqual(a, b)
}

export function inviteExpiry(from: Date = new Date(), days: number = INVITE_TTL_DAYS): Date {
    return new Date(from.getTime() + days * 24 * 60 * 60 * 1000)
}

export type InviteLike = { status: string; expires_at: Date | string }

/** A pending invite is usable strictly before its expiry instant. */
export function isInviteUsable(invite: InviteLike, now: Date = new Date()): boolean {
    return invite.status === 'Pending' && new Date(invite.expires_at).getTime() > now.getTime()
}

/** Display status: a Pending invite past expiry reads as Expired. */
export function effectiveInviteStatus(invite: InviteLike, now: Date = new Date()): string {
    if (invite.status === 'Pending' && !isInviteUsable(invite, now)) return 'Expired'
    return invite.status
}
