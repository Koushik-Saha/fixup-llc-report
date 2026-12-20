import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { sessionActor } from '@/lib/company-scope'
import { parseDateStr, dateOnlyUtc } from '@/lib/time'
import { buildQuickBooksCsv } from '@/lib/quickbooks'

export const dynamic = 'force-dynamic'

// QuickBooks Online journal CSV. Admin-only, company-scoped.
// GET ?from=YYYY-MM-DD&to=YYYY-MM-DD (defaults: current month to date, UTC dates)
export async function GET(req: Request) {
    const session = await getServerSession(authOptions)
    const actor = sessionActor(session)
    if (!actor || actor.role !== 'Admin')
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const params = new URL(req.url).searchParams
    const today = new Date().toISOString().slice(0, 10)
    if ((params.get('from') && !parseDateStr(params.get('from'))) ||
        (params.get('to') && !parseDateStr(params.get('to'))))
        return NextResponse.json({ error: 'from/to must be valid YYYY-MM-DD dates' }, { status: 400 })
    const from = parseDateStr(params.get('from')) || `${today.slice(0, 8)}01`
    const to = parseDateStr(params.get('to')) || today
    if (from > to) return NextResponse.json({ error: 'from must be on or before to' }, { status: 400 })
    const days = (dateOnlyUtc(to).getTime() - dateOnlyUtc(from).getTime()) / 86400000
    if (days > 366) return NextResponse.json({ error: 'Date range too large (max 366 days)' }, { status: 400 })

    const [reports, expenses] = await Promise.all([
        prisma.dailyReport.findMany({
            where: {
                store: { company_id: actor.companyId! },
                deleted_at: null,
                report_date: { gte: dateOnlyUtc(from), lte: dateOnlyUtc(to) },
            },
            orderBy: [{ report_date: 'asc' }],
            select: {
                report_date: true, cash_amount: true, card_amount: true,
                zelle_amount: true, venmo_amount: true, cashapp_amount: true, apple_pay_amount: true,
                expenses_amount: true, payouts_amount: true, status: true,
                store: { select: { name: true } },
            },
        }),
        prisma.storeExpense.findMany({
            where: {
                store: { company_id: actor.companyId! },
                approval_status: 'Approved',
                expense_date: { gte: dateOnlyUtc(from), lte: dateOnlyUtc(to) },
            },
            orderBy: [{ expense_date: 'asc' }],
            select: {
                expense_date: true, category: true, amount: true, payment_method: true,
                store: { select: { name: true } },
            },
        }),
    ])

    const csv = buildQuickBooksCsv(
        (reports as Array<Record<string, unknown> & { store: { name: string } }>).map((r) => ({ ...r, store_name: r.store.name })) as never[],
        (expenses as Array<Record<string, unknown> & { store: { name: string } }>).map((e) => ({ ...e, store_name: e.store.name })) as never[],
    )
    await prisma.systemLog.create({
        data: {
            user_id: actor.id!, action: 'QUICKBOOKS_EXPORT', entity: 'Company', entity_id: actor.companyId!,
            details: JSON.stringify({ from, to, reports: reports.length, expenses: expenses.length }),
        },
    })
    return new NextResponse(csv, {
        headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="fixup-quickbooks-${from}-to-${to}.csv"`,
        },
    })
}
