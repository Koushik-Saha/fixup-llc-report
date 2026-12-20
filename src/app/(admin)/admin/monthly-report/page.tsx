"use client"
import { useEffect, useState, useCallback, Suspense } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { generateMonthlyReportPDF, generateMonthlyReportCSV } from "@/lib/export-utils"
import dayjs from "dayjs"
import utc from "dayjs/plugin/utc"
import timezone from "dayjs/plugin/timezone"
import { formatMoney } from "@/lib/money"

dayjs.extend(utc)
dayjs.extend(timezone)

const TIMEZONE = "America/Los_Angeles"

type ReportRow = {
    id: string
    report_date: string
    cash_amount: number | null
    net_cash: number | null   // cash - expenses - payouts
    card_amount: number | null
    total_amount: number | null
    expenses_amount: number | null
    payouts_amount: number | null
    admin_expenses_amount: number | null
    status: string
    notes: string | null
    submitted_by: { name: string } | null
}

type Summary = {
    totalCash: number
    totalCard: number
    totalAmount: number
    totalExpenses: number
    submittedCount: number
    missingCount: number
    verifiedCount: number
    unverifiedCount: number
}

function MonthlyReportContent() {
    const router = useRouter()
    const searchParams = useSearchParams()

    const [stores, setStores] = useState<any[]>([])
    const [storeId, setStoreId] = useState(searchParams.get('storeId') || '')
    const [month, setMonth] = useState(searchParams.get('month') || dayjs().tz(TIMEZONE).format('YYYY-MM'))
    const [startDate, setStartDate] = useState(searchParams.get('startDate') || '')
    const [endDate, setEndDate] = useState(searchParams.get('endDate') || '')
    const [viewMode, setViewMode] = useState<'table' | 'calendar'>(searchParams.get('view') === 'calendar' ? 'calendar' : 'table')
    const [data, setData] = useState<ReportRow[]>([])
    const [expensesList, setExpensesList] = useState<any[]>([])
    const [summary, setSummary] = useState<Summary | null>(null)
    const [storeName, setStoreName] = useState('')
    const [storeCity, setStoreCity] = useState('')
    const [monthLabel, setMonthLabel] = useState('')
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState('')

    const { data: session } = useSession()

    const pushParams = useCallback((overrides: Record<string, string> = {}) => {
        const vals = { storeId, month, startDate, endDate, view: viewMode, ...overrides }
        const p = new URLSearchParams()
        Object.entries(vals).forEach(([k, v]) => { if (v) p.set(k, v) })
        router.replace(`/admin/monthly-report?${p.toString()}`, { scroll: false })
    }, [storeId, month, startDate, endDate, viewMode, router])

    // Load stores
    useEffect(() => {
        fetch('/api/admin/stores?status=Active').then(r => r.json()).then(d => {
            const list = Array.isArray(d) ? d : []
            setStores(list)
            if (!storeId && list.length > 0) {
                setStoreId(list[0].id)
                pushParams({ storeId: list[0].id })
            }
        })
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    // Fetch report
    useEffect(() => {
        if (!storeId) return
        setLoading(true)
        setError('')
        const p = new URLSearchParams({ storeId, month })
        if (startDate) p.append('startDate', startDate)
        if (endDate) p.append('endDate', endDate)
        fetch(`/api/admin/monthly-report?${p.toString()}`)
            .then(r => r.json())
            .then(d => {
                if (d.error) { setError(d.error); return }
                setData(d.data || [])
                setSummary(d.summary || null)
                setExpensesList(d.expensesList || [])
                setStoreName(d.storeName || '')
                setStoreCity(d.storeCity || '')
                setMonthLabel(d.month || '')
            })
            .catch(() => setError('Failed to load report'))
            .finally(() => setLoading(false))
    }, [storeId, month, startDate, endDate])

    const handleShortcuts = (type: '1-15' | '16-End' | 'Full') => {
        if (type === 'Full') {
            setStartDate('')
            setEndDate('')
            pushParams({ startDate: '', endDate: '' })
            return
        }
        const s = type === '1-15' ? `${month}-01` : `${month}-16`
        const e = type === '1-15' ? `${month}-15` : dayjs(month).endOf('month').format('YYYY-MM-DD')
        setStartDate(s)
        setEndDate(e)
        pushParams({ startDate: s, endDate: e })
    }

    return (
        <div className="space-y-5">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div>
                    <h1 className="text-2xl font-bold text-gray-900">Monthly Report</h1>
                    <p className="text-sm text-gray-500 mt-1">
                        {storeName ? `${storeName}${storeCity ? ` — ${storeCity}` : ''} — ${monthLabel}` : 'Select a store to view'}
                    </p>
                </div>
                <Link href="/admin/todays-reports" className="text-blue-600 hover:text-blue-800 font-medium text-sm self-start sm:self-auto">
                    Back to Home
                </Link>
            </div>

            {/* Filters */}
            <div className="bg-white rounded-xl shadow p-4 flex flex-col sm:flex-row sm:flex-wrap gap-4 items-stretch sm:items-end">
                <div className="w-full sm:w-auto sm:flex-1 sm:min-w-[200px]">
                    <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Store</label>
                    <select
                        value={storeId}
                        onChange={e => { setStoreId(e.target.value); pushParams({ storeId: e.target.value }) }}
                        className="border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-900 focus:ring-indigo-500 focus:border-indigo-500 w-full truncate"
                    >
                        <option value="">— Select Store —</option>
                        {stores.map(s => <option key={s.id} value={s.id}>{s.name}{s.city ? ` (${s.city})` : ''}</option>)}
                    </select>
                </div>
                <div className="flex flex-col sm:flex-row flex-wrap gap-3 items-stretch sm:items-end w-full sm:w-auto">
                    <div className="w-full sm:w-auto">
                        <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Month</label>
                        <input
                            type="month"
                            value={month}
                            onChange={e => { setMonth(e.target.value); pushParams({ month: e.target.value, startDate: '', endDate: '' }); setStartDate(''); setEndDate('') }}
                            className="border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-900 focus:ring-indigo-500 focus:border-indigo-500 w-full sm:w-auto"
                        />
                    </div>

                    <div className="flex bg-slate-100 p-1 rounded-xl gap-1 shrink-0 self-start sm:self-auto">
                        <button
                            onClick={() => handleShortcuts('1-15')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${startDate.endsWith('-01') && endDate.endsWith('-15') ? 'bg-white shadow-sm text-indigo-600' : 'text-slate-500 hover:text-slate-700 hover:bg-white/50'}`}
                        >
                            1-15
                        </button>
                        <button
                            onClick={() => handleShortcuts('16-End')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${startDate.endsWith('-16') ? 'bg-white shadow-sm text-indigo-600' : 'text-slate-500 hover:text-slate-700 hover:bg-white/50'}`}
                        >
                            16-End
                        </button>
                        {(startDate || endDate) && (
                            <button
                                onClick={() => handleShortcuts('Full')}
                                className="px-3 py-1.5 rounded-lg text-xs font-bold text-red-500 hover:bg-red-50 transition-all border border-transparent hover:border-red-100"
                            >
                                Clear
                            </button>
                        )}
                    </div>
                </div>

                <div className="flex flex-wrap gap-3 items-end w-full sm:w-auto sm:ml-auto">
                    <div className="flex bg-slate-100 p-1 rounded-xl gap-1">
                        <button
                            onClick={() => { setViewMode('table'); pushParams({ view: 'table' }) }}
                            className={`p-2.5 rounded-lg transition-all ${viewMode === 'table' ? 'bg-white shadow-sm text-indigo-600 font-bold' : 'text-slate-500 hover:text-slate-700 hover:bg-white/50'}`}
                            title="Table View"
                        >
                            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                            </svg>
                        </button>
                        <button
                            onClick={() => { setViewMode('calendar'); pushParams({ view: 'calendar' }) }}
                            className={`p-2.5 rounded-lg transition-all ${viewMode === 'calendar' ? 'bg-white shadow-sm text-indigo-600 font-bold' : 'text-slate-500 hover:text-slate-700 hover:bg-white/50'}`}
                            title="Calendar View"
                        >
                            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                            </svg>
                        </button>
                    </div>

                    {/* Exports */}
                    {data.length > 0 && (
                        <div className="flex bg-blue-50 border border-blue-100 rounded-lg p-1">
                            <button
                                onClick={() => generateMonthlyReportPDF(data, expensesList, summary, storeName, session?.user?.name || "Admin", startDate ? `${startDate} to ${endDate}` : 'Full Month')}
                                className="px-3 py-1.5 text-xs font-bold text-blue-700 hover:bg-blue-100 rounded-md transition flex items-center gap-1"
                            >
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                                PDF
                            </button>
                            <button
                                onClick={() => generateMonthlyReportCSV(data, expensesList, summary, storeName, session?.user?.name || "Admin", startDate ? `${startDate} to ${endDate}` : 'Full Month')}
                                className="px-3 py-1.5 text-xs font-bold text-green-700 hover:bg-green-100 rounded-md transition flex items-center gap-1"
                            >
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                                CSV
                            </button>
                            {(session?.user?.role === 'Admin' || session?.user?.role === 'Manager') && (
                                <button
                                    onClick={() => generateMonthlyReportPDF(data, expensesList, summary, storeName, session?.user?.name || "Admin", startDate ? `${startDate} to ${endDate}` : 'Full Month', true)}
                                    className="px-3 py-1.5 text-xs font-bold text-purple-700 hover:bg-purple-100 rounded-md transition flex items-center gap-1"
                                    title="Download PDF with daily notes"
                                >
                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                                    Note
                                </button>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {error && <p className="text-red-500 text-sm font-medium">{error}</p>}

            {/* Summary Cards */}
            {summary && data.length > 0 && (() => {
                const submittedReports = data.filter(r => r.status !== 'Missing');
                const tRevenue = submittedReports.reduce((s, r) => s + (Number(r.cash_amount || 0) + Number(r.card_amount || 0)), 0);
                const tCash = submittedReports.reduce((s, r) => s + Number(r.cash_amount || 0), 0);
                const tCard = submittedReports.reduce((s, r) => s + Number(r.card_amount || 0), 0);
                // Total expenses = staff day expenses + payouts + approved admin manual expenses
                const tExp = data.reduce((s, r) => s + (r.status !== 'Missing' ? (Number(r.expenses_amount || 0) + Number(r.payouts_amount || 0)) : 0) + Number(r.admin_expenses_amount || 0), 0);
                const balance = tRevenue - tExp;

                return (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        <div className="bg-white rounded-lg shadow p-4 border-t-4 border-indigo-500">
                            <p className="text-xs text-gray-500 font-medium uppercase tracking-wide">Total Revenue</p>
                            <p className="text-xl font-bold text-indigo-600 mt-1">{formatMoney(tRevenue)}</p>
                        </div>
                        <div className="bg-white rounded-lg shadow p-4 border-t-4 border-orange-400 font-medium">
                            <p className="text-xs text-gray-500 uppercase tracking-wide">Cash</p>
                            <p className="text-xl font-bold text-orange-600 mt-1">{formatMoney(tCash)}</p>
                        </div>
                        <div className="bg-white rounded-lg shadow p-4 border-t-4 border-blue-500">
                            <p className="text-xs text-gray-500 font-medium uppercase tracking-wide">Card</p>
                            <p className="text-xl font-bold text-blue-600 mt-1">{formatMoney(tCard)}</p>
                        </div>
                        <div className="bg-white rounded-lg shadow p-4 border-t-4 border-red-500">
                            <p className="text-xs text-gray-500 font-medium uppercase tracking-wide">Expenses</p>
                            <p className="text-xl font-bold text-red-600 mt-1">{formatMoney(tExp)}</p>
                        </div>
                        <div className="bg-white rounded-lg shadow p-4 border-t-4 border-emerald-500">
                            <p className="text-xs text-gray-500 font-medium uppercase tracking-wide">Balance</p>
                            <p className="text-xl font-bold text-emerald-600 mt-1">{formatMoney(balance)}</p>
                        </div>
                        <div className="bg-white rounded-lg shadow p-4 border-t-4 border-emerald-400">
                            <p className="text-xs text-gray-500 font-medium uppercase tracking-wide">Submitted</p>
                            <p className="text-xl font-bold text-emerald-600 mt-1">{summary.submittedCount} days</p>
                        </div>
                        <div className="bg-white rounded-lg shadow p-4 border-t-4 border-rose-400">
                            <p className="text-xs text-gray-500 font-medium uppercase tracking-wide">Missing</p>
                            <p className="text-xl font-bold text-rose-500 mt-1">{summary.missingCount} days</p>
                        </div>
                    </div>
                );
            })()}

            {/* Main View Block (Table or Calendar) */}
            <div className="bg-white shadow rounded-xl overflow-hidden">
                {!storeId ? (
                    <div className="p-10 text-center text-gray-600 text-sm">Select a store above to view the monthly report.</div>
                ) : loading ? (
                    <div className="p-10 text-center text-gray-600 animate-pulse">Loading...</div>
                ) : viewMode === 'calendar' ? (
                    (() => {
                        const startDay = dayjs(month).startOf('month').startOf('week')
                        const endDay = dayjs(month).endOf('month').endOf('week')
                        const days = []
                        let current = startDay
                        while (current.isBefore(endDay) || current.isSame(endDay, 'day')) {
                            days.push(current)
                            current = current.add(1, 'day')
                        }
                        const WEEK_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
                        return (
                            <div className="p-4 overflow-x-auto">
                                <div className="min-w-[800px]">
                                    <div className="grid grid-cols-7 bg-gray-200 gap-px rounded-xl overflow-hidden border border-gray-200">
                                        {WEEK_DAYS.map(day => (
                                            <div key={day} className="bg-gray-50 py-2.5 text-center text-xs font-semibold text-gray-500 uppercase tracking-wider">
                                                {day}
                                            </div>
                                        ))}
                                        {days.map(date => {
                                            const dateStr = date.format('YYYY-MM-DD')
                                            const isCurrentMonth = date.format('YYYY-MM') === month
                                            const isToday = date.isSame(dayjs().tz(TIMEZONE), 'day')
                                            const isFuture = date.isAfter(dayjs().tz(TIMEZONE), 'day')
                                            const row = data.find(r => r.report_date.split('T')[0] === dateStr)
                                            const isMissing = (!row || row.status === 'Missing') && !isFuture && isCurrentMonth
                                            const isFiltered = (startDate && dateStr < startDate) || (endDate && dateStr > endDate)

                                            const hasReport = !!row && row.status !== 'Missing'
                                            const tRevenue = hasReport ? (Number(row.cash_amount || 0) + Number(row.card_amount || 0)) : 0
                                            const tCash = hasReport ? Number(row.cash_amount || 0) : 0
                                            const tCard = hasReport ? Number(row.card_amount || 0) : 0
                                            const tExp = (hasReport ? (Number(row.expenses_amount || 0) + Number(row.payouts_amount || 0)) : 0) + (row ? Number(row.admin_expenses_amount || 0) : 0)
                                            const balance = tRevenue - tExp

                                            let cellBg = 'bg-white'
                                            let borderStyle = 'border-gray-100'
                                            let badgeColor = ''
                                            let badgeText = ''
                                            let linkUrl = ''

                                            if (!isCurrentMonth) {
                                                cellBg = 'bg-gray-50/50 text-gray-600'
                                            } else if (isFiltered) {
                                                cellBg = 'bg-gray-50/70 text-gray-300 opacity-45'
                                            } else if (isMissing) {
                                                cellBg = 'bg-red-50/60 hover:bg-red-50 transition'
                                                borderStyle = 'border-red-200'
                                                linkUrl = `/admin/reports/new?storeId=${storeId}&date=${dateStr}`
                                            } else if (hasReport && row) {
                                                linkUrl = `/admin/reports/${row.id}`
                                                if (row.status === 'Verified') {
                                                    borderStyle = 'border-green-300'
                                                    badgeColor = 'bg-green-100 text-green-700'
                                                    badgeText = 'Verified'
                                                    cellBg = 'bg-white hover:bg-green-50/20'
                                                } else if (row.status === 'CorrectionRequested') {
                                                    borderStyle = 'border-yellow-300'
                                                    badgeColor = 'bg-yellow-100 text-yellow-700'
                                                    badgeText = 'Correction'
                                                    cellBg = 'bg-white hover:bg-yellow-50/20'
                                                } else {
                                                    borderStyle = 'border-indigo-200'
                                                    badgeColor = 'bg-blue-100 text-blue-700'
                                                    badgeText = 'Submitted'
                                                    cellBg = 'bg-white hover:bg-indigo-50/20'
                                                }
                                            }

                                            const cellContent = (
                                                <div className={`flex flex-col h-full min-h-[135px] p-2.5 border-t-2 ${borderStyle} ${cellBg} relative transition-all`}>
                                                    <div className="flex justify-between items-center mb-1.5">
                                                        <span className={`text-xs font-bold ${!isCurrentMonth ? 'text-gray-600' : isToday ? 'bg-indigo-600 text-white rounded-full w-5 h-5 flex items-center justify-center' : 'text-gray-700'}`}>
                                                            {date.date()}
                                                        </span>
                                                        {isMissing && (
                                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-red-100 text-red-600">
                                                                Missing
                                                            </span>
                                                        )}
                                                    </div>

                                                    {hasReport && (
                                                        <div className="space-y-1 text-[10px] font-semibold text-gray-600 mt-auto">
                                                            <div className={`flex justify-between ${tRevenue > 500 ? 'text-red-600' : 'text-indigo-700'} font-black text-lg border-b border-gray-100 pb-0.5 mb-0.5`}>
                                                                <span>Rev:</span>
                                                                <span>{formatMoney(tRevenue)}</span>
                                                            </div>
                                                            <div className="flex justify-between text-slate-500 font-medium">
                                                                <span>Cash:</span>
                                                                <span>{formatMoney(tCash)}</span>
                                                            </div>
                                                            <div className="flex justify-between text-blue-600 font-medium">
                                                                <span>Card:</span>
                                                                <span>{formatMoney(tCard)}</span>
                                                            </div>
                                                        </div>
                                                    )}

                                                    {isMissing && (
                                                        <div className="flex-1 flex flex-col justify-center items-center gap-1.5 mt-auto">
                                                            <span className="text-[10px] text-red-400 font-medium text-center">No report</span>
                                                            {isCurrentMonth && !isFiltered && (
                                                                <span className="inline-flex bg-red-500 hover:bg-red-600 text-white text-[9px] font-bold px-2.5 py-0.5 rounded-full transition shadow-sm">
                                                                    Submit
                                                                </span>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                            )

                                            if (linkUrl && isCurrentMonth && !isFiltered) {
                                                return (
                                                    <Link key={dateStr} href={linkUrl} className="block select-none focus:outline-none hover:no-underline">
                                                        {cellContent}
                                                    </Link>
                                                )
                                            }

                                            return <div key={dateStr} className="select-none">{cellContent}</div>
                                        })}
                                    </div>
                                </div>
                            </div>
                        )
                    })()
                ) : (
                    <div className="overflow-x-auto">
                        <table className="table-sticky-edges min-w-[1100px] w-full divide-y divide-gray-200">
                            <thead className="bg-gray-50">
                                <tr>
                                    <th className="px-5 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">Date</th>
                                    <th className="px-5 py-3 text-right text-xs font-semibold text-gray-500 uppercase tracking-wider">Total Revenue</th>
                                    <th className="px-5 py-3 text-right text-xs font-semibold text-gray-500 uppercase tracking-wider">Cash</th>
                                    <th className="px-5 py-3 text-right text-xs font-semibold text-gray-500 uppercase tracking-wider">Card</th>
                                    <th className="px-5 py-3 text-right text-xs font-semibold text-gray-500 uppercase tracking-wider">Expenses</th>
                                    <th className="px-5 py-3 text-right text-xs font-semibold text-gray-500 uppercase tracking-wider">Balance</th>
                                    <th className="px-5 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">Submitted By</th>
                                    <th className="px-5 py-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider">Notes</th>
                                    <th className="px-5 py-3 text-center text-xs font-semibold text-gray-500 uppercase tracking-wider">Status</th>
                                </tr>
                            </thead>
                            <tbody className="bg-white divide-y divide-gray-100">
                                {data.length === 0 ? (
                                    <tr>
                                        <td colSpan={9} className="px-5 py-10 text-center text-gray-600">No data for this month yet.</td>
                                    </tr>
                                ) : data.map(row => {
                                    const isMissing = row.status === 'Missing'
                                    const dateStr = row.report_date.split('T')[0]
                                    const todayStr = dayjs().tz(TIMEZONE).format('YYYY-MM-DD')
                                    return (
                                        <tr key={row.id} className={`${isMissing ? 'bg-red-50' : 'hover:bg-gray-50'} transition`}>
                                            <td className="px-5 py-3 text-sm font-semibold text-gray-900 whitespace-nowrap">
                                                {dayjs.utc(row.report_date).format('ddd, M/D/YYYY')}
                                            </td>
                                            <td className="px-5 py-3 text-sm text-right font-black text-indigo-700">
                                                {!isMissing ? `${formatMoney((Number(row.cash_amount || 0) + Number(row.card_amount || 0)))}` : <span className="text-gray-600">—</span>}
                                            </td>
                                            <td className="px-5 py-3 text-sm text-right text-slate-600 font-medium">
                                                {!isMissing ? `${formatMoney(Number(row.cash_amount || 0))}` : <span className="text-gray-600">—</span>}
                                            </td>
                                            <td className="px-5 py-3 text-sm text-right text-blue-700 font-medium">
                                                {!isMissing ? `${formatMoney(Number(row.card_amount || 0))}` : <span className="text-gray-600">—</span>}
                                            </td>
                                            <td className="px-5 py-3 text-sm text-right text-red-600 font-medium">
                                                {!isMissing || (row.admin_expenses_amount || 0) > 0 ? formatMoney((!isMissing ? Number(row.expenses_amount || 0) + Number(row.payouts_amount || 0) : 0) + Number(row.admin_expenses_amount || 0)) : <span className="text-gray-600">—</span>}
                                            </td>
                                            <td className="px-5 py-3 text-sm text-right font-black text-emerald-700 underline decoration-emerald-200">
                                                {!isMissing || (row.admin_expenses_amount || 0) > 0 ? formatMoney((!isMissing ? Number(row.cash_amount || 0) + Number(row.card_amount || 0) : 0) - ((!isMissing ? Number(row.expenses_amount || 0) + Number(row.payouts_amount || 0) : 0) + Number(row.admin_expenses_amount || 0))) : <span className="text-gray-600 font-normal">—</span>}
                                            </td>
                                            <td className="px-5 py-3 text-sm text-gray-500">
                                                {row.submitted_by?.name || <span className="italic text-gray-300">—</span>}
                                            </td>
                                            <td className="px-5 py-3 text-sm text-gray-600 max-w-[180px]">
                                                {row.notes ? (
                                                    <span title={row.notes} className="block truncate cursor-default">
                                                        {row.notes}
                                                    </span>
                                                ) : (
                                                    <span className="italic text-gray-300">—</span>
                                                )}
                                            </td>
                                            <td className="px-5 py-3 text-center">
                                                {isMissing ? (
                                                    dateStr === todayStr ? (
                                                        <Link
                                                            href={`/admin/reports/new?storeId=${storeId}&date=${dateStr}`}
                                                            className="inline-block bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-3 py-1 rounded-full transition"
                                                        >
                                                            Submit
                                                        </Link>
                                                    ) : (
                                                        <Link
                                                            href={`/admin/reports/new?storeId=${storeId}&date=${dateStr}`}
                                                            className="inline-block bg-red-100 hover:bg-red-200 text-red-600 text-xs font-semibold px-3 py-1 rounded-full transition"
                                                        >
                                                            Missing
                                                        </Link>
                                                    )
                                                ) : (
                                                    <Link
                                                        href={`/admin/reports/${row.id}`}
                                                        className={`inline-block text-xs font-semibold px-3 py-1 rounded-full transition ${row.status === 'Verified'
                                                                ? 'bg-green-100 text-green-700 hover:bg-green-200'
                                                                : row.status === 'CorrectionRequested'
                                                                    ? 'bg-yellow-100 text-yellow-700 hover:bg-yellow-200'
                                                                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                                                            }`}
                                                    >
                                                        {row.status === 'Verified' ? '✓ Verified' : row.status === 'CorrectionRequested' ? '⚠ Correction' : 'View'}
                                                    </Link>
                                                )}
                                            </td>
                                        </tr>
                                    )
                                })}
                            </tbody>
                            <tfoot className="bg-slate-50 border-t-2 border-slate-200">
                                <tr>
                                    <td className="px-5 py-4 text-sm font-black text-slate-700 uppercase tracking-wider">Monthly Totals</td>
                                    <td className="px-5 py-4 text-sm text-right font-black text-indigo-800">
                                        {formatMoney(data.reduce((s, r) => s + (r.status !== 'Missing' ? (Number(r.cash_amount || 0) + Number(r.card_amount || 0)) : 0), 0))}
                                    </td>
                                    <td className="px-5 py-4 text-sm text-right font-black text-slate-700">
                                        {formatMoney(data.reduce((s, r) => s + (r.status !== 'Missing' ? Number(r.cash_amount || 0) : 0), 0))}
                                    </td>
                                    <td className="px-5 py-4 text-sm text-right font-black text-blue-700">
                                        {formatMoney(data.reduce((s, r) => s + (r.status !== 'Missing' ? Number(r.card_amount || 0) : 0), 0))}
                                    </td>
                                    <td className="px-5 py-4 text-sm text-right font-black text-red-700">
                                        {formatMoney(data.reduce((s, r) => s + (r.status !== 'Missing' ? (Number(r.expenses_amount || 0) + Number(r.payouts_amount || 0)) : 0) + Number(r.admin_expenses_amount || 0), 0))}
                                    </td>
                                    <td className="px-5 py-4 text-sm text-right font-black text-emerald-800">
                                        {formatMoney(data.reduce((s, r) => s + ((r.status !== 'Missing' ? (Number(r.cash_amount || 0) + Number(r.card_amount || 0)) : 0) - ((r.status !== 'Missing' ? Number(r.expenses_amount || 0) + Number(r.payouts_amount || 0) : 0) + Number(r.admin_expenses_amount || 0))), 0))}
                                    </td>
                                    <td colSpan={3} />
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                )}
            </div>
        </div>
    )
}

export default function AdminMonthlyReportPage() {
    return (
        <Suspense fallback={<div className="p-10 text-center text-gray-600 animate-pulse">Loading...</div>}>
            <MonthlyReportContent />
        </Suspense>
    )
}
