import { NextResponse } from 'next/server'
import { logError } from '@/lib/logger'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'

export async function POST(req: Request) {
    try {
        const session = await getServerSession(authOptions)
        if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        const body = await req.json()
        const cap = (v: any, n: number) => typeof v === 'string' ? v.slice(0, n) : v
        body.message = cap(body.message, 500); body.stack_trace = cap(body.stack_trace, 4000); body.path = cap(body.path, 500); body.payload = null
        
        await logError({
            message: body.message || "Unknown error",
            source: 'Frontend',
            company_id: session?.user?.companyId || null,
            user_id: session?.user?.id || null,
            stack_trace: body.stack_trace || null,
            path: body.path || null,
            method: body.method || null,
            payload: body.payload || null
        })

        return NextResponse.json({ success: true })
    } catch (e: any) {
        console.error("Error Log API failed:", e)
        return NextResponse.json({ error: 'Failed to record error log' }, { status: 500 })
    }
}
