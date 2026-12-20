import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import bcrypt from 'bcryptjs'
import { randomBytes } from 'node:crypto'
import { rateLimit, clientIp } from '@/lib/rate-limit'
import { EMAIL_RE, normalizeEmail } from '@/lib/csv'

// Registration creates the company + its first Admin only. The first store
// and staff invites happen in the guided onboarding wizard
// (/admin/onboarding) — no placeholder "Main Location / Update Me" store.
export async function POST(req: Request) {
    try {
        if (!rateLimit(`register:${clientIp(req)}`, 5, 60 * 60 * 1000))
            return NextResponse.json({ error: 'Too many attempts' }, { status: 429 })
        const body = await req.json().catch(() => ({}))
        const companyName = String(body.companyName || '').trim()
        const adminName = String(body.adminName || '').trim()
        const adminEmail = normalizeEmail(String(body.adminEmail || ''))
        const adminPassword = String(body.adminPassword || '')
        let subdomain = String(body.subdomain || '').trim().toLowerCase()

        if (!companyName || !adminName || !adminEmail || !adminPassword)
            return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
        if (!EMAIL_RE.test(adminEmail))
            return NextResponse.json({ error: 'Valid email is required' }, { status: 400 })
        if (adminPassword.length < 12)
            return NextResponse.json({ error: 'Password must be at least 12 characters' }, { status: 400 })
        if (subdomain && !/^[a-z0-9][a-z0-9-]{1,62}$/.test(subdomain))
            return NextResponse.json({ error: 'Subdomain may only contain lowercase letters, numbers and hyphens' }, { status: 400 })

        const existingUser = await prisma.user.findUnique({ where: { email: adminEmail }, select: { id: true } })
        if (existingUser) return NextResponse.json({ error: 'Email is already in use' }, { status: 400 })

        if (subdomain) {
            const existingCompany = await prisma.company.findUnique({ where: { subdomain }, select: { id: true } })
            if (existingCompany) return NextResponse.json({ error: 'Subdomain is already taken' }, { status: 400 })
        } else {
            const base = companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'company'
            subdomain = `${base}-${randomBytes(3).toString('hex')}`
        }

        const hashedPassword = await bcrypt.hash(adminPassword, 12)
        const result = await prisma.$transaction(async (tx: typeof prisma) => {
            const company = await tx.company.create({
                data: { name: companyName, subdomain },
                select: { id: true, name: true, subdomain: true },
            })
            const adminUser = await tx.user.create({
                data: {
                    company_id: company.id, name: adminName, email: adminEmail,
                    password_hash: hashedPassword, role: 'Admin',
                },
                select: { id: true },
            })
            await tx.category.create({
                data: { company_id: company.id, name: 'General Repair' },
            })
            await tx.systemLog.create({
                data: {
                    user_id: adminUser.id, action: 'COMPANY_REGISTER', entity: 'Company',
                    entity_id: company.id, details: JSON.stringify({ name: company.name }),
                },
            })
            return { company }
        })

        return NextResponse.json({ success: true, company: result.company, next: '/admin/onboarding' })
    } catch (error) {
        console.error('Registration error:', error)
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
    }
}
