import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { sendOwnerDigest, type OwnerDigestStoreLine } from '@/lib/email'
import { companyDigestPlan, digestDedupeKey } from '@/lib/owner-digest'
import { dateOnlyUtc, isStoreOpenOn } from '@/lib/time'
import { grossRevenueCents } from '@/lib/metrics'
import { formatCents } from '@/lib/money'

export const dynamic = 'force-dynamic'

// Owner 9 PM email digest (Batch C).
//
// Designed to be hit HOURLY by the host cron; the endpoint itself decides
// per company whether a digest is due: at least one active store's
// store-local time has passed its report_cutoff_time (default 21:00) +
// report_grace_minutes for its store-local today (catch-up until 06:00
// local for yesterday if the evening runs were missed). Dedupe is a
// SystemLog row (action OWNER_DIGEST_SENT, entity Company, details
// contains the dedupe key) written only after a successful send, so a
// failed send retries on the next hourly run and a successful one is
// never repeated that day.
//
// Host cron (hourly, secret from the environment — never inline it):
//   7 * * * * . /path/to/fixup.env && curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://YOUR_HOST/api/cron/owner-digest
//
// Auth matches the existing cron routes and FAILS CLOSED: without
// CRON_SECRET set, every request is 401.
export async function GET(req: Request) {
    const authHeader = req.headers.get('authorization')
    const cronSecret = process.env.CRON_SECRET
    if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const now = new Date()
    try {
        const stores = await prisma.store.findMany({
            where: { status: 'Active' },
            select: {
                id: true, name: true, company_id: true,
                timezone: true, report_cutoff_time: true, report_grace_minutes: true,
                operating_hours: true,
                company: { select: { id: true, name: true } },
            },
            orderBy: { name: 'asc' },
        })

        const byCompany = new Map<string, typeof stores>()
        for (const store of stores) {
            const list = byCompany.get(store.company_id) || []
            list.push(store)
            byCompany.set(store.company_id, list)
        }

        const results: Array<Record<string, unknown>> = []

        for (const [companyId, companyStores] of byCompany) {
            const plan = companyDigestPlan(companyStores, now)
            if (!plan.due || !plan.digestDate) {
                results.push({ companyId, status: 'not-due' })
                continue
            }
            const dedupeKey = digestDedupeKey(companyId, plan.digestDate)
            const already = await prisma.systemLog.findFirst({
                where: {
                    action: 'OWNER_DIGEST_SENT',
                    entity: 'Company',
                    entity_id: companyId,
                    details: { contains: dedupeKey },
                },
                select: { id: true },
            })
            if (already) {
                results.push({ companyId, status: 'already-sent', digestDate: plan.digestDate })
                continue
            }

            const admins = await prisma.user.findMany({
                where: { company_id: companyId, role: 'Admin', status: 'Active' },
                select: { id: true, email: true },
            })
            if (admins.length === 0) {
                // No dedupe row: if an admin is added later tonight, the
                // next hourly run can still send today's digest.
                results.push({ companyId, status: 'no-admins', digestDate: plan.digestDate })
                continue
            }

            // Per-store line: the store's due date if due, else its
            // store-local today (labelled Pending/Closed, never Missing
            // before its own cutoff + grace).
            const lines: OwnerDigestStoreLine[] = []
            for (const { store, targetDate, today } of plan.perStore) {
                const date = targetDate || today
                const report = await prisma.dailyReport.findFirst({
                    where: { store_id: store.id, report_date: dateOnlyUtc(date), deleted_at: null },
                    // Gross (lib/metrics) = cash + card + digital payments.
                    select: { cash_amount: true, card_amount: true, zelle_amount: true, venmo_amount: true, cashapp_amount: true, apple_pay_amount: true },
                })
                const status: OwnerDigestStoreLine['status'] = report
                    ? 'Reported'
                    : !isStoreOpenOn(store, date)
                        ? 'Closed'
                        : targetDate
                            ? 'Missing'
                            : 'Pending'
                lines.push({
                    storeName: store.name,
                    date,
                    status,
                    grossToday: report ? formatCents(grossRevenueCents(report)) : '—',
                })
            }

            const anomalyCount = await prisma.anomaly.count({
                where: {
                    status: { in: ['Open', 'Investigating'] },
                    OR: [{ snoozed_until: null }, { snoozed_until: { lte: now } }],
                    report: { store: { company_id: companyId } },
                },
            })

            const sent = await sendOwnerDigest({
                to: admins.map(a => a.email),
                companyName: companyStores[0].company.name,
                digestDate: plan.digestDate,
                stores: lines,
                anomalyCount,
            })
            if (!sent) {
                results.push({ companyId, status: 'send-failed', digestDate: plan.digestDate })
                continue
            }

            await prisma.systemLog.create({
                data: {
                    // SystemLog.user_id is a required FK; attribute the
                    // system send to the first company admin.
                    user_id: admins[0].id,
                    action: 'OWNER_DIGEST_SENT',
                    entity: 'Company',
                    entity_id: companyId,
                    details: JSON.stringify({
                        dedupeKey,
                        digestDate: plan.digestDate,
                        recipients: admins.length,
                        stores: lines.map(l => ({ store: l.storeName, date: l.date, status: l.status, grossToday: l.grossToday })),
                        anomalyCount,
                    }),
                },
            })
            results.push({
                companyId,
                status: 'sent',
                digestDate: plan.digestDate,
                recipients: admins.length,
                missing: lines.filter(l => l.status === 'Missing').length,
                pending: lines.filter(l => l.status === 'Pending').length,
                anomalyCount,
            })
        }

        return NextResponse.json({ success: true, companies: results })
    } catch (error) {
        console.error('Error sending owner digest:', error)
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
    }
}
