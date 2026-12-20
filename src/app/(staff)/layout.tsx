"use client"
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { useEffect, useState } from 'react'
import { CompanyProvider, useCompany } from '@/components/CompanyProvider'
import { DEFAULT_STAFF_PERMISSIONS, type StaffPermissions } from '@/lib/permissions'

export default function StaffLayout({ children }: { children: React.ReactNode }) {
    return (
        <CompanyProvider>
            <StaffLayoutInner>{children}</StaffLayoutInner>
        </CompanyProvider>
    )
}

import StaffHeaderMenu from '@/components/StaffHeaderMenu'

function StaffLayoutInner({ children }: { children: React.ReactNode }) {
    const pathname = usePathname()
    const { data: session } = useSession()
    const company = useCompany()
    const [perms, setPerms] = useState<StaffPermissions>(DEFAULT_STAFF_PERMISSIONS)

    useEffect(() => {
        if (!session?.user) return
        fetch('/api/admin/permissions')
            .then(r => r.json())
            .then(d => { if (d.staff) setPerms(d.staff) })
            .catch(() => {})
    }, [session])

    const navItems = [
        { href: '/staff/home',           label: 'Home',     icon: '🏠', show: true },
        { href: '/staff/report/new',     label: 'Submit',   icon: '➕', show: perms.reports.submit },
        { href: '/staff/schedule',       label: 'Schedule', icon: '📅', show: perms.schedule.view, beta: true },
        { href: '/staff/monthly-report', label: 'Monthly',  icon: '📆', show: perms.monthly_report.view },
        { href: '/staff/reports',        label: 'History',  icon: '📋', show: perms.reports.view_history },
    ].filter(item => item.show)

    return (
        <div className="min-h-screen min-h-[100dvh] bg-gray-50 flex flex-col">
            {/* Top Header */}
            <header className="bg-white shadow shrink-0 sticky top-0 z-40">
                <div className="max-w-6xl mx-auto px-4 py-3 flex justify-between items-center">
                    <Link href="/staff/home" className="text-lg font-bold text-gray-900 flex items-center gap-2">
                        {company.logo_url && <img src={company.logo_url} alt="Logo" className="w-6 h-6 object-contain rounded" />}
                        {!company.logo_url && <span className="text-brand" aria-hidden="true">⚡</span>}
                        <span>FixUp{company.name ? <span className="block text-xs font-medium text-gray-600">{company.name}</span> : null}</span>
                    </Link>
                    <div className="flex items-center gap-3">
                        <StaffHeaderMenu />
                    </div>
                </div>
            </header>

            {/* Main content — padded bottom for mobile nav */}
            <main className="flex-1 max-w-6xl w-full mx-auto px-4 pt-4 pb-20 sm:pb-8">
                {children}
            </main>

            {/* Mobile Bottom Navigation */}
            <nav 
                className="fixed bottom-0 left-0 right-0 bg-white border-t border-gray-200 z-50 sm:hidden shadow-lg"
                style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
            >
                <div className="flex">
                    {navItems.map(item => {
                        const isActive = pathname === item.href || (item.href === '/staff/report/new' && pathname.startsWith('/staff/report/new'))
                        return (
                            <Link
                                key={item.href}
                                href={item.href}
                                aria-label={'beta' in item && item.beta ? `${item.label} (Beta)` : item.label}
                                aria-current={isActive ? 'page' : undefined}
                                className={`relative flex-1 flex flex-col items-center justify-center py-2 gap-0.5 text-xs font-medium transition
                                    ${isActive ? 'text-brand' : 'text-gray-600 hover:text-gray-800'}`}
                            >
                                <span className="text-xl leading-none" aria-hidden="true">{item.icon}</span>
                                <span>{item.label}{'beta' in item && item.beta ? <span className="ml-1 rounded-full bg-amber-100 px-1 py-px text-[9px] font-bold uppercase text-amber-800">Beta</span> : null}</span>
                                {isActive && <span className="absolute bottom-0 w-8 h-0.5 bg-brand rounded-t-full" />}
                            </Link>
                        )
                    })}
                </div>
            </nav>
        </div>
    )
}
