// Per-store timezone + reporting-cutoff helpers.
//
// report_date / expense_date are @db.Date columns: a calendar date with no
// timezone, stored/queried as UTC midnight ("date-only UTC"). "Today" for a
// store is the calendar date in that store's timezone. A store's report for
// today is only Missing once the store-local time passes
// report_cutoff_time + report_grace_minutes; before that it is Pending.
// Closed days (operating_hours isOpen=false) are never Missing/Pending.

export const DEFAULT_TIMEZONE = 'America/Los_Angeles'
export const DEFAULT_REPORT_CUTOFF_TIME = '21:00'
export const DEFAULT_REPORT_GRACE_MINUTES = 60

export type StoreTimeConfig = {
    timezone?: string | null
    report_cutoff_time?: string | null
    report_grace_minutes?: number | null
    operating_hours?: unknown
} | null | undefined

export function isValidTimezone(tz: string | null | undefined): boolean {
    if (!tz) return false
    try {
        Intl.DateTimeFormat('en-US', { timeZone: tz })
        return true
    } catch {
        return false
    }
}

/** Store's IANA timezone, falling back to the company default. */
export function storeTimezone(store: StoreTimeConfig | string | null | undefined): string {
    const tz = typeof store === 'string' ? store : store?.timezone
    return isValidTimezone(tz) ? (tz as string) : DEFAULT_TIMEZONE
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export type ZonedParts = {
    dateStr: string // YYYY-MM-DD in the timezone
    year: number
    month: number // 1-12
    day: number
    hour: number // 0-23
    minute: number
    weekday: string // 'Monday', …
}

/** Calendar/clock parts of an instant as seen in a timezone (no dayjs needed). */
export function zonedParts(now: Date, timezone: string): ZonedParts {
    const tz = storeTimezone(timezone)
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'long',
    }).formatToParts(now)
    const get = (t: string) => parts.find(p => p.type === t)?.value || ''
    const year = Number(get('year')), month = Number(get('month')), day = Number(get('day'))
    return {
        dateStr: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        year, month, day,
        hour: Number(get('hour')) % 24,
        minute: Number(get('minute')),
        weekday: get('weekday'),
    }
}

/** Today's calendar date (YYYY-MM-DD) in the given/store timezone. */
export function todayStr(storeOrTz: StoreTimeConfig | string | null | undefined, now: Date = new Date()): string {
    return zonedParts(now, storeTimezone(storeOrTz)).dateStr
}

/** Validate YYYY-MM-DD as a real calendar date; returns it or null. */
export function parseDateStr(value: string | null | undefined): string | null {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
    const [y, m, d] = value.split('-').map(Number)
    const dt = new Date(Date.UTC(y, m - 1, d))
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? value : null
}

/** Date-only UTC instant for querying @db.Date columns: '2026-12-20' -> 2026-12-20T00:00:00.000Z */
export function dateOnlyUtc(dateStr: string): Date {
    return new Date(`${dateStr}T00:00:00.000Z`)
}

export function addDaysStr(dateStr: string, days: number): string {
    const dt = dateOnlyUtc(dateStr)
    dt.setUTCDate(dt.getUTCDate() + days)
    return dt.toISOString().slice(0, 10)
}

export function weekdayOfDateStr(dateStr: string): string {
    return WEEKDAYS[dateOnlyUtc(dateStr).getUTCDay()]
}

