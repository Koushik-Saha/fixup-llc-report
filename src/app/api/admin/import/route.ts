import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { sessionActor } from '@/lib/company-scope'
import {
    parseCsv, validateStoreRows, validateStaffRows, storeDedupeKey,
    MAX_IMPORT_BYTES, MAX_IMPORT_ROWS,
} from '@/lib/csv'
import { createInvite } from '@/lib/invite-service'
import { rateLimit } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

// CSV import for stores and staff. Admin-only, company-scoped.
// POST { kind: 'stores'|'staff', csv: string, dryRun: boolean }
// dryRun=true is the preview: per-row errors/duplicates, no writes.
// Staff rows become email invites (they set their own password); the CSV
// must never contain passwords.
export async function POST(req: Request) {
    const session = await getServerSession(authOptions)
    const actor = sessionActor(session)
    if (!actor || actor.role !== 'Admin')
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!rateLimit(`csv-import:${actor.id}`, 30, 60 * 60 * 1000))
        return NextResponse.json({ error: 'Too many imports; try again later' }, { status: 429 })

    const body = await req.json().catch(() => ({}))
    const kind = body.kind === 'staff' ? 'staff' : body.kind === 'stores' ? 'stores' : null
    const csv = typeof body.csv === 'string' ? body.csv : ''
    const dryRun = body.dryRun !== false
    if (!kind) return NextResponse.json({ error: "kind must be 'stores' or 'staff'" }, { status: 400 })
    if (!csv.trim()) return NextResponse.json({ error: 'CSV content is empty' }, { status: 400 })
    if (Buffer.byteLength(csv, 'utf8') > MAX_IMPORT_BYTES)
        return NextResponse.json({ error: `CSV is too large (max ${MAX_IMPORT_BYTES / 1024} KB)` }, { status: 413 })

    let rows: string[][]
    try {
        rows = parseCsv(csv)
    } catch (e) {
        return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not parse CSV' }, { status: 400 })
    }
    if (rows.length - 1 > MAX_IMPORT_ROWS)
        return NextResponse.json({ error: `Too many rows (max ${MAX_IMPORT_ROWS} per import)` }, { status: 413 })

    const companyId = actor.companyId!

    if (kind === 'stores') {
        const existing = await prisma.store.findMany({
            where: { company_id: companyId }, select: { name: true, zip_code: true },
        })
        const existingKeys = new Set((existing as Array<{ name: string; zip_code: string }>).map((s) => storeDedupeKey(s.name, s.zip_code)))
        const { results, headerError } = validateStoreRows(rows, existingKeys)
        if (headerError) return NextResponse.json({ error: headerError }, { status: 400 })
        const valid = results.filter((r) => r.data)
        let created = 0
        if (!dryRun && valid.length > 0) {
            await prisma.$transaction(
                valid.map((r) => prisma.store.create({ data: { company_id: companyId, ...r.data! } })),
            )
            created = valid.length
            await prisma.systemLog.create({
                data: {
                    user_id: actor.id!, action: 'STORE_CSV_IMPORT', entity: 'Store', entity_id: companyId,
                    details: JSON.stringify({ created, skipped: results.length - valid.length }),
                },
            })
        }
        return NextResponse.json({ kind, dryRun, total: results.length, valid: valid.length, created, rows: results })
    }

    // staff -> invites
    const [users, pendingInvites, stores, company] = await Promise.all([
        prisma.user.findMany({ select: { email: true } }),
        prisma.invite.findMany({
            where: { company_id: companyId, status: 'Pending' }, select: { email: true },
        }),
        prisma.store.findMany({ where: { company_id: companyId }, select: { id: true, name: true } }),
        prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }),
    ])
    const existingEmails = new Set<string>([
        ...(users as Array<{ email: string }>).map((u) => u.email.toLowerCase()),
        ...(pendingInvites as Array<{ email: string }>).map((i) => i.email.toLowerCase()),
    ])
    const storeByName = new Map<string, string>(
        (stores as Array<{ id: string; name: string }>).map((s) => [s.name.toLowerCase(), s.id]))
    const { results, headerError } = validateStaffRows(rows, existingEmails, new Set(storeByName.keys()), actor)
    if (headerError) return NextResponse.json({ error: headerError }, { status: 400 })
    const valid = results.filter((r) => r.data)
    let created = 0
    let emailsSent = 0
    if (!dryRun && valid.length > 0) {
        for (const r of valid) {
            const { emailSent } = await createInvite({
                companyId, companyName: company?.name || 'your company',
                email: r.data!.email, name: r.data!.name, role: r.data!.role,
                storeId: r.data!.store_name ? storeByName.get(r.data!.store_name.toLowerCase()) ?? null : null,
                invitedById: actor.id!,
            })
            created++
            if (emailSent) emailsSent++
        }
        await prisma.systemLog.create({
            data: {
                user_id: actor.id!, action: 'STAFF_CSV_IMPORT', entity: 'Invite', entity_id: companyId,
                details: JSON.stringify({ invited: created, emails_sent: emailsSent, skipped: results.length - valid.length }),
            },
        })
    }
    return NextResponse.json({
        kind, dryRun, total: results.length, valid: valid.length, created, emailsSent, rows: results,
    })
}
