import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { maskTaxId } from '@/lib/company-scope'

export const dynamic = 'force-dynamic'

export async function GET() {
    const session = await getServerSession(authOptions)
    if (!session?.user || session.user.role !== 'SuperAdmin') {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const users = await prisma.user.findMany({
        orderBy: { createdAt: 'desc' },
        select: {
            id: true, name: true, email: true, role: true, status: true,
            pay_type: true, base_salary: true, tax_classification: true, tax_id: true,
            phone: true, company_id: true, createdAt: true, two_factor_enabled: true,
            company: { select: { name: true } }
        }
    })

    return NextResponse.json(users.map(u => ({ ...u, tax_id: maskTaxId(u.tax_id) })))
}
