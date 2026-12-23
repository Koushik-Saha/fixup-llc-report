// Offline report-submission queue (Batch B) — basic, no new dependencies.
//
// When the staff entry form is submitted offline (or the POST fails with a
// network error), the JSON payload is queued in localStorage and retried
// automatically when connectivity returns (PwaRegister flushes on load and
// on the `online` event; the entry form also flushes and shows queue state).
//
// Honest limits:
// - Payloads only: receipt photos are NOT queued (files can't live in
//   localStorage). The form warns when photos are attached offline.
// - localStorage is per-browser/per-device and can be cleared by the OS or
//   user; a queued report is not durable like a server record. Queue is
//   capped and entries expire after 7 days (staff reports are today/
//   yesterday only, so older entries would be rejected anyway).
// - No server idempotency key: if the server saved the report but the
//   response was lost, the retry gets "already submitted" and the entry is
//   marked failed for the user to discard — it never creates a duplicate
//   (unique store+date constraint), but it does need a manual discard.
// - 4xx responses mark the entry failed (no silent retry loop), except
//   401/403 (session expired / different user signed in) which stay pending
//   until the right user is signed in again; network errors and 5xx also
//   keep it pending for the next flush.

export type QueuedSubmission = {
    id: string
    url: string
    method: string
    payload: Record<string, unknown>
    queuedAt: number
    attempts: number
    status: 'pending' | 'failed'
    lastError?: string
}

export const OFFLINE_QUEUE_KEY = 'fixup-offline-report-queue-v1'
export const OFFLINE_QUEUE_EVENT = 'fixup:offline-queue-changed'
const MAX_QUEUE = 20
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function defaultStorage(): StorageLike | null {
    try {
        return typeof window !== 'undefined' ? window.localStorage : null
    } catch {
        return null
    }
}

function notify() {
    try {
        if (typeof window !== 'undefined') window.dispatchEvent(new Event(OFFLINE_QUEUE_EVENT))
    } catch { /* non-browser */ }
}

export function listQueuedSubmissions(storage: StorageLike | null = defaultStorage()): QueuedSubmission[] {
    if (!storage) return []
    try {
        const raw = storage.getItem(OFFLINE_QUEUE_KEY)
        if (!raw) return []
        const parsed = JSON.parse(raw)
        if (!Array.isArray(parsed)) return []
        const cutoff = Date.now() - MAX_AGE_MS
        return parsed.filter(
            (e): e is QueuedSubmission =>
                !!e && typeof e.id === 'string' && typeof e.url === 'string'
                && typeof e.queuedAt === 'number' && e.queuedAt >= cutoff
                && (e.status === 'pending' || e.status === 'failed'),
        )
    } catch {
        return []
    }
}

function saveQueue(entries: QueuedSubmission[], storage: StorageLike | null) {
    if (!storage) return
    try {
        storage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(entries.slice(-MAX_QUEUE)))
    } catch { /* storage full/unavailable: entry is lost, form already warned */ }
    notify()
}

export function enqueueSubmission(
    url: string,
    payload: Record<string, unknown>,
    storage: StorageLike | null = defaultStorage(),
): QueuedSubmission {
    const entry: QueuedSubmission = {
        id: typeof crypto !== 'undefined' && 'randomUUID' in crypto
            ? crypto.randomUUID()
            : `q-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
        url,
        method: 'POST',
        payload,
        queuedAt: Date.now(),
        attempts: 0,
        status: 'pending',
    }
    saveQueue([...listQueuedSubmissions(storage), entry], storage)
    return entry
}

export function removeQueuedSubmission(id: string, storage: StorageLike | null = defaultStorage()) {
    saveQueue(listQueuedSubmissions(storage).filter(e => e.id !== id), storage)
}

/** Reset a failed entry to pending so the next flush retries it. */
export function retryQueuedSubmission(id: string, storage: StorageLike | null = defaultStorage()) {
    saveQueue(
        listQueuedSubmissions(storage).map(e =>
            e.id === id ? { ...e, status: 'pending' as const, lastError: undefined } : e),
        storage,
    )
}

export type FlushResult = { sent: number; failed: number; pending: number }

type FetchLike = (url: string, init: RequestInit) => Promise<{ ok: boolean; status: number; json?: () => Promise<unknown> }>

/**
 * Try to send every pending entry once. Sent entries are removed; 4xx
 * entries become 'failed' (visible, manual retry/discard); network errors
 * and 5xx stay pending. Safe to call repeatedly / concurrently-ish (a
 * duplicate send is rejected server-side by the store+date unique rule).
 */
let flushInFlight: Promise<FlushResult> | null = null

export function flushOfflineQueue(
    fetchFn: FetchLike = (url, init) => fetch(url, init),
    storage: StorageLike | null = defaultStorage(),
): Promise<FlushResult> {
    // PwaRegister and the entry form both flush on load/online; share one
    // in-flight flush so the same entry is never POSTed twice at once.
    if (flushInFlight) return flushInFlight
    flushInFlight = doFlush(fetchFn, storage).finally(() => { flushInFlight = null })
    return flushInFlight
}

async function doFlush(
    fetchFn: FetchLike,
    storage: StorageLike | null,
): Promise<FlushResult> {
    const entries = listQueuedSubmissions(storage)
    const result: FlushResult = { sent: 0, failed: 0, pending: 0 }
    if (entries.length === 0) return result
    const remaining: QueuedSubmission[] = []
    for (const entry of entries) {
        if (entry.status === 'failed') {
            remaining.push(entry)
            result.failed++
            continue
        }
        try {
            const res = await fetchFn(entry.url, {
                method: entry.method,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(entry.payload),
            })
            if (res.ok) {
                result.sent++
                continue
            }
            let message = `Server returned ${res.status}`
            try {
                const data = (await res.json?.()) as { error?: string } | undefined
                if (data?.error) message = data.error
            } catch { /* keep status message */ }
            if (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 403) {
                remaining.push({ ...entry, status: 'failed', attempts: entry.attempts + 1, lastError: message })
                result.failed++
            } else {
                remaining.push({ ...entry, attempts: entry.attempts + 1, lastError: message })
                result.pending++
            }
        } catch {
            // Network error: still offline — keep pending, stop hammering.
            remaining.push({ ...entry, attempts: entry.attempts + 1, lastError: 'Network error' })
            result.pending++
        }
    }
    saveQueue(remaining, storage)
    return result
}
