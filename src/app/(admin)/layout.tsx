"use client"
import Link from 'next/link'
import { signOut, useSession } from 'next-auth/react'
import { useState, useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { CompanyProvider, useCompany } from '@/components/CompanyProvider'
import { DEFAULT_MANAGER_PERMISSIONS, type ManagerPermissions } from '@/lib/permissions'

function BellIcon() {
    return (
        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
        </svg>
    )
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
    return (
        <CompanyProvider>
            <AdminLayoutInner>{children}</AdminLayoutInner>
        </CompanyProvider>
    )
}

function AdminLayoutInner({ children }: { children: React.ReactNode }) {
    const { data: session } = useSession()
    const [isSidebarOpen, setIsSidebarOpen] = useState(false)
    const [unreadCount, setUnreadCount] = useState(0)
    const [managerPerms, setManagerPerms] = useState<ManagerPermissions>(DEFAULT_MANAGER_PERMISSIONS)
    const isAdmin = session?.user?.role === 'Admin'
    const isManager = session?.user?.role === 'Manager'
    const isManagerOrAdmin = isAdmin || isManager
    const pathname = usePathname()
    const company = useCompany()

    // Load dynamic manager permissions
    useEffect(() => {
        if (!session?.user) return
        fetch('/api/admin/permissions')
            .then(r => r.json())
            .then(d => { if (d.manager) setManagerPerms(d.manager) })
            .catch(() => {})
    }, [session])

    // Poll unread notification count every 60s
    useEffect(() => {
        if (!session?.user) return
        const load = () => {
            fetch('/api/admin/notifications')
                .then(r => r.json())
                .then(d => setUnreadCount(d.unreadCount || 0))
                .catch(() => { })
        }
        load()
        const interval = setInterval(load, 60000)
        return () => clearInterval(interval)
    }, [session])

    const navLink = (href: string, label: string, color?: string, beta?: boolean) => {
        const active = pathname === href
        const plainLabel = label.replace(/^[^\p{L}\p{N}]+/u, '')
        return (
            <Link
                href={href}
                onClick={() => setIsSidebarOpen(false)}
                aria-label={beta ? `${plainLabel} (Beta)` : plainLabel}
                aria-current={active ? 'page' : undefined}
                className={`flex items-center gap-2 py-2 px-4 rounded transition text-sm font-medium
                    ${active ? 'bg-brand text-white' : `hover:bg-gray-800 ${color ?? 'text-gray-200'}`}`}
            >
                <span>{label}</span>
                {beta && <span className="ml-auto rounded-full bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-300 border border-amber-400/40">Beta</span>}
            </Link>
        )
    }

    // Helper: show nav item based on permission for managers, always for admins
    const mp = (perm: boolean, href: string, label: string, color?: string, beta?: boolean) => {
        if (isAdmin) return navLink(href, label, color, beta)
        if (isManager && perm) return navLink(href, label, color, beta)
        return null
    }

    return (
        <div className="min-h-screen min-h-[100dvh] bg-gray-100 flex flex-col lg:flex-row">
            {/* Mobile Header */}
            <div className="lg:hidden bg-brand text-white p-4 flex justify-between items-center shrink-0">
                <div className="text-xl font-bold">FixUp{company.name ? <span className="block text-xs font-medium opacity-80">{company.name}</span> : null}</div>
                <button onClick={() => setIsSidebarOpen(!isSidebarOpen)} className="p-2 bg-black/20 hover:bg-black/30 rounded font-medium text-sm">
                    {isSidebarOpen ? 'Close Menu' : 'Menu'}
                </button>
            </div>

            {/* Sidebar Backdrop overlay for Mobile */}
            {isSidebarOpen && (
                <div 
                    className="fixed inset-0 bg-black/50 z-40 lg:hidden"
                    onClick={() => setIsSidebarOpen(false)}
                />
            )}

            {/* Sidebar */}
            <aside 
                className={`
                    ${isSidebarOpen ? 'fixed inset-y-0 left-0 z-50' : 'hidden'}
                    lg:sticky lg:top-0 lg:block lg:static lg:h-screen
                    w-64 bg-gray-900 text-white flex-shrink-0 overflow-y-auto transition-all duration-300
                `}
            >
                <div className="hidden lg:block p-4 text-xl font-bold border-b border-white/10">
                    <div className="flex items-center gap-2">
                        {company.logo_url && <img src={company.logo_url} alt="" className="w-8 h-8 object-contain rounded" />}
                        <span>FixUp{company.name ? <span className="block text-xs font-medium text-gray-400">{company.name}</span> : null}</span>
                    </div>
                </div>
                <nav className="p-3 space-y-1">
                    {isAdmin && navLink('/admin/dashboard', '🏠 Dashboard')}

                    <div className="pt-2 pb-1 px-4 text-xs font-semibold text-gray-400 uppercase tracking-wider">Operations</div>
                    {navLink('/admin/todays-reports', "📅 Today's Reports", 'text-yellow-400')}
                    {mp(managerPerms.reports.monthly, '/admin/monthly-report', '📆 Monthly Report', 'text-yellow-300')}
                    {navLink('/admin/reports', '📊 All Reports')}

                    {isManagerOrAdmin && (
                        <>
                            <div className="pt-2 pb-1 px-4 text-xs font-semibold text-gray-400 uppercase tracking-wider">Management</div>
                            {mp(managerPerms.stores.view, '/admin/stores', '🏪 Stores')}
                            {isAdmin && navLink('/admin/categories', '🏷️ Categories')}
                            {isAdmin && navLink('/admin/inventory', '📦 Inventory')}
                            {mp(managerPerms.users.view, '/admin/users', '👥 Users')}
                            {isAdmin && navLink('/admin/onboarding', '🚀 Setup Wizard')}
                            {navLink('/admin/invites', '✉️ Invites')}
                            {isAdmin && navLink('/admin/import', '⬆️ CSV Import')}
                            {isAdmin && navLink('/admin/work-hours', '⏱️ Work Hours', 'text-blue-400')}
                            {isAdmin && navLink('/admin/time-logs', '⏰ Time Logs', 'text-sky-400')}
                            {isAdmin && navLink('/admin/payroll', '💰 Payroll', 'text-green-400', true)}
                            {isAdmin && navLink('/admin/payroll/tax-export', '🧮 Tax Exports', 'text-emerald-400 pl-10 text-sm', true)}
                            {isAdmin && navLink('/admin/sales', '📊 Sales Analytics', 'text-indigo-400')}
                            {mp(managerPerms.expenses.view, '/admin/expenses', '🧾 Expenses', 'text-red-400')}
                            {isAdmin && navLink('/admin/anomalies', '🤖 Anomalies', 'text-purple-400')}
                            {isAdmin && navLink('/admin/reconciliation', '⚖️ Reconciliation', 'text-orange-400')}
                            {mp(managerPerms.schedule.view, '/admin/schedule', '📅 Shift Schedule', 'text-violet-400', true)}
                            {isAdmin && navLink('/admin/analytics', '📈 Analytics')}
                        </>
                    )}

                    <div className="pt-2 pb-1 px-4 text-xs font-semibold text-gray-400 uppercase tracking-wider">System</div>

                    {/* Notifications link with badge */}
                    <Link
                        href="/admin/notifications"
                        aria-label={unreadCount > 0 ? `Notifications (Beta), ${unreadCount} unread` : 'Notifications (Beta)'}
                        onClick={() => setIsSidebarOpen(false)}
                        className={`flex items-center justify-between py-2 px-4 rounded transition text-sm font-medium
                            ${pathname === '/admin/notifications' ? 'bg-brand text-white' : 'hover:bg-gray-800 text-gray-200'}`}
                    >
                        <span>🔔 Notifications <span className="ml-1 rounded-full bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-300 border border-amber-400/40">Beta</span></span>
                        {unreadCount > 0 && (
                            <span className="bg-red-500 text-white text-xs font-bold rounded-full px-1.5 py-0.5 min-w-[20px] text-center">
                                {unreadCount > 99 ? '99+' : unreadCount}
                            </span>
                        )}
                    </Link>

                    {isAdmin && navLink('/admin/logs', '📋 Activity Logs')}
                    {isAdmin && navLink('/admin/error-logs', '🚨 Error Logs')}
                    {isAdmin && navLink('/admin/permissions', '🛡️ Permissions', 'text-amber-400')}
                    {isAdmin && navLink('/admin/settings/security', '🔐 Security (2FA)')}
                    {isAdmin && navLink('/admin/settings/data', '💾 Data & Exports')}
                    {navLink('/admin/settings/password', '🔑 Change Password')}
                </nav>
            </aside>

            {/* Main content */}
            <div className="flex-1 flex flex-col min-w-0">
                <header className="bg-white shadow px-4 sm:px-6 py-3 flex flex-wrap gap-4 justify-between items-center shrink-0">
                    <h1 className="text-lg font-semibold text-gray-800">{company.name ? `${company.name} Workspace` : 'FixUp Admin'}</h1>
                    <div className="flex items-center gap-3">
                        {/* Bell icon */}
                        <Link href="/admin/notifications" aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'} className="relative text-gray-600 hover:text-indigo-600 transition p-1.5 rounded-lg hover:bg-indigo-50">
                            <BellIcon />
                            {unreadCount > 0 && (
                                <span className="absolute -top-1 -right-1 bg-red-500 text-white text-[10px] font-black rounded-full w-4 h-4 flex items-center justify-center">
                                    {unreadCount > 9 ? '9+' : unreadCount}
                                </span>
                            )}
                        </Link>
                        <span className="text-sm text-gray-600 hidden sm:block">{session?.user?.name}</span>
                        <button
                            onClick={() => signOut()}
                            className="text-sm bg-red-500 hover:bg-red-600 text-white py-1 px-3 rounded transition"
                        >
                            Logout
                        </button>
                    </div>
                </header>
                <main className="flex-1 p-3 sm:p-6 overflow-x-hidden">
                    {children}
                </main>
            </div>
        </div>
    )
}
