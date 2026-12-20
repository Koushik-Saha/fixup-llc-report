// Validation for per-store timezone / report cutoff / grace settings
// (pure, unit-tested in tests/finish-c). Used by the store create/update
// API; the edit-store UI sends the same field names.
import { isValidTimezone } from './time'

export type StoreTimeSettings = {
    timezone: string
    report_cutoff_time: string // HH:MM, 24h store-local
    report_grace_minutes: number
}

export type StoreSettingsResult =
    | { ok: true; value: Partial<StoreTimeSettings> }
    | { ok: false; error: string }

export const MAX_GRACE_MINUTES = 720

/**
 * Validate whichever of timezone/report_cutoff_time/report_grace_minutes
 * are present in `input` (undefined = leave unchanged). Present-but-invalid
 * is an error, never silently defaulted, so a typo cannot quietly move a
 * store's reporting clock.
 */
export function validateStoreTimeSettings(input: {
    timezone?: unknown
    report_cutoff_time?: unknown
    report_grace_minutes?: unknown
}): StoreSettingsResult {
    const value: Partial<StoreTimeSettings> = {}

    if (input.timezone !== undefined) {
        const tz = typeof input.timezone === 'string' ? input.timezone.trim() : ''
        if (!isValidTimezone(tz)) {
            return { ok: false, error: `Invalid timezone "${String(input.timezone)}": expected an IANA timezone such as America/New_York` }
        }
        value.timezone = tz
    }

    if (input.report_cutoff_time !== undefined) {
        const raw = typeof input.report_cutoff_time === 'string' ? input.report_cutoff_time.trim() : ''
        const m = /^(\d{1,2}):(\d{2})$/.exec(raw)
        if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) {
            return { ok: false, error: `Invalid report_cutoff_time "${String(input.report_cutoff_time)}": expected HH:MM (00:00-23:59)` }
        }
        value.report_cutoff_time = `${String(Number(m[1])).padStart(2, '0')}:${m[2]}`
    }

    if (input.report_grace_minutes !== undefined) {
        const n = typeof input.report_grace_minutes === 'string'
            ? Number(input.report_grace_minutes)
            : input.report_grace_minutes
        if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > MAX_GRACE_MINUTES) {
            return { ok: false, error: `Invalid report_grace_minutes "${String(input.report_grace_minutes)}": expected an integer 0-${MAX_GRACE_MINUTES}` }
        }
        value.report_grace_minutes = n
    }

    return { ok: true, value }
}
