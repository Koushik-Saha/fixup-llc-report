"use client"
import { useEffect, useState, use } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import toast from "react-hot-toast"
import { formatMoney } from "@/lib/money"
import PaymentMethodsFields, { digitalTotal } from "@/components/PaymentMethodsFields"
import { emptyPaymentFormState, paymentFormStateFromReport, paymentPayload } from "@/lib/report-payments"

function formatTimeForInput(timeStr: string | null | undefined): string {
    if (!timeStr) return ""
    if (timeStr.includes('T')) {
        const d = new Date(timeStr)
        if (!isNaN(d.getTime())) {
            return `${d.getUTCHours().toString().padStart(2, '0')}:${d.getUTCMinutes().toString().padStart(2, '0')}`
        }
    }
    if (timeStr.toLowerCase().includes('am') || timeStr.toLowerCase().includes('pm')) {
        const parts = timeStr.trim().split(/\s+/)
        if (parts.length === 2) {
            const timePart = parts[0]
            const period = parts[1].toLowerCase()
            const timeParts = timePart.split(':')
            if (timeParts.length >= 2) {
                let hours = Number(timeParts[0])
                const minutes = timeParts[1].padStart(2, '0')
                if (period === 'pm' && hours !== 12) hours += 12
                if (period === 'am' && hours === 12) hours = 0
                return `${hours.toString().padStart(2, '0')}:${minutes}`
            }
        }
    }
    const match24 = timeStr.trim().match(/^([0-1]?[0-9]|2[0-3]):([0-5][0-9])/)
    if (match24) {
        return `${match24[1].padStart(2, '0')}:${match24[2]}`
    }
    return ""
}

