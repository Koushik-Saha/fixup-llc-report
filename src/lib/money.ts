// Money helpers — integer-cents math everywhere.
//
// DB money columns are Decimal(10,2). Converting them with Number() and then
// adding floats is how values like 57.869998931884766 reached the UI. All
// aggregation in API routes should convert each amount to integer cents with
// toCents(), sum/subtract integers, and convert back with fromCents() only
// at the response boundary.

/** Anything that can represent a dollar amount: number, numeric string, or a
 * Prisma Decimal (which stringifies exactly, e.g. "57.87"). */
export type MoneyInput = number | string | { toString(): string } | null | undefined

/**
 * Convert a dollar amount to integer cents, Decimal-safe.
 * Strings/Decimals are parsed digit-by-digit (no float round-trip), rounding
 * half away from zero at the third decimal. Numbers are rounded to the
 * nearest cent, which also cleans float artifacts (57.869998… -> 5787).
 * Returns 0 for null/undefined/empty; NaN for unparseable input.
 */
export function toCents(value: MoneyInput): number {
    if (value === null || value === undefined || value === '') return 0
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) return NaN
        // Round via string form to avoid 1.005 * 100 = 100.49999… traps.
        return toCents(value.toFixed(10).replace(/0+$/, '').replace(/\.$/, ''))
    }
    const s = String(value).trim().replace(/[$,]/g, '')
    const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(s)
    if (!m || (m[2] === '' && !m[3])) return NaN
    const sign = m[1] === '-' ? -1 : 1
    let digits = (m[2] || '0') + (m[3] || '')
    let scale = (m[3] || '').length // digits after the decimal point
    const exp = m[4] ? parseInt(m[4], 10) : 0
    scale -= exp
    digits = digits.replace(/^0+(?=\d)/, '')
    // cents = digits * 10^(2 - scale), rounding half away from zero
    const shift = 2 - scale
    let cents: number
    if (shift >= 0) {
        cents = Number(digits) * 10 ** shift
    } else {
        const cut = digits.length + shift // keep this many digits
        if (cut <= 0) {
            cents = cut === 0 && digits[0] >= '5' ? 1 : 0
        } else {
            cents = Number(digits.slice(0, cut))
            if (digits[cut] >= '5') cents += 1
        }
    }
    return sign * cents
}

/** Integer cents -> dollar number with exactly cent precision (5787 -> 57.87). */
export function fromCents(cents: number): number {
    return Math.round(cents) / 100
}

/** Round a dollar amount to the nearest cent (57.869998… -> 57.87). */
export function roundCents(value: MoneyInput): number {
    return fromCents(toCents(value))
}

/**
 * Parse user/API input into a cent-rounded dollar number.
 * Returns null for missing/unparseable/non-finite input so callers can 400.
 */
export function parseMoney(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null
    if (typeof value !== 'number' && typeof value !== 'string') return null
    const cents = toCents(value as MoneyInput)
    return Number.isFinite(cents) ? fromCents(cents) : null
}

/** Sum dollar amounts in integer cents; returns cent-rounded dollars. */
export function sumMoney(values: Iterable<MoneyInput>): number {
    let cents = 0
    for (const v of values) cents += toCents(v) || 0
    return fromCents(cents)
}

/** Sum dollar amounts in integer cents; returns integer cents. */
export function sumCents(values: Iterable<MoneyInput>): number {
    let cents = 0
    for (const v of values) cents += toCents(v) || 0
    return cents
}

/** Format a dollar amount for display: formatMoney(57.869998) -> "$57.87". */
export function formatMoney(value: MoneyInput, currency = 'USD'): string {
    const cents = toCents(value)
    const dollars = Number.isFinite(cents) ? fromCents(cents) : 0
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(dollars)
}

/** Format integer cents for display: formatCents(5787) -> "$57.87". */
export function formatCents(cents: number, currency = 'USD'): string {
    return formatMoney(fromCents(cents), currency)
}
