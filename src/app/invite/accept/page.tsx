"use client"
import { Suspense, useEffect, useState } from "react"
import { useSearchParams, useRouter } from "next/navigation"
import Link from "next/link"

type Preview = { email: string; name: string | null; role: string; companyName: string; storeName: string | null }
const input = "mt-1 block w-full px-4 py-3 bg-white text-gray-900 border border-gray-300 rounded-lg focus:outline-none focus:ring-blue-500 focus:border-blue-500 sm:text-sm"
const label = "block text-sm font-medium text-gray-700"

function AcceptInvite() {
    const token = useSearchParams().get("token") || ""
    const router = useRouter()
    const [preview, setPreview] = useState<Preview | null>(null)
    const [error, setError] = useState(token ? "" : "This invite link is missing its token.")
    const [name, setName] = useState("")
    const [password, setPassword] = useState("")
    const [confirm, setConfirm] = useState("")
    const [busy, setBusy] = useState(false)
    const [done, setDone] = useState(false)

    useEffect(() => {
        if (!token) return
        fetch(`/api/invites/accept?token=${encodeURIComponent(token)}`)
            .then(async r => {
                const d = await r.json().catch(() => ({}))
                if (!r.ok) throw new Error(d.error || "This invite link is invalid or has expired")
                setPreview(d); setName(d.name || "")
            })
            .catch(e => setError(e.message))
    }, [token])

    async function submit(e: React.FormEvent) {
        e.preventDefault()
        if (password !== confirm) { setError("Passwords do not match."); return }
        setBusy(true); setError("")
        const res = await fetch("/api/invites/accept", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token, name, password }),
        })
        const data = await res.json().catch(() => ({}))
        setBusy(false)
        if (res.ok) setDone(true)
        else setError(data.error || "Could not accept this invite")
    }

    return (
        <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
            <div className="max-w-md w-full p-8 bg-white rounded-lg shadow-md">
                <h2 className="text-3xl font-bold text-center text-gray-800 mb-2">FixUp</h2>
                {done ? (
                    <div className="text-center space-y-4">
                        <p className="text-green-700 font-medium">Your account is ready.</p>
                        <button onClick={() => router.push("/login")}
                            className="w-full bg-blue-600 hover:bg-blue-700 text-white py-2 px-4 rounded-md font-medium">
                            Sign in</button>
                    </div>
                ) : error && !preview ? (
                    <div className="space-y-4">
                        <p className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded">{error}</p>
                        <p className="text-sm text-gray-600 text-center">
                            Ask your Admin or Manager to send a fresh invite, or{" "}
                            <Link href="/login" className="text-blue-600 hover:underline">sign in</Link> if you already have an account.
                        </p>
                    </div>
                ) : !preview ? (
                    <p className="text-center text-gray-500">Checking your invite…</p>
                ) : (
                    <>
                        <p className="text-center text-sm text-gray-600 mb-6">
                            You&apos;re invited to <strong>{preview.companyName}</strong> as {preview.role}
                            {preview.storeName ? <> at <strong>{preview.storeName}</strong></> : null}.
                            Set a password for {preview.email} to activate your account.
                        </p>
                        {error && <p className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded mb-4">{error}</p>}
                        <form onSubmit={submit} className="space-y-4">
                            <div><label className={label} htmlFor="acc-name">Your full name</label>
                                <input id="acc-name" required className={input} value={name}
                                    onChange={e => setName(e.target.value)} autoComplete="name" /></div>
                            <div><label className={label} htmlFor="acc-password">Password (at least 12 characters)</label>
                                <input id="acc-password" type="password" required minLength={12} className={input}
                                    value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" /></div>
                            <div><label className={label} htmlFor="acc-confirm">Confirm password</label>
                                <input id="acc-confirm" type="password" required minLength={12} className={input}
                                    value={confirm} onChange={e => setConfirm(e.target.value)} autoComplete="new-password" /></div>
                            <button disabled={busy}
                                className="w-full bg-blue-600 hover:bg-blue-700 text-white py-2 px-4 rounded-md font-medium disabled:opacity-50">
                                {busy ? "Creating account…" : "Accept invite & create account"}</button>
                        </form>
                    </>
                )}
                <p className="text-center text-xs text-gray-400 mt-6">
                    <Link href="/privacy" className="hover:underline">Privacy</Link>{" · "}
                    <Link href="/terms" className="hover:underline">Terms</Link>
                </p>
            </div>
        </div>
    )
}

export default function AcceptInvitePage() {
    return <Suspense fallback={null}><AcceptInvite /></Suspense>
}
