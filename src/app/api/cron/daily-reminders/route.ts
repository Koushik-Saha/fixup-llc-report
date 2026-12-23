import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { sendMissingReportReminder } from '@/lib/email'
import { addDaysStr, dateOnlyUtc, DEFAULT_TIMEZONE, isStoreOpenOn, todayStr } from '@/lib/time'

// Vercel CRON or external generic CRON hook
export async function GET(req: Request) {
    // 1. Verify authorization (Bearer token or Vercel CRON secret)
    const authHeader = req.headers.get('authorization')
    const cronSecret = process.env.CRON_SECRET
    
    // In local dev, we might not have a cron secret, so allow bypass or strict check
    if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    try {
        const now = new Date()
        // Company-default yesterday, kept in the response for compatibility;
        // each store is actually checked for ITS store-local yesterday.
        const yesterdayStr = addDaysStr(todayStr(DEFAULT_TIMEZONE, now), -1)

        // Fetch all active stores
        const stores = await prisma.store.findMany({
            where: { status: 'Active' },
            select: {
                id: true,
                name: true,
                timezone: true,
                operating_hours: true,
                members: {
                    where: { 
                        status: 'Active',
                        user: { status: 'Active', role: 'Staff' }
                    },
                    select: {
                        user: { select: { id: true, name: true, email: true } }
                    }
                }
            }
        })

        let emailsSent = 0
        let logs = []

        // Iterate through stores
        for (const store of stores) {
            const storeYesterday = addDaysStr(todayStr(store, now), -1)
            if (!isStoreOpenOn(store, storeYesterday)) continue // closed: never missing
            const existingReport = await prisma.dailyReport.findUnique({
                where: {
                    store_id_report_date: {
                        store_id: store.id,
                        report_date: dateOnlyUtc(storeYesterday)
                    }
                }
            })

            // If a report is genuinely missing
            if (!existingReport && store.members.length > 0) {
                logs.push(`Missing report for ${store.name} (${storeYesterday}). Messaging ${store.members.length} active staff.`)

                for (const member of store.members) {
                    const { email, name } = member.user
                    await sendMissingReportReminder(email, name, store.name, storeYesterday)
                    emailsSent++
                }
            }
        }

        return NextResponse.json({
            success: true,
            targetDate: yesterdayStr,
            storesChecked: stores.length,
            missingReportsFound: logs.length,
            emailsDispatched: emailsSent,
            logs
        })

    } catch (error: any) {
        console.error('Error dispatching daily reminders:', error)
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
    }
}
