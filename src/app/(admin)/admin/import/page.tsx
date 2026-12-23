"use client"
import { useState } from "react"
import toast from "react-hot-toast"

type RowResult = { line: number; data: Record<string, unknown> | null; errors: string[]; duplicate: boolean }
type ImportResponse = {
    kind: string; dryRun: boolean; total: number; valid: number; created: number
    emailsSent?: number; rows: RowResult[]; error?: string
}
const input = "mt-1 block w-full px-3 py-2 border border-gray-300 rounded focus:ring-blue-500 focus:border-blue-500 bg-white text-gray-900"

export default function ImportPage() {
    const [kind, setKind] = useState<"stores" | "staff">("stores")
    const [csv, setCsv] = useState("")
    const [fileName, setFileName] = useState("")
    const [result, setResult] = useState<ImportResponse | null>(null)
    const [busy, setBusy] = useState(false)

    async function run(dryRun: boolean) {
        setBusy(true)
        const res = await fetch("/api/admin/import", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ kind, csv, dryRun }),
        })
        const data = await res.json().catch(() => ({}))
        setBusy(false)
        if (!res.ok) { toast.error(data.error || "Import failed"); setResult(null); return }
        setResult(data)
        if (!dryRun) toast.success(kind === "stores"
            ? `Imported ${data.created} store(s)`
            : `Invited ${data.created} staff member(s) by email`)
    }

    return (
        <div className="max-w-4xl mx-auto bg-white p-6 sm:p-8 rounded-lg shadow">
            <h2 className="text-2xl font-bold text-gray-800 mb-1">CSV import</h2>
            <p className="text-sm text-gray-500 mb-6">
                Add stores or staff in bulk. Preview first — nothing is written until you confirm.
                Staff are invited by email to set their own password; never put passwords in a CSV.
            </p>
            <div className="flex flex-wrap gap-3 mb-4" role="tablist" aria-label="Import type">
                {(["stores", "staff"] as const).map(k => (
                    <button key={k} role="tab" aria-selected={kind === k}
                        onClick={() => { setKind(k); setResult(null) }}
                        className={`px-4 py-2 rounded font-medium capitalize ${kind === k ? "bg-blue-600 text-white" : "border"}`}>
                        {k}
                    </button>
                ))}
                <a href={`/api/admin/import/template?kind=${kind}`}
                    className="px-4 py-2 rounded border text-blue-700 hover:bg-blue-50">
                    Download {kind} template CSV
                </a>
            </div>
            <label className="block text-sm font-medium text-gray-700" htmlFor="csv-file">Upload a CSV file</label>
            <input id="csv-file" type="file" accept=".csv,text/csv" className="mt-1 mb-4 block text-sm"
                onChange={async e => {
                    const f = e.target.files?.[0]
                    if (!f) return
                    setFileName(f.name); setCsv(await f.text()); setResult(null)
                }} />
            <label className="block text-sm font-medium text-gray-700" htmlFor="csv-text">
                …or paste CSV{fileName ? ` (loaded: ${fileName})` : ""}
            </label>
            <textarea id="csv-text" rows={8} className={`${input} font-mono text-xs`} value={csv}
                placeholder={kind === "stores"
                    ? "name,address,city,state,zip_code,timezone,max_members"
                    : "name,email,role,store_name,phone"}
                onChange={e => { setCsv(e.target.value); setResult(null) }} />
            <div className="flex flex-wrap gap-3 mt-4">
                <button disabled={busy || !csv.trim()} onClick={() => run(true)}
                    className="bg-gray-800 hover:bg-gray-900 text-white px-5 py-2 rounded disabled:opacity-50">
                    {busy ? "Working…" : "Preview"}
                </button>
                <button disabled={busy || !result?.dryRun || result.valid === 0} onClick={() => run(false)}
                    className="bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 rounded disabled:opacity-50">
                    {kind === "stores" ? `Import ${result?.valid ?? 0} valid store(s)` : `Invite ${result?.valid ?? 0} valid staff`}
                </button>
            </div>

            {result && (
                <div className="mt-6">
                    <p className="text-sm font-medium mb-2">
                        {result.dryRun ? "Preview" : "Done"}: {result.valid} of {result.total} row(s) valid
                        {!result.dryRun && `, ${result.created} ${kind === "stores" ? "created" : "invited"}`}
                        {!result.dryRun && kind === "staff" && ` (${result.emailsSent ?? 0} invite emails sent)`}.
                        Rows with errors are skipped.
                    </p>
                    <div className="overflow-x-auto border rounded">
                        <table className="min-w-full text-sm">
                            <thead className="bg-gray-50 text-left"><tr>
                                <th className="px-3 py-2">Line</th><th className="px-3 py-2">Row</th><th className="px-3 py-2">Status</th>
                            </tr></thead>
                            <tbody>
                                {result.rows.map(r => (
                                    <tr key={r.line} className="border-t">
                                        <td className="px-3 py-2">{r.line}</td>
                                        <td className="px-3 py-2 font-mono text-xs">
                                            {r.data ? Object.values(r.data).join(" · ") : "—"}
                                        </td>
                                        <td className={`px-3 py-2 ${r.errors.length ? "text-red-600" : "text-green-700"}`}>
                                            {r.errors.length ? r.errors.join("; ") : result.dryRun ? "Ready" : "Imported"}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}
        </div>
    )
}
