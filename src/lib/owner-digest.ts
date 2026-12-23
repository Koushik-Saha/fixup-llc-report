// Owner 9 PM digest due-logic (pure, unit-tested in tests/finish-c).
// The cron endpoint is hit hourly; a store's digest for its store-local
// "today" becomes due once local time passes report_cutoff_time (default
// 21:00) + report_grace_minutes. If every hourly run that evening was
// missed, a catch-up window until 06:00 local next morning still sends
// yesterday's digest (dedupe in the endpoint prevents repeats).
import {
    addDaysStr, isReportDue, isStoreOpenOn, storeTimezone, todayStr, zonedParts,
    type StoreTimeConfig,
} from './time'

export const DIGEST_CATCHUP_UNTIL_HOUR = 6

/**
 * Store-local date (YYYY-MM-DD) whose digest is due at `now`, or null.
 * Closed days never produce a digest for that date.
 */
export function digestTargetDate(store: StoreTimeConfig, now: Date = new Date()): string | null {
    const tz = storeTimezone(store)
    const parts = zonedParts(now, tz)
    const today = parts.dateStr
    if (isStoreOpenOn(store, today) && isReportDue(store, now, today)) return today
    // Catch-up: before 06:00 local, yesterday's digest may still be owed
    // (e.g. host was down at 22:00). isReportDue handles post-midnight
    // cutoff+grace deadlines.
    if (parts.hour < DIGEST_CATCHUP_UNTIL_HOUR) {
        const yesterday = addDaysStr(today, -1)
        if (isStoreOpenOn(store, yesterday) && isReportDue(store, now, yesterday)) return yesterday
    }
    return null
}

export type DigestStoreInput = StoreTimeConfig & { id: string; name: string }

/** Per-store digest target dates; company is due iff at least one store is. */
export function companyDigestPlan<T extends DigestStoreInput>(stores: T[], now: Date = new Date()) {
    const perStore = stores.map(store => ({
        store,
        targetDate: digestTargetDate(store, now),
        today: todayStr(store, now),
    }))
    const dueDates = perStore.map(p => p.targetDate).filter((d): d is string => !!d).sort()
    return {
        perStore,
        due: dueDates.length > 0,
        // Dedupe date: latest due store-local date. Stores in earlier
        // timezones become due first for the same calendar date in the
        // common case; the endpoint dedupes per company + this date.
        digestDate: dueDates.length ? dueDates[dueDates.length - 1] : null,
    }
}

/** Dedupe key stored in SystemLog.details (never contains secrets). */
export function digestDedupeKey(companyId: string, digestDate: string): string {
    return `owner-digest:${companyId}:${digestDate}`
}
