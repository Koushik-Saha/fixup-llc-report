"use client"
import { useEffect, useState } from "react"
import Link from "next/link"
import toast from "react-hot-toast"
import { DEFAULT_TIMEZONE } from "@/lib/time"

// Guided setup: 1) company basics 2) first store 3) invite staff.
// Replaces the old placeholder "Main Location / Update Me" store: if one is
// still present it is edited in place instead of creating a second store.
type Store = { id: string; name: string; address: string; city: string; state: string; zip_code: string; max_members: number; status: string; operating_hours?: unknown }
const isPlaceholder = (s: Store) => s.name === "Main Location" && s.zip_code === "00000"
const input = "mt-1 block w-full px-3 py-2 border border-gray-300 rounded focus:ring-blue-500 focus:border-blue-500 bg-white text-gray-900"
const label = "block text-sm font-medium text-gray-700"

export default function OnboardingPage() {
    const [step, setStep] = useState(1)
    const [busy, setBusy] = useState(false)
    const [company, setCompany] = useState({ name: "", primary_color: "#6366f1" })
    const [placeholder, setPlaceholder] = useState<Store | null>(null)
    const [storeCount, setStoreCount] = useState(0)
    const [store, setStore] = useState({ name: "", address: "", city: "", state: "", zip_code: "", timezone: DEFAULT_TIMEZONE })
    const [savedStoreId, setSavedStoreId] = useState<string | null>(null)
    const [inviteText, setInviteText] = useState("")
    const [inviteRole, setInviteRole] = useState("Staff")
    const [inviteResults, setInviteResults] = useState<string[]>([])

    useEffect(() => {
        fetch("/api/user/company").then(r => r.json()).then(c => {
            if (c) setCompany({ name: c.name || "", primary_color: c.primary_color || "#6366f1" })
        }).catch(() => {})
        fetch("/api/admin/stores").then(r => r.json()).then((stores: Store[]) => {
            if (!Array.isArray(stores)) return
            setStoreCount(stores.length)
            const ph = stores.find(isPlaceholder)
            if (ph) setPlaceholder(ph)
        }).catch(() => {})
    }, [])

    async function saveCompany(e: React.FormEvent) {
        e.preventDefault(); setBusy(true)
        const res = await fetch("/api/user/company", {
            method: "PATCH", headers: { "Content-Type": "application/json" },
            body: JSON.stringify(company),
        })
        setBusy(false)
        if (res.ok) { toast.success("Company saved"); setStep(2) }
        else toast.error((await res.json().catch(() => ({}))).error || "Could not save company")
    }

    async function saveStore(e: React.FormEvent) {
        e.preventDefault(); setBusy(true)
        const res = placeholder
            ? await fetch(`/api/admin/stores/${placeholder.id}`, {
                method: "PUT", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    ...store, max_members: placeholder.max_members || 3,
                    status: "Active", operating_hours: placeholder.operating_hours,
                }),
            })
            : await fetch("/api/admin/stores", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify(store),
            })
        const data = await res.json().catch(() => ({}))
        setBusy(false)
        if (res.ok) {
            toast.success(placeholder ? "First store updated" : "First store created")
            setSavedStoreId(data.id || placeholder?.id || null)
            setPlaceholder(null); setStep(3)
        } else toast.error(data.error || "Could not save store")
    }

    async function sendInvites(e: React.FormEvent) {
        e.preventDefault(); setBusy(true)
        const emails = inviteText.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean)
        const results: string[] = []
        for (const email of emails) {
            const res = await fetch("/api/admin/invites", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email, role: inviteRole, store_id: savedStoreId }),
            })
            const data = await res.json().catch(() => ({}))
            results.push(res.ok
                ? `${email}: invited${data.emailSent ? "" : " (email could not be sent — check email settings, then re-invite)"}`
                : `${email}: ${data.error || "failed"}`)
        }
        setInviteResults(results); setBusy(false)
        if (emails.length) setStep(4)
    }

    const steps = ["Company", "First store", "Invite staff", "Done"]
    return (
        <div className="max-w-2xl mx-auto bg-white p-6 sm:p-8 rounded-lg shadow">
            <h2 className="text-2xl font-bold text-gray-800 mb-1">Set up your workspace</h2>
            <p className="text-sm text-gray-500 mb-6">Three quick steps. You can skip and come back — nothing here is final.</p>
            <ol className="flex flex-wrap gap-2 mb-8" aria-label="Setup progress">
                {steps.map((s, i) => (
                    <li key={s} aria-current={step === i + 1 ? "step" : undefined}
                        className={`px-3 py-1 rounded-full text-sm font-medium ${step === i + 1 ? "bg-blue-600 text-white" : step > i + 1 ? "bg-green-100 text-green-800" : "bg-gray-100 text-gray-500"}`}>
                        {i + 1}. {s}
                    </li>
                ))}
            </ol>

            {step === 1 && (
                <form onSubmit={saveCompany} className="space-y-4">
                    <div><label className={label} htmlFor="co-name">Company name</label>
                        <input id="co-name" required className={input} value={company.name}
                            onChange={e => setCompany({ ...company, name: e.target.value })} /></div>
                    <div><label className={label} htmlFor="co-color">Brand color</label>
                        <input id="co-color" type="color" className="mt-1 h-10 w-20 border border-gray-300 rounded bg-white"
                            value={company.primary_color}
                            onChange={e => setCompany({ ...company, primary_color: e.target.value })} /></div>
                    <button disabled={busy} className="bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 rounded disabled:opacity-50">
                        {busy ? "Saving…" : "Save & continue"}</button>
                </form>
            )}

            {step === 2 && (
                <form onSubmit={saveStore} className="space-y-4">
                    {placeholder
                        ? <p className="text-sm bg-amber-50 border border-amber-200 rounded p-3">Your workspace still has the placeholder store. Fill in the real details and we&apos;ll update it in place.</p>
                        : storeCount > 0
                            ? <p className="text-sm bg-gray-50 border rounded p-3">You already have {storeCount} store{storeCount === 1 ? "" : "s"}. Add another below, or skip to invites. Bulk-add with <Link className="text-blue-600 hover:underline" href="/admin/import">CSV import</Link>.</p>
                            : null}
                    <div><label className={label} htmlFor="st-name">Store name</label>
                        <input id="st-name" required className={input} value={store.name} onChange={e => setStore({ ...store, name: e.target.value })} /></div>
                    <div><label className={label} htmlFor="st-address">Address</label>
                        <input id="st-address" required className={input} value={store.address} onChange={e => setStore({ ...store, address: e.target.value })} /></div>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                        <div className="sm:col-span-2"><label className={label} htmlFor="st-city">City</label>
                            <input id="st-city" required className={input} value={store.city} onChange={e => setStore({ ...store, city: e.target.value })} /></div>
                        <div><label className={label} htmlFor="st-state">State</label>
                            <input id="st-state" required maxLength={2} className={input} value={store.state} onChange={e => setStore({ ...store, state: e.target.value.toUpperCase() })} /></div>
                        <div><label className={label} htmlFor="st-zip">ZIP</label>
                            <input id="st-zip" required className={input} value={store.zip_code} onChange={e => setStore({ ...store, zip_code: e.target.value })} /></div>
                    </div>
                    <div><label className={label} htmlFor="st-tz">Store timezone (report deadlines use this)</label>
                        <input id="st-tz" className={input} value={store.timezone} onChange={e => setStore({ ...store, timezone: e.target.value })} /></div>
                    <div className="flex gap-3">
                        <button disabled={busy} className="bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 rounded disabled:opacity-50">
                            {busy ? "Saving…" : placeholder ? "Update store & continue" : "Create store & continue"}</button>
                        <button type="button" onClick={() => setStep(3)} className="px-4 py-2 rounded border">Skip</button>
                    </div>
                </form>
            )}

            {step === 3 && (
                <form onSubmit={sendInvites} className="space-y-4">
                    <p className="text-sm text-gray-600">Invite staff by email — each person sets their own password from the invite link (valid 7 days). One email per line, or separated by commas.</p>
                    <div><label className={label} htmlFor="inv-emails">Email addresses</label>
                        <textarea id="inv-emails" rows={4} className={input} value={inviteText}
                            placeholder={"jane@example.com\nsam@example.com"}
                            onChange={e => setInviteText(e.target.value)} /></div>
                    <div><label className={label} htmlFor="inv-role">Role for these invites</label>
                        <select id="inv-role" className={input} value={inviteRole} onChange={e => setInviteRole(e.target.value)}>
                            <option>Staff</option><option>Manager</option>
                        </select></div>
                    <div className="flex gap-3">
                        <button disabled={busy || !inviteText.trim()} className="bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 rounded disabled:opacity-50">
                            {busy ? "Sending…" : "Send invites"}</button>
                        <button type="button" onClick={() => setStep(4)} className="px-4 py-2 rounded border">Skip for now</button>
                    </div>
                    <p className="text-sm text-gray-500">Importing many people or stores? Use <Link className="text-blue-600 hover:underline" href="/admin/import">CSV import</Link>.</p>
                </form>
            )}

            {step === 4 && (
                <div className="space-y-4">
                    <p className="text-green-700 font-medium">Setup complete.</p>
                    {inviteResults.length > 0 && (
                        <ul className="text-sm bg-gray-50 border rounded p-3 space-y-1">
                            {inviteResults.map(r => <li key={r}>{r}</li>)}
                        </ul>
                    )}
                    <div className="flex flex-wrap gap-3">
                        <Link href="/admin/dashboard" className="bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 rounded">Go to dashboard</Link>
                        <Link href="/admin/invites" className="px-4 py-2 rounded border">Manage invites</Link>
                        <Link href="/admin/import" className="px-4 py-2 rounded border">CSV import</Link>
                    </div>
                </div>
            )}
        </div>
    )
}
