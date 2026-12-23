"use client"
// Shared payment-method fields for staff + admin report entry/edit forms.
// Grouped: Digital payments (part of gross revenue), Refunds/tax/tips
// (recorded separately, not in gross), Cash drawer (float + denomination
// counter). Large inputs + numeric inputMode for one-handed phone entry.
import { formatMoney } from "@/lib/money"
import {
    BILL_DENOMINATIONS, countedCash, type PaymentField, type PaymentFormState,
} from "@/lib/report-payments"

const inputClass =
    "mt-1 block w-full px-4 py-3 min-h-[52px] bg-gray-50 border border-gray-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 text-lg"
const labelClass = "block text-sm font-medium text-gray-700"

const DIGITAL: { field: PaymentField; label: string }[] = [
    { field: "zelle_amount", label: "Zelle ($)" },
    { field: "venmo_amount", label: "Venmo ($)" },
    { field: "cashapp_amount", label: "Cash App ($)" },
    { field: "apple_pay_amount", label: "Apple Pay ($)" },
]
const NON_GROSS: { field: PaymentField; label: string }[] = [
    { field: "refunds", label: "Refunds ($)" },
    { field: "tax_collected", label: "Tax Collected ($)" },
    { field: "tips", label: "Tips ($)" },
]

export function digitalTotal(state: PaymentFormState): number {
    return DIGITAL.reduce((sum, { field }) => sum + (Number(state[field]) || 0), 0)
}

export default function PaymentMethodsFields({
    value,
    onChange,
    netCash,
}: {
    value: PaymentFormState
    onChange: (next: PaymentFormState) => void
    /** Net cash (cash − expenses − payouts) for the drawer variance check. */
    netCash?: number
}) {
    const setField = (field: PaymentField, v: string) => onChange({ ...value, [field]: v })
    const setDenom = (key: string, v: string) =>
        onChange({ ...value, denominations: { ...value.denominations, [key]: v } })

    const counted = countedCash({
        ...Object.fromEntries(
            BILL_DENOMINATIONS.map(d => [d.key, Math.floor(Number(value.denominations[d.key]) || 0)]),
        ),
        coins: Number(value.denominations.coins) || 0,
    })
    const hasCount = counted > 0
    const expectedDrawer = (netCash ?? 0) + (Number(value.cash_float) || 0)
    const variance = counted - expectedDrawer

    const moneyInput = (field: PaymentField, label: string) => (
        <div key={field}>
            <label className={labelClass} htmlFor={`pay-${field}`}>{label}</label>
            <input
                id={`pay-${field}`}
                type="number" inputMode="decimal" step="0.01" min="0" placeholder="0.00"
                className={inputClass}
                value={value[field]}
                onChange={e => setField(field, e.target.value)}
            />
        </div>
    )

    return (
        <div className="space-y-6">
            <fieldset className="pt-6 border-t border-gray-200">
                <legend className="text-lg font-bold text-gray-900">Digital Payments</legend>
                <p className="text-sm text-gray-500 mb-4">
                    Counted in gross revenue, like cash and card. Leave blank if none.
                </p>
                <div className="grid grid-cols-2 gap-4">
                    {DIGITAL.map(({ field, label }) => moneyInput(field, label))}
                </div>
                {digitalTotal(value) > 0 && (
                    <p className="text-sm font-semibold text-gray-700 mt-3">
                        Digital total: {formatMoney(digitalTotal(value))}
                    </p>
                )}
            </fieldset>

            <fieldset className="pt-6 border-t border-gray-200">
                <legend className="text-lg font-bold text-gray-900">Refunds, Tax &amp; Tips</legend>
                <p className="text-sm text-gray-500 mb-4">
                    Recorded separately — not counted in gross revenue.
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                    {NON_GROSS.map(({ field, label }) => moneyInput(field, label))}
                </div>
            </fieldset>

            <fieldset className="pt-6 border-t border-gray-200">
                <legend className="text-lg font-bold text-gray-900">Cash Drawer Count</legend>
                <p className="text-sm text-gray-500 mb-4">
                    Optional. Count the bills in the drawer; counted cash is checked
                    against net cash + starting float.
                </p>
                <div className="grid grid-cols-2 gap-4 mb-4">
                    {moneyInput("cash_float", "Starting Cash Float ($)")}
                </div>
                <div className="grid grid-cols-3 gap-3">
                    {BILL_DENOMINATIONS.map(d => (
                        <div key={d.key}>
                            <label className={labelClass} htmlFor={`denom-${d.key}`}>{d.label} bills</label>
                            <input
                                id={`denom-${d.key}`}
                                type="number" inputMode="numeric" step="1" min="0" placeholder="0"
                                className={inputClass}
                                value={value.denominations[d.key]}
                                onChange={e => setDenom(d.key, e.target.value)}
                            />
                        </div>
                    ))}
                    <div>
                        <label className={labelClass} htmlFor="denom-coins">Coins ($)</label>
                        <input
                            id="denom-coins"
                            type="number" inputMode="decimal" step="0.01" min="0" placeholder="0.00"
                            className={inputClass}
                            value={value.denominations.coins}
                            onChange={e => setDenom("coins", e.target.value)}
                        />
                    </div>
                </div>
                {hasCount && (
                    <div className="bg-gray-50 border border-gray-200 rounded-lg p-4 mt-4 space-y-1 text-sm">
                        <div className="flex justify-between font-semibold text-gray-800">
                            <span>Counted cash</span><span>{formatMoney(counted)}</span>
                        </div>
                        {netCash !== undefined && (
                            <>
                                <div className="flex justify-between text-gray-600">
                                    <span>Expected (net cash + float)</span>
                                    <span>{formatMoney(expectedDrawer)}</span>
                                </div>
                                <div className={`flex justify-between font-semibold ${Math.abs(variance) < 0.005 ? "text-green-700" : "text-red-700"}`}>
                                    <span>Variance</span><span>{formatMoney(variance)}</span>
                                </div>
                            </>
                        )}
                    </div>
                )}
            </fieldset>
        </div>
    )
}

/** Read-only payment breakdown for report detail pages (non-zero rows only). */
export function PaymentBreakdown({ report }: { report: Record<string, unknown> }) {
    const rows: { label: string; value: number }[] = [
        { label: "Zelle", value: Number(report.zelle_amount || 0) },
        { label: "Venmo", value: Number(report.venmo_amount || 0) },
        { label: "Cash App", value: Number(report.cashapp_amount || 0) },
        { label: "Apple Pay", value: Number(report.apple_pay_amount || 0) },
        { label: "Refunds (separate)", value: Number(report.refunds || 0) },
        { label: "Tax Collected (separate)", value: Number(report.tax_collected || 0) },
        { label: "Tips (separate)", value: Number(report.tips || 0) },
        { label: "Cash Float", value: Number(report.cash_float || 0) },
    ].filter(r => r.value !== 0)
    const counted = countedCash(report.cash_denominations)
    if (rows.length === 0 && counted === 0) return null
    return (
        <div className="bg-gray-50 border border-gray-200 rounded-lg p-4 space-y-1 text-sm">
            <p className="font-bold text-gray-800 mb-2">Payment Methods</p>
            {rows.map(r => (
                <div key={r.label} className="flex justify-between text-gray-700">
                    <span>{r.label}</span><span className="font-semibold">{formatMoney(r.value)}</span>
                </div>
            ))}
            {counted > 0 && (
                <div className="flex justify-between text-gray-700">
                    <span>Counted Cash (denominations)</span>
                    <span className="font-semibold">{formatMoney(counted)}</span>
                </div>
            )}
        </div>
    )
}
