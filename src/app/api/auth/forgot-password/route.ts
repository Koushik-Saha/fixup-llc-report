import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { sendPasswordResetToken } from '@/lib/email'
import crypto from 'crypto'
import { rateLimit, clientIp } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
    try {
        if (!rateLimit(`forgot:${clientIp(req)}`, 5, 15*60*1000)) return NextResponse.json({ error: 'Too many attempts' }, { status: 429 })
        const { email } = await req.json()

        if (!email) {
            return NextResponse.json({ error: 'Email is required' }, { status: 400 })
        }

        const user = await prisma.user.findUnique({
            where: { email }
        })

        if (!user || user.status !== 'Active') {
            return NextResponse.json({ success: true, message: 'If an account exists, a password reset link has been sent.' })
        }

        // Generate a random token
        const resetToken = crypto.randomBytes(32).toString('hex')

        // Expiry 5 minutes from now
        const tokenExpiry = new Date()
        tokenExpiry.setMinutes(tokenExpiry.getMinutes() + 5)

        // Save token to database
        await prisma.user.update({
            where: { email },
            data: {
                reset_token: crypto.createHash('sha256').update(resetToken).digest('hex'),
                reset_token_expiry: tokenExpiry
            }
        })

        // Send email
        await sendPasswordResetToken(email, resetToken)

        return NextResponse.json({ success: true, message: 'If an account exists, a password reset link has been sent.' })
    } catch (error) {
        console.error('Error generating password reset token:', error)
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
    }
}
