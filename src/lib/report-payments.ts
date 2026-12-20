// Report payment-method fields (Batch B, 2026-12-20) — pure/client-safe.
//
// Gross-revenue decision (see lib/metrics): digital payments (Zelle, Venmo,
// Cash App, Apple Pay) ARE revenue and are included in gross revenue and in
// the stored total_amount, exactly like cash and card. Refunds, tax collected
// and tips are recorded and reported separately and are NOT in gross:
// refunds are money returned, tax is held for the state, tips belong to
// staff. Cash float is the starting drawer float (not revenue) and
// cash_denominations is the physical bill/coin count (not revenue either;
// it is a counting aid checked against net cash + float).

import { parseMoney, toCents, fromCents, type MoneyInput } from './money'

/** Digital payment fields included in gross revenue. */
export const DIGITAL_PAYMENT_FIELDS = [
    'zelle_amount', 'venmo_amount', 'cashapp_amount', 'apple_pay_amount',
] as const

/** Recorded-but-not-gross money fields. */
export const NON_GROSS_FIELDS = ['refunds', 'tax_collected', 'tips', 'cash_float'] as const

/** All additive Decimal payment fields on DailyReport. */
export const PAYMENT_FIELDS = [...DIGITAL_PAYMENT_FIELDS, ...NON_GROSS_FIELDS] as const

export type PaymentField = (typeof PAYMENT_FIELDS)[number]
export type PaymentValues = Record<PaymentField, number>

/** Bill denominations counted by quantity; `coins` is a dollar amount. */
export const BILL_DENOMINATIONS = [
    { key: '100', label: '$100', cents: 10000 },
    { key: '50', label: '$50', cents: 5000 },
    { key: '20', label: '$20', cents: 2000 },
    { key: '10', label: '$10', cents: 1000 },
    { key: '5', label: '$5', cents: 500 },
    { key: '1', label: '$1', cents: 100 },
] as const

export type CashDenominations = Record<string, number>

const MAX_BILL_COUNT = 10000

/**
 * Validate/normalize a cash_denominations payload.
 * Shape: { "100": 2, "50": 1, "20": 0, "10": 0, "5": 0, "1": 3, "coins": 1.37 }
 * Bill values are integer counts >= 0; `coins` is a dollar amount >= 0.
 * Returns null for absent input (field omitted), the normalized object
 * (zero entries dropped; {} when everything is zero), or 'invalid'.
 */
export function parseDenominations(value: unknown): CashDenominations | null | 'invalid' {
    if (value === undefined) return null
    if (value === null) return {}
    if (typeof value !== 'object' || Array.isArray(value)) return 'invalid'
    const out: CashDenominations = {}
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
        if (key === 'coins') {
            const coins = parseMoney(raw)
            if (coins === null || coins < 0) return 'invalid'
            if (coins > 0) out.coins = coins
            continue
        }
        if (!BILL_DENOMINATIONS.some(d => d.key === key)) return 'invalid'
        const count = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw
        if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > MAX_BILL_COUNT) {
            return 'invalid'
        }
        if (count > 0) out[key] = count
    }
    return out
}

/** Counted cash in integer cents from a denominations object (invalid entries ignored). */
export function countedCashCents(denominations: unknown): number {
    const parsed = parseDenominations(denominations)
    if (!parsed || parsed === 'invalid') return 0
    let cents = toCents(parsed.coins ?? 0)
    for (const d of BILL_DENOMINATIONS) cents += (parsed[d.key] ?? 0) * d.cents
    return cents
}

export function countedCash(denominations: unknown): number {
    return fromCents(countedCashCents(denominations))
}

export type ParsedPayments =
    | { ok: true; values: PaymentValues; denominations: CashDenominations | null }
    | { ok: false; error: string }

