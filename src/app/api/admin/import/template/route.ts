import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { sessionActor } from '@/lib/company-scope'
import { STORE_TEMPLATE, STAFF_TEMPLATE } from '@/lib/csv'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
    const session = await getServerSession(authOptions)
    const actor = sessionActor(session)
    if (!actor || actor.role !== 'Admin')
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const kind = new URL(req.url).searchParams.get('kind')
    if (kind !== 'stores' && kind !== 'staff')
        return NextResponse.json({ error: "kind must be 'stores' or 'staff'" }, { status: 400 })
    return new NextResponse(kind === 'stores' ? STORE_TEMPLATE : STAFF_TEMPLATE, {
        headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="fixup-${kind}-import-template.csv"`,
        },
    })
}
