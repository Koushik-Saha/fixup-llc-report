import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { sessionActor } from '@/lib/company-scope'
import { toCsv } from '@/lib/csv'
import { toCents, fromCents } from '@/lib/money'
import { grossRevenueCents } from '@/lib/metrics'

export const dynamic = 'force-dynamic'

// Admin-only, company-scoped data export.
//   ?format=json         full bundle (company, stores, users, reports, expenses)
//   ?format=reports-csv  daily reports as formula-escaped CSV
// Secrets are never included: no password_hash, tax_id, TOTP or reset tokens.
export async function GET(req: Request) {
    const session = await getServerSession(authOptions)
    const actor = sessionActor(session)
    if (!actor || actor.role !== 'Admin')
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const companyId = actor.companyId!
    const format = new URL(req.url).searchParams.get('format') || 'json'
    const stamp = new Date().toISOString().slice(0, 10)

    const reports = await prisma.dailyReport.findMany({
        where: { store: { company_id: companyId } },
        orderBy: [{ report_date: 'asc' }],
        select: {
            id: true, report_date: true, cash_amount: true, card_amount: true,
            zelle_amount: true, venmo_amount: true, cashapp_amount: true, apple_pay_amount: true,
            refunds: true, tax_collected: true, tips: true,
            expenses_amount: true, payouts_amount: true, status: true, notes: true,
            deleted_at: true, createdAt: true,
            store: { select: { id: true, name: true } },
            submitted_by: { select: { name: true, email: true } },
        },
    })
    const money = (v: unknown) => fromCents(toCents(v as never) || 0)
    type ReportSel = {
        id: string; report_date: Date; cash_amount: never; card_amount: never
        zelle_amount: never; venmo_amount: never; cashapp_amount: never; apple_pay_amount: never
        refunds: never; tax_collected: never; tips: never
        expenses_amount: never; payouts_amount: never; status: string; notes: string | null
        deleted_at: Date | null; store: { name: string }; submitted_by: { email: string }
    }
    const reportRows = (reports as ReportSel[]).map((r) => ({
        id: r.id,
        date: r.report_date.toISOString().slice(0, 10),
        store: r.store.name,
        submitted_by: r.submitted_by.email,
        cash: money(r.cash_amount),
        card: money(r.card_amount),
        zelle: money(r.zelle_amount),
        venmo: money(r.venmo_amount),
        cashapp: money(r.cashapp_amount),
        apple_pay: money(r.apple_pay_amount),
        refunds: money(r.refunds),
        tax_collected: money(r.tax_collected),
        tips: money(r.tips),
        expenses: money(r.expenses_amount),
        payouts: money(r.payouts_amount),
        // Gross = cash + card + digital (lib/metrics); refunds/tax/tips separate.
        gross: fromCents(grossRevenueCents(r)),
        status: r.status,
        notes: r.notes || '',
        deleted_at: r.deleted_at?.toISOString() || null,
    }))

    await prisma.systemLog.create({
        data: {
            user_id: actor.id!, action: 'COMPANY_DATA_EXPORT', entity: 'Company', entity_id: companyId,
            details: JSON.stringify({ format, reports: reportRows.length }),
        },
    })

    if (format === 'reports-csv') {
        const csv = toCsv([
            ['date', 'store', 'submitted_by', 'cash', 'card', 'zelle', 'venmo', 'cashapp', 'apple_pay', 'refunds', 'tax_collected', 'tips', 'expenses', 'payouts', 'gross', 'status', 'notes'],
            ...reportRows.map((r: (typeof reportRows)[number]) => [
                r.date, r.store, r.submitted_by, r.cash.toFixed(2), r.card.toFixed(2),
                r.zelle.toFixed(2), r.venmo.toFixed(2), r.cashapp.toFixed(2), r.apple_pay.toFixed(2),
                r.refunds.toFixed(2), r.tax_collected.toFixed(2), r.tips.toFixed(2),
                r.expenses.toFixed(2), r.payouts.toFixed(2), r.gross.toFixed(2), r.status, r.notes,
            ]),
        ])
        return new NextResponse(csv, {
            headers: {
                'Content-Type': 'text/csv; charset=utf-8',
                'Content-Disposition': `attachment; filename="fixup-reports-${stamp}.csv"`,
            },
        })
    }
    if (format !== 'json')
        return NextResponse.json({ error: "format must be 'json' or 'reports-csv'" }, { status: 400 })

    const [company, stores, users, expenses, categories] = await Promise.all([
        prisma.company.findUnique({
            where: { id: companyId },
            select: { id: true, name: true, subdomain: true, primary_color: true, status: true, createdAt: true },
        }),
        prisma.store.findMany({
            where: { company_id: companyId },
            select: {
                id: true, name: true, address: true, city: true, state: true, zip_code: true,
                status: true, timezone: true, report_cutoff_time: true, createdAt: true,
            },
        }),
        prisma.user.findMany({
            where: { company_id: companyId },
            select: {
                id: true, name: true, email: true, role: true, status: true, phone: true,
                pay_type: true, base_salary: true, tax_classification: true, createdAt: true,
                storeMembers: {
                    where: { status: 'Active' },
                    select: { store: { select: { name: true } } },
                },
            },
        }),
        prisma.storeExpense.findMany({
            where: { store: { company_id: companyId } },
            orderBy: { expense_date: 'asc' },
            select: {
                id: true, category: true, amount: true, payment_method: true,
                expense_date: true, notes: true, approval_status: true,
                store: { select: { name: true } },
                user: { select: { email: true } },
            },
        }),
        prisma.category.findMany({
            where: { company_id: companyId },
            select: { id: true, name: true, status: true },
        }),
    ])

    const bundle = {
        exported_at: new Date().toISOString(),
        company,
        stores,
        users: (users as Array<Record<string, unknown> & { base_salary: never; storeMembers: Array<{ store: { name: string } }> }>).map((u) => ({
            ...u,
            base_salary: money(u.base_salary),
            stores: u.storeMembers.map((m: { store: { name: string } }) => m.store.name),
            storeMembers: undefined,
        })),
        categories,
        reports: reportRows,
        expenses: (expenses as Array<{ id: string; expense_date: Date; store: { name: string }; category: string; amount: never; payment_method: string; approval_status: string; user: { email: string }; notes: string | null }>).map((e) => ({
            id: e.id, date: e.expense_date.toISOString().slice(0, 10), store: e.store.name,
            category: e.category, amount: money(e.amount), payment_method: e.payment_method,
            approval_status: e.approval_status, submitted_by: e.user.email, notes: e.notes || '',
        })),
    }
    return new NextResponse(JSON.stringify(bundle, null, 2), {
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': `attachment; filename="fixup-company-export-${stamp}.json"`,
        },
    })
}
