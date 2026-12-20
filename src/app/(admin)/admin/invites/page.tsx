"use client"
import { useCallback, useEffect, useState } from "react"
import { useSession } from "next-auth/react"
import toast from "react-hot-toast"

type Invite = {
    id: string; email: string; name: string | null; role: string; status: string
    expires_at: string; createdAt: string
    store: { id: string; name: string } | null
    invited_by: { name: string }
}
type Store = { id: string; name: string }
const input = "mt-1 block w-full px-3 py-2 border border-gray-300 rounded focus:ring-blue-500 focus:border-blue-500 bg-white text-gray-900"
const label = "block text-sm font-medium text-gray-700"

export default function InvitesPage() {
    const { data: session } = useSession()
    const isAdmin = session?.user?.role === "Admin"
    const [invites, setInvites] = useState<Invite[]>([])
    const [stores, setStores] = useState<Store[]>([])
    const [form, setForm] = useState({ email: "", name: "", role: "Staff", store_id: "" })
    const [busy, setBusy] = useState(false)

    const load = useCallback(() => {
        fetch("/api/admin/invites").then(r => r.json())
            .then(d => { if (Array.isArray(d)) setInvites(d) }).catch(() => {})
    }, [])
    useEffect(() => {
        load()
        fetch("/api/admin/stores?status=Active").then(r => r.json())
            .then(d => { if (Array.isArray(d)) setStores(d) }).catch(() => {})
    }, [load])

    async function create(e: React.FormEvent) {
        e.preventDefault(); setBusy(true)
        const res = await fetch("/api/admin/invites", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...form, store_id: form.store_id || null }),
        })
        const data = await res.json().catch(() => ({}))
        setBusy(false)
        if (res.ok) {
            toast.success(data.emailSent ? "Invite email sent" : "Invite created, but the email could not be sent — check email settings, then re-invite")
            setForm({ email: "", name: "", role: "Staff", store_id: "" }); load()
        } else toast.error(data.error || "Could not create invite")
    }

    async function revoke(id: string, email: string) {
        if (!confirm(`Revoke the pending invite for ${email}? Their link will stop working.`)) return
        const res = await fetch(`/api/admin/invites/${id}`, { method: "DELETE" })
        if (res.ok) { toast.success("Invite revoked"); load() }
        else toast.error((await res.json().catch(() => ({}))).error || "Could not revoke invite")
    }

    return (
        <div className="max-w-4xl mx-auto space-y-6">
            <div className="bg-white p-6 sm:p-8 rounded-lg shadow">
                <h2 className="text-2xl font-bold text-gray-800 mb-1">Invite by email</h2>
                <p className="text-sm text-gray-500 mb-6">
                    The invite link is valid for 7 days and can be used once. The person sets
                    their own password — no shared or temporary passwords.
                    {!isAdmin && " As a Manager you can invite Staff to your own stores."}
                </p>
                <form onSubmit={create} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div><label className={label} htmlFor="inv-email">Email</label>
                        <input id="inv-email" type="email" required className={input} value={form.email}
                            onChange={e => setForm({ ...form, email: e.target.value })} /></div>
                    <div><label className={label} htmlFor="inv-name">Name (optional)</label>
                        <input id="inv-name" className={input} value={form.name}
                            onChange={e => setForm({ ...form, name: e.target.value })} /></div>
                    {isAdmin && (
                        <div><label className={label} htmlFor="inv-role">Role</label>
                            <select id="inv-role" className={input} value={form.role}
                                onChange={e => setForm({ ...form, role: e.target.value })}>
                                <option>Staff</option><option>Manager</option>
                            </select></div>
                    )}
                    <div><label className={label} htmlFor="inv-store">Store (optional)</label>
                        <select id="inv-store" className={input} value={form.store_id}
                            onChange={e => setForm({ ...form, store_id: e.target.value })}>
                            <option value="">No store yet</option>
                            {stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </select></div>
                    <div className="sm:col-span-2">
                        <button disabled={busy} className="bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 rounded disabled:opacity-50">
                            {busy ? "Sending…" : "Send invite"}</button>
                    </div>
                </form>
            </div>

            <div className="bg-white p-6 sm:p-8 rounded-lg shadow overflow-x-auto">
                <h3 className="text-lg font-semibold mb-4">Invites</h3>
                {invites.length === 0 ? <p className="text-sm text-gray-500">No invites yet.</p> : (
                    <table className="min-w-full text-sm">
                        <thead className="bg-gray-50 text-left"><tr>
                            <th className="px-3 py-2">Email</th><th className="px-3 py-2">Role</th>
                            <th className="px-3 py-2">Store</th><th className="px-3 py-2">Status</th>
                            <th className="px-3 py-2">Expires</th><th className="px-3 py-2">Invited by</th><th className="px-3 py-2"></th>
                        </tr></thead>
                        <tbody>
                            {invites.map(i => (
                                <tr key={i.id} className="border-t">
                                    <td className="px-3 py-2">{i.email}{i.name ? <span className="text-gray-500"> ({i.name})</span> : null}</td>
                                    <td className="px-3 py-2">{i.role}</td>
                                    <td className="px-3 py-2">{i.store?.name || "—"}</td>
                                    <td className="px-3 py-2">{i.status}</td>
                                    <td className="px-3 py-2">{new Date(i.expires_at).toLocaleDateString()}</td>
                                    <td className="px-3 py-2">{i.invited_by.name}</td>
                                    <td className="px-3 py-2">
                                        {i.status === "Pending" && (
                                            <button onClick={() => revoke(i.id, i.email)}
                                                className="text-red-600 hover:underline">Revoke</button>
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>
        </div>
    )
}
