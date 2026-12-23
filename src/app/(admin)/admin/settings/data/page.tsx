"use client"
import { useEffect, useState } from "react"
import { signOut } from "next-auth/react"
import toast from "react-hot-toast"

const input = "mt-1 block w-full px-3 py-2 border border-gray-300 rounded focus:ring-blue-500 focus:border-blue-500 bg-white text-gray-900"
const label = "block text-sm font-medium text-gray-700"
const btn = "inline-block bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 rounded"

export default function DataSettingsPage() {
    const today = new Date().toISOString().slice(0, 10)
    const [from, setFrom] = useState(`${today.slice(0, 8)}01`)
    const [to, setTo] = useState(today)
    const [companyName, setCompanyName] = useState("")
    const [confirmation, setConfirmation] = useState("")
    const [busy, setBusy] = useState(false)

    useEffect(() => {
        fetch("/api/user/company").then(r => r.json())
            .then(c => { if (c?.name) setCompanyName(c.name) }).catch(() => {})
    }, [])

    async function deleteCompany() {
        setBusy(true)
        const res = await fetch("/api/admin/company", {
            method: "DELETE", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ confirmation }),
        })
        const data = await res.json().catch(() => ({}))
        setBusy(false)
        if (res.ok) {
            toast.success("Company deleted. Signing you out…")
            await signOut({ callbackUrl: "/login" })
        } else toast.error(data.error || "Could not delete company")
    }

    return (
        <div className="max-w-3xl mx-auto space-y-6">
            <div className="bg-white p-6 sm:p-8 rounded-lg shadow">
                <h2 className="text-2xl font-bold text-gray-800 mb-1">Data &amp; exports</h2>
                <p className="text-sm text-gray-500 mb-6">
                    Your company&apos;s data belongs to you. Exports never include passwords,
                    tax IDs, or two-factor secrets.
                </p>
                <div className="flex flex-wrap gap-3">
                    <a className={btn} href="/api/admin/company/export?format=json">
                        Download full export (JSON)</a>
                    <a className={btn} href="/api/admin/company/export?format=reports-csv">
                        Download reports (CSV)</a>
                </div>
                <p className="text-sm text-gray-500 mt-3">
                    The JSON bundle includes stores, users, categories, daily reports, and expenses.
                </p>
            </div>

            <div className="bg-white p-6 sm:p-8 rounded-lg shadow">
                <h3 className="text-lg font-semibold mb-1">QuickBooks export</h3>
                <p className="text-sm text-gray-500 mb-4">
                    Journal-style CSV (Date, Account, Debit, Credit, Memo, Name) for review in
                    QuickBooks Online: daily sales split into cash, card clearing, expenses, and
                    payouts, plus approved store expenses. Map the account names to your own chart
                    of accounts and verify totals before posting — this is a convenience export,
                    not a tax filing.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
                    <div><label className={label} htmlFor="qb-from">From</label>
                        <input id="qb-from" type="date" className={input} value={from}
                            onChange={e => setFrom(e.target.value)} /></div>
                    <div><label className={label} htmlFor="qb-to">To</label>
                        <input id="qb-to" type="date" className={input} value={to}
                            onChange={e => setTo(e.target.value)} /></div>
                </div>
                <a className={btn} href={`/api/admin/exports/quickbooks?from=${from}&to=${to}`}>
                    Download QuickBooks CSV</a>
            </div>

            <div className="bg-white p-6 sm:p-8 rounded-lg shadow border border-red-200">
                <h3 className="text-lg font-semibold text-red-700 mb-1">Delete company</h3>
                <p className="text-sm text-gray-600 mb-4">
                    This immediately blocks sign-in for everyone in {companyName || "your company"},
                    revokes pending invites, and marks the workspace deleted. Records are retained
                    for a limited period, then removed. There is no self-service undo — export your
                    data first. To confirm, type the exact company name
                    {companyName ? <> (<strong>{companyName}</strong>)</> : null}.
                </p>
                <label className={label} htmlFor="del-confirm">Company name</label>
                <input id="del-confirm" className={`${input} mb-4`} value={confirmation}
                    onChange={e => setConfirmation(e.target.value)} autoComplete="off" />
                <button disabled={busy || !companyName || confirmation !== companyName}
                    onClick={deleteCompany}
                    className="bg-red-600 hover:bg-red-700 text-white px-5 py-2 rounded disabled:opacity-50">
                    {busy ? "Deleting…" : "Delete company"}</button>
            </div>
        </div>
    )
}
