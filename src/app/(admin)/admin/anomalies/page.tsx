"use client"
import { useState, useEffect, useCallback } from "react"
import { useSession } from "next-auth/react"
import Link from "next/link"
import toast from "react-hot-toast"
import { Pagination } from "@/components/Pagination"
import dayjs from "dayjs"
import utc from "dayjs/plugin/utc"
import timezone from "dayjs/plugin/timezone"
import relativeTime from "dayjs/plugin/relativeTime"

dayjs.extend(utc)
dayjs.extend(timezone)
dayjs.extend(relativeTime)

export default function AnomaliesDashboard() {
    const { data: session } = useSession()
    const isAdmin = session?.user?.role === 'Admin'

    const [anomalies, setAnomalies] = useState<any[]>([])
    const [loading, setLoading] = useState(true)
    const [statusFilter, setStatusFilter] = useState("Open")
    const [snoozedFilter, setSnoozedFilter] = useState("exclude")
    const [serverGroups, setServerGroups] = useState<any[] | null>(null)
    const [severityFilter, setSeverityFilter] = useState("All")
    const [selected, setSelected] = useState<string[]>([])
    const [bulkWorking, setBulkWorking] = useState(false)
    
    // Pagination
    const [page, setPage] = useState(1)
    const [limit, setLimit] = useState(20)
    const [pagination, setPagination] = useState({ total: 0, page: 1, totalPages: 1 })

    const fetchAnomalies = useCallback(() => {
        setLoading(true)
        const params = new URLSearchParams({
            page: page.toString(),
            limit: limit.toString(),
            status: statusFilter,
            snoozed: snoozedFilter
        })

        fetch(`/api/admin/anomalies?${params.toString()}`)
            .then(res => res.json())
            .then(data => {
                setAnomalies(data.data || [])
                setServerGroups(Array.isArray(data.groups) ? data.groups : null)
                setSelected([])
                setPagination(data.pagination || { total: 0, page: 1, totalPages: 1 })
            })
            .catch(() => toast.error("Failed to fetch anomalies"))
            .finally(() => setLoading(false))
    }, [page, limit, statusFilter, snoozedFilter])

    useEffect(() => {
        if (session) fetchAnomalies()
    }, [fetchAnomalies, session])

    const updateStatus = async (id: string, newStatus: string) => {
        const loadingToast = toast.loading("Updating status...")
        try {
            const res = await fetch(`/api/admin/anomalies/${id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ status: newStatus })
            })
            if (res.ok) {
                toast.success(`Anomaly marked as ${newStatus}`, { id: loadingToast })
                fetchAnomalies()
            } else {
                const err = await res.json()
                toast.error(err.error || "Failed to update", { id: loadingToast })
            }
        } catch (error) {
            toast.error("Network error", { id: loadingToast })
        }
    }

    const snooze = async (id: string, days: number | null) => {
        const loadingToast = toast.loading(days ? `Snoozing for ${days} day${days === 1 ? '' : 's'}...` : "Unsnoozing...")
        try {
            const res = await fetch(`/api/admin/anomalies/${id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ snooze_days: days })
            })
            if (res.ok) {
                toast.success(days ? `Snoozed for ${days} day${days === 1 ? '' : 's'}` : "Unsnoozed", { id: loadingToast })
                fetchAnomalies()
            } else {
                const err = await res.json().catch(() => ({}))
                toast.error(err.error || "Failed to snooze", { id: loadingToast })
            }
        } catch {
            toast.error("Network error", { id: loadingToast })
        }
    }

    const getTypeLabel = (type: string) => {
        switch (type) {
            case 'CASH_VARIANCE': return { label: 'Discrepancy', color: 'bg-orange-100 text-orange-800 border-orange-200' }
            case 'REVENUE_DROP': return { label: 'Revenue Drop', color: 'bg-red-100 text-red-800 border-red-200' }
            case 'HIGH_EXPENSES': return { label: 'High Expenses', color: 'bg-amber-100 text-amber-800 border-amber-200' }
            default: return { label: type, color: 'bg-gray-100 text-gray-800 border-gray-200' }
        }
    }

    const getSeverityIcon = (sev: string) => {
        if (sev === 'High') return '🟥 High'
        if (sev === 'Medium') return '🟨 Medium'
        return '🟩 Low'
    }

    // Severity filter is page-scoped; store/day grouping comes from the
    // server over the full filtered set (page-scoped fallback if absent).
    const visible = severityFilter === 'All'
        ? anomalies
        : anomalies.filter(a => a.severity === severityFilter)

    const groups = serverGroups ? serverGroups.map(g => ({
        store: g.store,
        day: dayjs.utc(g.day).format('ddd, MMM D, YYYY'),
        count: g.count, high: g.high, open: g.open,
    })) : (() => {
        const map = new Map<string, { store: string; day: string; count: number; high: number; open: number }>()
        for (const a of visible) {
            const store = a.report?.store?.name || 'Unknown Store'
            const day = dayjs.utc(a.report?.report_date || a.createdAt).format('ddd, MMM D, YYYY')
            const key = `${store}|${day}`
            const g = map.get(key) || { store, day, count: 0, high: 0, open: 0 }
            g.count++
            if (a.severity === 'High') g.high++
            if (a.status === 'Open') g.open++
            map.set(key, g)
        }
        return Array.from(map.values()).sort((x, y) => y.count - x.count || y.high - x.high)
    })()

    const selectableOpen = visible.filter(a => a.status === 'Open')
    const toggleSelected = (id: string) =>
        setSelected(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])

    // Bulk acknowledge = Open -> Investigating via the per-item PATCH.
    const bulkAcknowledge = async () => {
        if (selected.length === 0 || bulkWorking) return
        setBulkWorking(true)
        let ok = 0
        for (const id of selected) {
            try {
                const res = await fetch(`/api/admin/anomalies/${id}`, {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ status: 'Investigating' })
                })
                if (res.ok) ok++
            } catch { /* counted below */ }
        }
        setBulkWorking(false)
        if (ok > 0) toast.success(`Acknowledged ${ok} anomal${ok === 1 ? 'y' : 'ies'} (moved to Investigating)`)
        if (ok < selected.length) toast.error(`${selected.length - ok} could not be updated`)
        fetchAnomalies()
    }

    return (
        <div className="space-y-6">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center space-y-4 sm:space-y-0">
                <div>
                    <h2 className="text-2xl font-bold tracking-tight text-gray-900 flex items-center gap-2">
                        Anomaly Detection
                    </h2>
                    <p className="text-sm text-gray-600 mt-1">
                        Rule-based flags on submitted reports requiring administrative review.
                        {pagination.total > 0 && <> {pagination.total} matching this status in total.</>}
                    </p>
                </div>
            </div>

            {/* Filters */}
            <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 flex flex-wrap gap-4 items-end">
                <div className="w-full sm:w-64">
                    <label className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wider">Status Filter</label>
                    <select
                        className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:ring-purple-500 focus:border-purple-500"
                        value={statusFilter}
                        onChange={(e) => { setStatusFilter(e.target.value); setPage(1) }}
                    >
                        <option value="Open">🔴 Open Actions</option>
                        <option value="Investigating">🔍 Investigating</option>
                        <option value="Resolved">✅ Resolved</option>
                        <option value="Dismissed">⚪ Dismissed (False Alarm)</option>
                        <option value="All">All Flags</option>
                    </select>
                </div>
                <div className="w-full sm:w-56">
                    <label htmlFor="anomaly-severity" className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wider">Severity (this page)</label>
                    <select
                        id="anomaly-severity"
                        className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:ring-purple-500 focus:border-purple-500"
                        value={severityFilter}
                        onChange={(e) => setSeverityFilter(e.target.value)}
                    >
                        <option value="All">All severities</option>
                        <option value="High">🟥 High</option>
                        <option value="Medium">🟨 Medium</option>
                        <option value="Low">🟩 Low</option>
                    </select>
                </div>
                <div className="w-full sm:w-56">
                    <label htmlFor="anomaly-snoozed" className="block text-xs font-semibold text-gray-600 mb-1 uppercase tracking-wider">Snoozed</label>
                    <select
                        id="anomaly-snoozed"
                        className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:ring-purple-500 focus:border-purple-500"
                        value={snoozedFilter}
                        onChange={(e) => { setSnoozedFilter(e.target.value); setPage(1) }}
                    >
                        <option value="exclude">Active (hide snoozed)</option>
                        <option value="only">Snoozed only</option>
                        <option value="include">Include snoozed</option>
                    </select>
                </div>
                <div className="flex flex-col gap-1">
                    <button
                        type="button"
                        onClick={bulkAcknowledge}
                        disabled={selected.length === 0 || bulkWorking}
                        className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed hover:bg-blue-700 transition"
                    >
                        {bulkWorking ? 'Acknowledging…' : `Acknowledge selected (${selected.length})`}
                    </button>
                    <span className="text-xs text-gray-600">Acknowledge moves Open → Investigating. Snooze hides an anomaly for 1 or 7 days.</span>
                </div>
            </div>

            {/* Store/day digest for the loaded page */}
            {!loading && groups.length > 0 && (
                <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100">
                    <h3 className="text-sm font-bold text-gray-800">Grouped by store &amp; day <span className="font-medium text-gray-600">({serverGroups ? `all ${pagination.total} matching` : `this page: ${visible.length} of ${pagination.total} total`})</span></h3>
                    <ul className="mt-2 flex flex-wrap gap-2">
                        {groups.map(g => (
                            <li key={`${g.store}|${g.day}`} className="rounded-full bg-purple-50 border border-purple-100 px-3 py-1 text-xs font-medium text-purple-900">
                                {g.store} · {g.day}: <strong>{g.count} anomal{g.count === 1 ? 'y' : 'ies'}</strong>
                                {g.high > 0 && <> · 🟥 {g.high} High</>}
                                {g.open > 0 && <> · {g.open} Open</>}
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            {/* Inbox */}
            <div className="bg-white shadow-sm border border-gray-100 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="table-sticky-edges min-w-[1050px] w-full divide-y divide-gray-200">
                        <thead className="bg-gray-50">
                            <tr>
                                <th className="px-4 py-4 text-left w-12">
                                    <input
                                        type="checkbox"
                                        aria-label="Select all open anomalies on this page"
                                        className="w-4 h-4 text-purple-600 rounded border-gray-300 focus:ring-purple-500 cursor-pointer"
                                        checked={selectableOpen.length > 0 && selected.length === selectableOpen.length}
                                        disabled={selectableOpen.length === 0}
                                        onChange={(e) => setSelected(e.target.checked ? selectableOpen.map(a => a.id) : [])}
                                    />
                                </th>
                                <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Detection Details</th>
                                <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Source Context</th>
                                <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Severity</th>
                                <th className="px-6 py-4 text-left text-xs font-bold text-gray-500 uppercase tracking-wider">Status</th>
                                <th className="px-6 py-4 text-right text-xs font-bold text-gray-500 uppercase tracking-wider">Action</th>
                            </tr>
                        </thead>
                        <tbody className="bg-white divide-y divide-gray-100">
                            {loading && Array.from({ length: 5 }).map((_, i) => (
                                <tr key={i} className="animate-pulse">
                                    <td className="px-4 py-5"><div className="h-4 bg-gray-100 rounded w-4"></div></td>
                                    <td className="px-6 py-5"><div className="h-10 bg-gray-100 rounded w-full"></div></td>
                                    <td className="px-6 py-5"><div className="h-10 bg-gray-100 rounded w-32"></div></td>
                                    <td className="px-6 py-5"><div className="h-6 bg-gray-100 rounded w-16"></div></td>
                                    <td className="px-6 py-5"><div className="h-6 bg-gray-100 rounded w-20"></div></td>
                                    <td className="px-6 py-5"><div className="h-8 bg-gray-100 rounded w-24 ml-auto"></div></td>
                                </tr>
                            ))}
                            {!loading && visible.map(anomaly => {
                                const typeStyling = getTypeLabel(anomaly.type)
                                return (
                                    <tr key={anomaly.id} className="hover:bg-gray-50 transition">
                                        <td className="px-4 py-5">
                                            {anomaly.status === 'Open' && (
                                                <input
                                                    type="checkbox"
                                                    aria-label={`Select anomaly for ${anomaly.report?.store?.name || 'unknown store'}: ${anomaly.description}`}
                                                    className="w-4 h-4 text-purple-600 rounded border-gray-300 focus:ring-purple-500 cursor-pointer"
                                                    checked={selected.includes(anomaly.id)}
                                                    onChange={() => toggleSelected(anomaly.id)}
                                                />
                                            )}
                                        </td>
                                        <td className="px-6 py-5">
                                            <div className="flex flex-col gap-1">
                                                <div className="flex items-center gap-2">
                                                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border uppercase tracking-wide ${typeStyling.color}`}>
                                                        {typeStyling.label}
                                                    </span>
                                                    <span className="text-xs text-gray-600 font-medium">
                                                        Detected {dayjs(anomaly.createdAt).fromNow()}
                                                    </span>
                                                </div>
                                                <p className="text-sm text-gray-800 mt-1 max-w-md font-medium leading-relaxed">
                                                    {anomaly.description}
                                                </p>
                                            </div>
                                        </td>
                                        <td className="px-6 py-5">
                                            <div className="flex flex-col">
                                                <span className="text-sm font-bold text-gray-900">{anomaly.report?.store?.name || 'Unknown Store'}</span>
                                                <span className="text-xs text-gray-600 mt-0.5">By {anomaly.report?.submitted_by?.name} · {dayjs.utc(anomaly.report?.report_date || anomaly.createdAt).format('ddd, MMM D, YYYY')}</span>
                                                <Link href={`/admin/reports/${anomaly.report_id}`} className="text-purple-600 hover:text-purple-800 text-xs font-semibold underline mt-1">
                                                    View Report →
                                                </Link>
                                            </div>
                                        </td>
                                        <td className="px-6 py-5">
                                            <span className="text-sm font-bold text-gray-700">{getSeverityIcon(anomaly.severity)}</span>
                                        </td>
                                        <td className="px-6 py-5">
                                            <span className={`px-2.5 py-1 inline-flex text-xs leading-5 font-bold rounded-full ${
                                                anomaly.status === 'Open' ? 'bg-rose-100 text-rose-800' :
                                                anomaly.status === 'Investigating' ? 'bg-blue-100 text-blue-800' :
                                                anomaly.status === 'Resolved' ? 'bg-emerald-100 text-emerald-800' :
                                                'bg-gray-100 text-gray-600'
                                            }`}>
                                                {anomaly.status === 'Open' ? '🔴 Open' : anomaly.status === 'Investigating' ? '🔍 Investigating' : anomaly.status === 'Resolved' ? '✅ Resolved' : '⚪ Dismissed'}
                                            </span>
                                            {anomaly.snoozed_until && new Date(anomaly.snoozed_until) > new Date() && (
                                                <div className="mt-1 text-xs font-medium text-indigo-700">
                                                    💤 Snoozed until {dayjs(anomaly.snoozed_until).format('MMM D, h:mm A')}
                                                </div>
                                            )}
                                        </td>
                                        <td className="px-6 py-5 text-right whitespace-nowrap">
                                            {anomaly.status !== 'Resolved' && anomaly.status !== 'Dismissed' && (
                                                <div className="flex flex-col gap-2 items-end">
                                                    {anomaly.status === 'Open' && (
                                                        <button onClick={() => updateStatus(anomaly.id, 'Investigating')} className="text-xs bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 px-3 py-1.5 rounded font-bold transition w-full sm:w-auto text-center">
                                                            Investigate
                                                        </button>
                                                    )}
                                                    <button onClick={() => updateStatus(anomaly.id, 'Resolved')} className="text-xs bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 px-3 py-1.5 rounded font-bold transition w-full sm:w-auto text-center">
                                                        Mark Resolved
                                                    </button>
                                                    <button onClick={() => updateStatus(anomaly.id, 'Dismissed')} className="text-xs text-gray-500 hover:text-rose-600 font-medium px-3 py-1 transition">
                                                        Dismiss
                                                    </button>
                                                    {anomaly.snoozed_until && new Date(anomaly.snoozed_until) > new Date() ? (
                                                        <button onClick={() => snooze(anomaly.id, null)} className="text-xs bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 px-3 py-1.5 rounded font-bold transition w-full sm:w-auto text-center">
                                                            Unsnooze
                                                        </button>
                                                    ) : (
                                                        <div className="flex gap-2">
                                                            <button onClick={() => snooze(anomaly.id, 1)} className="text-xs bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 px-3 py-1.5 rounded font-bold transition text-center">
                                                                Snooze 1d
                                                            </button>
                                                            <button onClick={() => snooze(anomaly.id, 7)} className="text-xs bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 px-3 py-1.5 rounded font-bold transition text-center">
                                                                Snooze 7d
                                                            </button>
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                            {(anomaly.status === 'Resolved' || anomaly.status === 'Dismissed') && (
                                                <button onClick={() => updateStatus(anomaly.id, 'Open')} className="text-xs text-gray-600 hover:text-gray-800 font-medium underline">
                                                    Reopen
                                                </button>
                                            )}
                                        </td>
                                    </tr>
                                )
                            })}
                            {!loading && visible.length === 0 && (
                                <tr>
                                    <td colSpan={6} className="px-6 py-16 text-center">
                                        <div className="text-5xl mb-4" aria-hidden="true">🎉</div>
                                        <h3 className="text-lg font-bold text-gray-900 mb-1">{anomalies.length > 0 ? `No ${severityFilter} severity anomalies on this page` : 'Zero Anomalies'}</h3>
                                        <p className="text-gray-600">{anomalies.length > 0 ? 'Try another severity, or go to the next page — severity filtering applies to the loaded page only.' : 'Everything looks clean. No suspicious flags matching your filters.'}</p>
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
                
                {!loading && pagination.total > 0 && (
                    <div className="border-t border-gray-100 bg-gray-50">
                        <Pagination 
                            currentPage={pagination.page} 
                            totalPages={pagination.totalPages} 
                            totalItems={pagination.total} 
                            limit={limit}
                            onPageChange={setPage}
                            onLimitChange={(l) => { setLimit(l); setPage(1); }}
                            label="anomalies"
                        />
                    </div>
                )}
            </div>
        </div>
    )
}