/**
 * Parse payment fields from a request body.
 * - Omitted (undefined) fields fall back to `existing` values (edit routes:
 *   old clients that don't send the new fields must not zero them out), or
 *   to 0 when no existing values are given (create routes).
 * - Present fields must be valid non-negative money (parseMoney); empty
 *   string / null count as 0 so cleared form fields work.
 * - cash_denominations: omitted -> existing (or null on create); explicit
 *   null/{} clears it.
 */
export function parseReportPayments(
    body: Record<string, unknown>,
    existing?: Partial<Record<PaymentField, MoneyInput>> & { cash_denominations?: unknown },
): ParsedPayments {
    const values = {} as PaymentValues
    for (const field of PAYMENT_FIELDS) {
        const raw = body[field]
        if (raw === undefined) {
            values[field] = existing ? (parseMoney(existing[field] ?? 0) ?? 0) : 0
            continue
        }
        if (raw === null || raw === '') {
            values[field] = 0
            continue
        }
        const parsed = parseMoney(raw)
        if (parsed === null || parsed < 0) {
            return { ok: false, error: `${field} must be a valid non-negative amount.` }
        }
        values[field] = parsed
    }
    const denominations = parseDenominations(body.cash_denominations)
    if (denominations === 'invalid') {
        return {
            ok: false,
            error: 'cash_denominations must be an object of bill counts (100/50/20/10/5/1) plus a non-negative coins amount.',
        }
    }
    return {
        ok: true,
        values,
        denominations: denominations ?? (existing?.cash_denominations != null
            ? (parseDenominations(existing.cash_denominations) as CashDenominations | null)
            : null),
    }
}

/** Digital payments total in integer cents (the part of gross beyond cash+card). */
export function digitalPaymentsCents(report: Partial<Record<(typeof DIGITAL_PAYMENT_FIELDS)[number], MoneyInput>>): number {
    let cents = 0
    for (const field of DIGITAL_PAYMENT_FIELDS) cents += toCents(report[field])
    return cents
}

// ── Form state helpers (shared by staff + admin entry forms) ────────────────

export type PaymentFormState = Record<PaymentField, string> & {
    denominations: Record<string, string>
}

export function emptyPaymentFormState(): PaymentFormState {
    return {
        zelle_amount: '', venmo_amount: '', cashapp_amount: '', apple_pay_amount: '',
        refunds: '', tax_collected: '', tips: '', cash_float: '',
        denominations: { '100': '', '50': '', '20': '', '10': '', '5': '', '1': '', coins: '' },
    }
}

/** Hydrate form state from a report API response (missing fields -> ''). */
export function paymentFormStateFromReport(data: Record<string, unknown> | null | undefined): PaymentFormState {
    const state = emptyPaymentFormState()
    if (!data) return state
    for (const field of PAYMENT_FIELDS) {
        const v = data[field]
        if (v !== null && v !== undefined && Number(v) !== 0) state[field] = Number(v).toFixed(2)
        else if (v !== null && v !== undefined) state[field] = '0.00'
    }
    const denoms = parseDenominations(data.cash_denominations)
    if (denoms && denoms !== 'invalid') {
        for (const d of BILL_DENOMINATIONS) {
            if (denoms[d.key]) state.denominations[d.key] = String(denoms[d.key])
        }
        if (denoms.coins) state.denominations.coins = denoms.coins.toFixed(2)
    }
    return state
}

/** Request-body fragment for the payment fields (numbers; denominations or null). */
export function paymentPayload(state: PaymentFormState): Record<string, unknown> {
    const payload: Record<string, unknown> = {}
    for (const field of PAYMENT_FIELDS) payload[field] = Number(state[field]) || 0
    const denoms: CashDenominations = {}
    for (const d of BILL_DENOMINATIONS) {
        const count = Math.floor(Number(state.denominations[d.key]) || 0)
        if (count > 0) denoms[d.key] = count
    }
    const coins = Number(state.denominations.coins) || 0
    if (coins > 0) denoms.coins = Math.round(coins * 100) / 100
    payload.cash_denominations = Object.keys(denoms).length > 0 ? denoms : null
    return payload
}