export default function AdminEditReportPage({ params }: { params: Promise<{ id: string }> }) {
    const router = useRouter()
    const { id } = use(params)
    const [loading, setLoading] = useState(true)
    const [submitting, setSubmitting] = useState(false)
    const [error, setError] = useState("")

    const [cash, setCash] = useState("")
    const [card, setCard] = useState("")
    const [expenses, setExpenses] = useState("")
    const [payouts, setPayouts] = useState("")
    const [payments, setPayments] = useState(emptyPaymentFormState)
    const [timeIn, setTimeIn] = useState("")
    const [timeOut, setTimeOut] = useState("")
    const [notes, setNotes] = useState("")
    const [editReason, setEditReason] = useState("")
    const [existingImages, setExistingImages] = useState<any[]>([])
    const [files, setFiles] = useState<File[]>([])
    const [saleItems, setSaleItems] = useState<{ category: string, description: string, quantity: number, unit_price: number | string }[]>([])
    const [storeId, setStoreId] = useState("")
    const [availableUsers, setAvailableUsers] = useState<any[]>([])
    const [selectedStaffIds, setSelectedStaffIds] = useState<string[]>([])
    const [addPersonnelValue, setAddPersonnelValue] = useState("")

    useEffect(() => {
        fetch(`/api/admin/reports/${id}`)
            .then(res => res.json())
            .then(data => {
                if (data.error) setError(data.error)
                else {
                    // 2-decimal strings: never show float artifacts like 57.869998931884766
                    setCash(Number(data.cash_amount || 0).toFixed(2))
                    setCard(Number(data.card_amount || 0).toFixed(2))
                    setExpenses(Number(data.expenses_amount || 0).toFixed(2))
                    setPayouts(Number(data.payouts_amount || 0).toFixed(2))
                    setPayments(paymentFormStateFromReport(data))
                    setTimeIn(formatTimeForInput(data.time_in))
                    setTimeOut(formatTimeForInput(data.time_out))
                    setNotes(data.notes || "")
                    setExistingImages(data.images || [])
                    setStoreId(data.store_id || "")
                    if (data.assignees && data.assignees.length > 0) {
                        setSelectedStaffIds(data.assignees.map((a: any) => a.id))
                    }
                    if (data.sale_items && data.sale_items.length > 0) {
                        setSaleItems(data.sale_items.map((i: any) => ({ ...i, unit_price: Number(i.unit_price || 0).toFixed(2) })))
                    }
                }
                setLoading(false)
            })
            .catch(() => {
                setError("Failed to load report")
                setLoading(false)
            })
    }, [id])

    // Fetch store members when storeId is known
    useEffect(() => {
        if (!storeId) return
        fetch(`/api/admin/users?storeId=${storeId}&status=Active`)
            .then(res => res.json())
            .then(data => setAvailableUsers(Array.isArray(data) ? data : []))
            .catch(() => {})
    }, [storeId])

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files) {
            const selectedFiles = Array.from(e.target.files)
            if (existingImages.length + files.length + selectedFiles.length > 10) {
                toast.error("Maximum 10 images allowed.")
                return
            }
            setFiles([...files, ...selectedFiles])
        }
    }

    const removeExistingImage = (id: string) => {
        setExistingImages(existingImages.filter(img => img.id !== id))
    }

    const removeNewFile = (index: number) => {
        setFiles(files.filter((_, i) => i !== index))
    }

    const uploadFileToS3 = async (file: File) => {
        const presignRes = await fetch("/api/staff/upload/presign", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ filename: file.name, contentType: file.type })
        })
        if (!presignRes.ok) throw new Error("Failed to get upload securely")
        const { presignedUrl, publicUrl } = await presignRes.json()
        const uploadRes = await fetch(presignedUrl, {
            method: "PUT",
            headers: { "Content-Type": file.type },
            body: file
        })
        if (!uploadRes.ok) throw new Error("Failed to upload image")
        return publicUrl
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setSubmitting(true)
        setError("")

        try {
            // Upload new images first
            const newImageUrls = await Promise.all(files.map(uploadFileToS3))

            const keptImageIds = existingImages.map(img => img.id)

            const res = await fetch(`/api/admin/reports/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    cash_amount: cash,
                    card_amount: card,
                    expenses_amount: expenses,
                    payouts_amount: payouts,
                    ...paymentPayload(payments),
                    time_in: timeIn,
                    time_out: timeOut,
                    notes,
                    edit_reason: editReason,
                    keptImageIds,
                    newImageUrls,
                    sale_items: saleItems.filter(i => i.description.trim() !== "" && i.unit_price !== ""),
                    staff_ids: selectedStaffIds
                })
            })

            const data = await res.json()
            if (!res.ok) throw new Error(data.error || 'Failed to update report')

            router.push(`/admin/reports/${id}`)
            router.refresh()
        } catch (err: any) {
            setError(err.message)
            setSubmitting(false)
        }
    }

    if (loading) return <div className="p-8 text-center">Loading Admin Edit Console...</div>

    return (
        <div className="max-w-2xl mx-auto bg-white p-6 rounded-lg shadow-sm">
            <div className="flex justify-between items-center mb-6">
                <h1 className="text-2xl font-bold text-gray-900">Admin Edit Capability</h1>
                <span className="text-sm font-medium text-purple-600 bg-purple-50 px-3 py-1 rounded-full border border-purple-100">
                    Audited Edits
                </span>
            </div>

            {error ? (
                <div className="bg-red-50 text-red-700 p-4 rounded-md mb-6">{error}</div>
            ) : (
                <form onSubmit={handleSubmit} className="space-y-6">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label className="block text-sm font-medium text-gray-700">Cash Amount ($)</label>
                            <input
                                type="number" inputMode="decimal"
                                step="0.01"
                                required
                                min="0"
                                className="mt-1 block w-full px-4 py-3 min-h-[52px] text-lg border border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500"
                                value={cash}
                                onChange={(e) => setCash(e.target.value)}
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-gray-700">Card Amount ($)</label>
                            <input
                                type="number" inputMode="decimal"
                                step="0.01"
                                required
                                min="0"
                                className="mt-1 block w-full px-4 py-3 min-h-[52px] text-lg border border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500"
                                value={card}
                                onChange={(e) => setCard(e.target.value)}
                            />
                        </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
                        <div>
                            <label className="block text-sm font-medium text-gray-700">Expenses Amount ($)</label>
                            <input
                                type="number" inputMode="decimal"
                                step="0.01"
                                min="0"
                                className="mt-1 block w-full px-4 py-3 min-h-[52px] text-lg border border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500"
                                value={expenses}
                                onChange={(e) => setExpenses(e.target.value)}
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-gray-700">Payouts Amount ($)</label>
                            <input
                                type="number" inputMode="decimal"
                                step="0.01"
                                min="0"
                                className="mt-1 block w-full px-4 py-3 min-h-[52px] text-lg border border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500"
                                value={payouts}
                                onChange={(e) => setPayouts(e.target.value)}
                            />
                        </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
                        <div>
                            <label className="block text-sm font-medium text-gray-700">Time In</label>
                            <input
                                type="time"
                                className="mt-1 block w-full px-4 py-3 min-h-[52px] text-lg border border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500"
                                value={timeIn}
                                onChange={(e) => setTimeIn(e.target.value)}
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-gray-700">Time Out</label>
                            <input
                                type="time"
                                className="mt-1 block w-full px-4 py-3 min-h-[52px] text-lg border border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500"
                                value={timeOut}
                                onChange={(e) => setTimeOut(e.target.value)}
                            />
                        </div>
                    </div>

                    <PaymentMethodsFields value={payments} onChange={setPayments}
                        netCash={Number(cash || 0) - Number(expenses || 0) - Number(payouts || 0)} />

                    <div className="bg-gray-50 p-4 rounded-md space-y-2">
                        <div className="flex justify-between items-center text-sm">
                            <span className="text-gray-700 font-medium">Net Cash:</span>
                            <span className="font-semibold text-gray-900">
                                {formatMoney((Number(cash || 0) - Number(expenses || 0) - Number(payouts || 0)))}
                            </span>
                        </div>
                        <div className="flex justify-between items-center pt-2 border-t border-gray-200">
                            <span className="text-gray-700 font-bold">New Total Deposit (Net Cash + Card + Digital):</span>
                            <span className="text-xl font-bold text-gray-900">
                                {formatMoney((Number(cash || 0) - Number(expenses || 0) - Number(payouts || 0) + Number(card || 0) + digitalTotal(payments)))}
                            </span>
                        </div>
                    </div>

                    {/* PERSONNEL ASSIGNED SECTION */}
                    <div className="pt-6 border-t border-gray-200">
                        <h3 className="text-lg font-bold text-gray-900 mb-3">Personnel Assigned</h3>

                        {/* Currently assigned — shown as removable pills */}
                        <div className="flex flex-wrap gap-2 mb-3 min-h-[38px]">
                            {selectedStaffIds.length === 0 ? (
                                <p className="text-sm text-gray-600 italic">No personnel assigned yet.</p>
                            ) : (
                                selectedStaffIds.map(uid => {
                                    const u = availableUsers.find((x: any) => x.id === uid)
                                    if (!u) return null
                                    return (
                                        <span key={uid} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium bg-indigo-50 text-indigo-800 border border-indigo-200">
                                            {u.name}
                                            <span className="text-indigo-700 text-xs">({u.role})</span>
                                            <button
                                                type="button"
                                                onClick={() => setSelectedStaffIds(prev => prev.filter(id => id !== uid))}
                                                className="ml-1 text-indigo-600 hover:text-red-600 font-bold leading-none transition-colors"
                                                aria-label={`Remove ${u.name} from personnel`}
                                                title="Remove"
                                            >×</button>
                                        </span>
                                    )
                                })
                            )}
                        </div>

                        {/* Add member dropdown — shows only unassigned eligible members */}
                        {availableUsers.filter((u: any) => !selectedStaffIds.includes(u.id)).length > 0 && (
                            <div className="flex items-center gap-2">
                                <select
                                    className="flex-1 px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-700 focus:ring-2 focus:ring-indigo-400 focus:border-transparent outline-none"
                                    value={addPersonnelValue}
                                    onChange={(e) => {
                                        const uid = e.target.value
                                        if (uid) {
                                            setSelectedStaffIds(prev => [...prev, uid])
                                            setAddPersonnelValue("")
                                        }
                                    }}
                                >
                                    <option value="">+ Add personnel...</option>
                                    {availableUsers
                                        .filter((u: any) => !selectedStaffIds.includes(u.id))
                                        .map((u: any) => (
                                            <option key={u.id} value={u.id}>{u.name} ({u.role})</option>
                                        ))
                                    }
                                </select>
                            </div>
                        )}
                        <p className="text-xs text-gray-600 mt-2">Click × to remove. Use the dropdown to add more personnel.</p>
                    </div>

                    {/* ITEM SALES SECTION */}
                    <div className="pt-6 border-t border-gray-200">
                        <div className="flex justify-between items-center mb-4">
                            <h3 className="text-lg font-bold text-gray-900">Itemized Sales (Optional)</h3>
                            <button type="button" onClick={() => setSaleItems([...saleItems, { category: 'Repair', description: '', quantity: 1, unit_price: '' }])} className="text-sm bg-purple-50 text-purple-600 px-3 py-1.5 rounded-md font-medium hover:bg-purple-100 transition">
                                + Add Item
                            </button>
                        </div>
                        {saleItems.length === 0 ? (
                            <p className="text-sm text-gray-500">No individual items recorded. Click "Add Item" to itemize sales.</p>
                        ) : (
                            <div className="space-y-3">
                                {saleItems.map((item, index) => (
                                    <div key={index} className="flex flex-col sm:flex-row gap-2 items-start sm:items-center bg-gray-50 p-3 rounded border border-gray-100">
                                        <select className="px-2 py-1.5 border border-gray-300 rounded text-sm w-full sm:w-auto focus:ring-purple-500 focus:border-purple-500" value={item.category} onChange={e => { const newItems = [...saleItems]; newItems[index].category = e.target.value; setSaleItems(newItems) }}>
                                            <option value="Repair">Repair</option>
                                            <option value="Accessory">Accessory</option>
                                            <option value="Device">Device Sale</option>
                                            <option value="Other">Other</option>
                                        </select>
                                        <input type="text" placeholder="Description (e.g. iPhone 13 Screen)" className="px-2 py-1.5 border border-gray-300 rounded text-sm flex-1 w-full focus:ring-purple-500 focus:border-purple-500" value={item.description} onChange={e => { const newItems = [...saleItems]; newItems[index].description = e.target.value; setSaleItems(newItems) }} />
                                        <input type="number" min="1" placeholder="Qty" className="px-2 py-1.5 border border-gray-300 rounded text-sm w-20 focus:ring-purple-500 focus:border-purple-500" value={item.quantity} onChange={e => { const newItems = [...saleItems]; newItems[index].quantity = Number(e.target.value); setSaleItems(newItems) }} />
                                        <input type="number" min="0" step="0.01" placeholder="Price ($)" className="px-2 py-1.5 border border-gray-300 rounded text-sm w-28 focus:ring-purple-500 focus:border-purple-500" value={item.unit_price} onChange={e => { const newItems = [...saleItems]; newItems[index].unit_price = e.target.value === '' ? '' : Number(e.target.value); setSaleItems(newItems) }} />
                                        <button type="button" aria-label={`Remove sale item ${index + 1}`} onClick={() => setSaleItems(saleItems.filter((_, i) => i !== index))} className="text-red-600 hover:text-red-800 p-1 font-bold shrink-0">✕</button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className="pt-4 border-t">
                        <label className="block text-sm font-medium text-gray-700 mb-4">Receipt Images</label>

                        {/* Display Existing Images */}
                        {existingImages.length > 0 && (
                            <div className="mb-4">
                                <p className="text-xs text-gray-500 mb-2">Existing Images</p>
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                                    {existingImages.map((img: any) => (
                                        <div key={img.id} className="relative group border rounded-lg overflow-hidden">
                                            <img src={img.image_url} alt="Receipt" className="w-full h-24 object-cover" />
                                            <button
                                                type="button"
                                                onClick={() => removeExistingImage(img.id)}
                                                className="absolute top-1 right-1 bg-red-500 text-white text-xs px-2 py-1 rounded shadow-sm opacity-90 hover:opacity-100"
                                            >
                                                Remove
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* Upload New File Input */}
                        <div className="mt-4">
                            <label className="block text-xs text-gray-500 mb-2">Upload New Images (Max 10 total)</label>
                            <input
                                type="file" multiple accept="image/*"
                                className="block w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-sm file:font-semibold file:bg-purple-50 file:text-purple-700 hover:file:bg-purple-100"
                                onChange={handleFileChange}
                            />
                            {files.length > 0 && (
                                <div className="mt-4 flex flex-wrap gap-2">
                                    {files.map((file, idx) => (
                                        <div key={idx} className="relative inline-block border rounded bg-gray-50 p-2 text-center">
                                            <p className="text-xs max-w-[100px] truncate">{file.name}</p>
                                            <button type="button" onClick={() => removeNewFile(idx)} className="text-red-500 text-xs mt-1 font-medium hover:underline">Remove</button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>

                    <div>
                        <label className="block text-sm font-medium text-gray-700">Edit reason (required for Verified or locked-period reports)</label>
                        <input
                            type="text"
                            className="mt-1 block w-full px-4 py-3 min-h-[52px] text-lg border border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500"
                            value={editReason}
                            onChange={(e) => setEditReason(e.target.value)}
                            placeholder="Why is this report being changed? Recorded in the audit log."
                        />
                    </div>

                    <div>
                        <label className="block text-sm font-medium text-gray-700">Notes</label>
                        <textarea
                            rows={3}
                            className="mt-1 block w-full px-4 py-3 min-h-[52px] text-lg border border-gray-300 rounded-md shadow-sm focus:ring-blue-500 focus:border-blue-500"
                            value={notes}
                            onChange={(e) => setNotes(e.target.value)}
                        />
                    </div>

                    <div className="flex gap-4 pt-4 border-t sticky bottom-0 bg-white/95 backdrop-blur py-3">
                        <Link
                            href={`/admin/reports/${id}`}
                            className="flex-1 py-4 min-h-[56px] px-4 text-center border border-gray-300 rounded-md text-gray-700 hover:bg-gray-50 font-medium"
                        >
                            Cancel
                        </Link>
                        <button
                            type="submit"
                            disabled={submitting}
                            className="flex-1 py-4 min-h-[56px] text-lg px-4 border border-transparent rounded-md shadow-sm text-white bg-purple-600 hover:bg-purple-700 font-medium disabled:opacity-50"
                        >
                            {submitting ? 'Saving...' : 'Save Admin Edit'}
                        </button>
                    </div>
                </form>
            )}
        </div>
    )
}
