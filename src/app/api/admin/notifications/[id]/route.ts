import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import prisma from "@/lib/prisma"

// PATCH — mark single notification as read
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
    const session = await getServerSession(authOptions)
    if (!session?.user || (session.user.role !== 'Admin' && session.user.role !== 'Manager')) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const { id } = await params
    const n = await prisma.notification.findUnique({ where: { id }, select: { company_id: true } })
    if (!n || n.company_id !== session.user.companyId) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    await prisma.notification.update({ where: { id }, data: { is_read: true } })
    return NextResponse.json({ success: true })
}

// DELETE — delete a notification
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
    const session = await getServerSession(authOptions)
    if (!session?.user || (session.user.role !== 'Admin' && session.user.role !== 'Manager')) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const { id } = await params
    const n = await prisma.notification.findUnique({ where: { id }, select: { company_id: true } })
    if (!n || n.company_id !== session.user.companyId) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    await prisma.notification.delete({ where: { id } })
    return NextResponse.json({ success: true })
}