// ── Core amount / line-item validation shared by report writers ─────────────

export type CoreAmounts = { cash: number; card: number; expenses: number; payouts: number }

/**
 * Validate cash/card/expenses/payouts. On create (no existing) cash and card
 * are required; on edit omitted fields keep their existing values so old
 * clients don't zero anything. All present values must be non-negative
 * money; expenses/payouts may be cleared with ''/null (= 0).
 */
export function parseCoreAmounts(
    body: Record<string, unknown>,
    existing?: { cash_amount?: MoneyInput; card_amount?: MoneyInput; expenses_amount?: MoneyInput; payouts_amount?: MoneyInput },
): { ok: true; values: CoreAmounts } | { ok: false; error: string } {
    const fields = [
        ['cash_amount', 'cash', true],
        ['card_amount', 'card', true],
        ['expenses_amount', 'expenses', false],
        ['payouts_amount', 'payouts', false],
    ] as const
    const values = {} as CoreAmounts
    for (const [field, key, required] of fields) {
        const raw = body[field]
        if (raw === undefined) {
            if (existing) {
                values[key] = parseMoney(existing[field] ?? 0) ?? 0
                continue
            }
            if (required) return { ok: false, error: 'Cash and Card amounts are required' }
            values[key] = 0
            continue
        }
        if ((raw === null || raw === '') && !required) {
            values[key] = 0
            continue
        }
        const parsed = parseMoney(raw)
        if (parsed === null || parsed < 0) {
            return { ok: false, error: `${field} must be a valid non-negative amount.` }
        }
        values[key] = parsed
    }
    return { ok: true, values }
}

export type SaleItemInput = { category: string; description: string; quantity: number; unit_price: number }

/** undefined -> null (not provided); otherwise validated items (may be []). */
export function parseSaleItems(value: unknown): { ok: true; items: SaleItemInput[] | null } | { ok: false; error: string } {
    if (value === undefined) return { ok: true, items: null }
    if (!Array.isArray(value)) return { ok: false, error: 'sale_items must be an array.' }
    const items: SaleItemInput[] = []
    for (const raw of value) {
        if (!raw || typeof raw !== 'object') return { ok: false, error: 'sale_items entries must be objects.' }
        const item = raw as Record<string, unknown>
        const price = parseMoney(item.unit_price ?? 0)
        const quantity = Number(item.quantity ?? 1)
        if (price === null || price < 0) return { ok: false, error: 'sale_items unit_price must be a valid non-negative amount.' }
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000) {
            return { ok: false, error: 'sale_items quantity must be a positive integer.' }
        }
        items.push({
            category: typeof item.category === 'string' && item.category ? item.category : 'Other',
            description: typeof item.description === 'string' ? item.description : '',
            quantity,
            unit_price: price,
        })
    }
    return { ok: true, items }
}

export type InventoryUsageInput = { item_id: string; quantity: number }

/** undefined -> null (not provided); otherwise validated usage (may be []). */
export function parseInventoryUsage(value: unknown): { ok: true; usage: InventoryUsageInput[] | null } | { ok: false; error: string } {
    if (value === undefined) return { ok: true, usage: null }
    if (!Array.isArray(value)) return { ok: false, error: 'inventory_usage must be an array.' }
    const usage: InventoryUsageInput[] = []
    for (const raw of value) {
        if (!raw || typeof raw !== 'object') return { ok: false, error: 'inventory_usage entries must be objects.' }
        const entry = raw as Record<string, unknown>
        const quantity = Number(entry.quantity)
        if (typeof entry.item_id !== 'string' || !entry.item_id) {
            return { ok: false, error: 'inventory_usage item_id is required.' }
        }
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000) {
            return { ok: false, error: 'inventory_usage quantity must be a positive integer.' }
        }
        usage.push({ item_id: entry.item_id, quantity })
    }
    return { ok: true, usage }
}
