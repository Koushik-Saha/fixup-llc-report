// Anomaly snooze helpers (pure, unit-tested in tests/finish-c).
// Snoozing hides an anomaly from the default inbox until snoozed_until;
// it does not change status, so it resurfaces automatically when due.

export const SNOOZE_DAY_OPTIONS = [1, 7] as const
export type SnoozeDays = (typeof SNOOZE_DAY_OPTIONS)[number]

/** Accept only the supported snooze lengths (1 or 7 days); else null. */
export function parseSnoozeDays(value: unknown): SnoozeDays | null {
    const n = typeof value === 'string' ? Number(value) : value
    return n === 1 || n === 7 ? n : null
}

export function snoozedUntil(now: Date, days: SnoozeDays): Date {
    return new Date(now.getTime() + days * 24 * 60 * 60 * 1000)
}

export type Snoozable = { snoozed_until?: Date | string | null }

export function isSnoozed(anomaly: Snoozable, now: Date = new Date()): boolean {
    if (!anomaly.snoozed_until) return false
    const until = anomaly.snoozed_until instanceof Date
        ? anomaly.snoozed_until
        : new Date(anomaly.snoozed_until)
    return Number.isFinite(until.getTime()) && until.getTime() > now.getTime()
}

export type SnoozeFilter = 'exclude' | 'only' | 'include'

export function parseSnoozeFilter(value: string | null | undefined): SnoozeFilter {
    return value === 'only' || value === 'include' ? value : 'exclude'
}

/** Prisma where-fragment for the snooze filter (exclude = default inbox). */
export function snoozeWhere(filter: SnoozeFilter, now: Date = new Date()) {
    if (filter === 'include') return {}
    if (filter === 'only') return { snoozed_until: { gt: now } }
    return { OR: [{ snoozed_until: null }, { snoozed_until: { lte: now } }] }
}

export type GroupableAnomaly = {
    severity?: string | null
    status?: string | null
    createdAt?: Date | string | null
    report?: {
        report_date?: Date | string | null
        store?: { name?: string | null } | null
    } | null
}

export type AnomalyGroup = {
    store: string
    day: string // YYYY-MM-DD (report date, date-only)
    count: number
    high: number
    open: number
}

/** Server-side store/day grouping over the full filtered set. */
export function groupAnomaliesByStoreDay(anomalies: GroupableAnomaly[]): AnomalyGroup[] {
    const map = new Map<string, AnomalyGroup>()
    for (const a of anomalies) {
        const store = a.report?.store?.name || 'Unknown Store'
        const raw = a.report?.report_date || a.createdAt
        const day = raw
            ? (raw instanceof Date ? raw.toISOString() : String(raw)).slice(0, 10)
            : 'unknown'
        const key = `${store}|${day}`
        const g = map.get(key) || { store, day, count: 0, high: 0, open: 0 }
        g.count++
        if (a.severity === 'High') g.high++
        if (a.status === 'Open') g.open++
        map.set(key, g)
    }
    return Array.from(map.values()).sort(
        (x, y) => y.day.localeCompare(x.day) || y.count - x.count || y.high - x.high || x.store.localeCompare(y.store),
    )
}