export function daysInMonth(year: number, month: number): number {
    return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

export type ParsedMonth = {
    ok: true
    month: string // YYYY-MM
    year: number
    monthNumber: number // 1-12
    startDate: string // YYYY-MM-01
    endDate: string // last day of month, YYYY-MM-DD
    startUtc: Date // date-only UTC
    endUtc: Date // date-only UTC (inclusive last day)
    isCurrentMonth: boolean
}
export type MonthParseResult = ParsedMonth | { ok: false; error: string }

/**
 * Parse/validate a ?month=YYYY-MM param.
 * - Missing/empty -> current month in `timezone` (unless defaultCurrent:false).
 * - Malformed, month 00/13+, or a future month (beyond the current month in
 *   `timezone`) -> { ok:false } so the route can return 400. Never rolls
 *   2026-13 over into Jan 2027.
 */
export function parseMonth(
    input: string | null | undefined,
    opts: { now?: Date; timezone?: string; defaultCurrent?: boolean } = {},
): MonthParseResult {
    const now = opts.now ?? new Date()
    const tz = storeTimezone(opts.timezone)
    const current = zonedParts(now, tz)
    const currentMonth = `${current.year}-${String(current.month).padStart(2, '0')}`

    let month = (input ?? '').trim()
    if (!month) {
        if (opts.defaultCurrent === false) return { ok: false, error: 'month is required (YYYY-MM)' }
        month = currentMonth
    }
    const m = /^(\d{4})-(\d{2})$/.exec(month)
    if (!m) return { ok: false, error: `Invalid month "${input}": expected YYYY-MM` }
    const year = Number(m[1]), monthNumber = Number(m[2])
    if (monthNumber < 1 || monthNumber > 12) {
        return { ok: false, error: `Invalid month "${input}": month must be 01-12` }
    }
    if (year < 2000 || year > 2100) return { ok: false, error: `Invalid month "${input}": year out of range` }
    if (month > currentMonth) {
        return { ok: false, error: `Invalid month "${input}": future months are not allowed (current month is ${currentMonth})` }
    }
    const startDate = `${month}-01`
    const endDate = `${month}-${String(daysInMonth(year, monthNumber)).padStart(2, '0')}`
    return {
        ok: true, month, year, monthNumber, startDate, endDate,
        startUtc: dateOnlyUtc(startDate), endUtc: dateOnlyUtc(endDate),
        isCurrentMonth: month === currentMonth,
    }
}

/** "21:00" -> minutes after midnight; invalid/missing -> default cutoff. */
export function cutoffMinutes(store: StoreTimeConfig): number {
    const raw = store?.report_cutoff_time || DEFAULT_REPORT_CUTOFF_TIME
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw).trim())
    if (!m) return 21 * 60
    const mins = Number(m[1]) * 60 + Number(m[2])
    return mins >= 0 && mins < 24 * 60 ? mins : 21 * 60
}

export function graceMinutes(store: StoreTimeConfig): number {
    const g = store?.report_grace_minutes
    return typeof g === 'number' && Number.isFinite(g) && g >= 0 ? Math.floor(g) : DEFAULT_REPORT_GRACE_MINUTES
}

/** Is the store open on a calendar date, per operating_hours? Unknown -> open. */
export function isStoreOpenOn(store: StoreTimeConfig, dateStr: string): boolean {
    let ops = store?.operating_hours as Record<string, { isOpen?: boolean }> | string | null | undefined
    if (typeof ops === 'string') {
        try { ops = JSON.parse(ops) } catch { return true }
    }
    const day = (ops as Record<string, { isOpen?: boolean }> | null | undefined)?.[weekdayOfDateStr(dateStr)]
    if (!day) return true
    return day.isOpen !== false
}

/**
 * Is a report for `dateStr` (default: store-local today) due — i.e. may it be
 * counted Missing if absent?
 * - Closed day: never due.
 * - Past date: due. Future date: not due.
 * - Today: due only at/after cutoff + grace in the store's timezone.
 * Cutoff+grace may cross midnight; then it is due from that time the next
 * store-local day onward (handled by comparing absolute minute offsets).
 */
export function isReportDue(store: StoreTimeConfig, now: Date = new Date(), dateStr?: string): boolean {
    const tz = storeTimezone(store)
    const parts = zonedParts(now, tz)
    const target = dateStr || parts.dateStr
    if (!isStoreOpenOn(store, target)) return false
    if (target > parts.dateStr) return false
    const dueMinute = cutoffMinutes(store) + graceMinutes(store)
    if (target < parts.dateStr) {
        // Yesterday's report with a post-midnight deadline is not due until
        // that deadline passes today; anything older is always due.
        if (target === addDaysStr(parts.dateStr, -1) && dueMinute >= 24 * 60) {
            return parts.hour * 60 + parts.minute >= dueMinute - 24 * 60
        }
        return true
    }
    return parts.hour * 60 + parts.minute >= dueMinute
}

export type TodayReportStatus = 'Closed' | 'Pending' | 'Missing'

/** Status for a store with NO report today: Closed / Pending (before cutoff) / Missing (due). */
export function missingStatusForToday(store: StoreTimeConfig, now: Date = new Date()): TodayReportStatus {
    const today = todayStr(store, now)
    if (!isStoreOpenOn(store, today)) return 'Closed'
    return isReportDue(store, now, today) ? 'Missing' : 'Pending'
}
