// In-memory sliding-window rate limiter (single-instance deployment).
// For multi-instance, swap the Map for Redis; interface stays the same.
const buckets = new Map<string, number[]>()

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
    const now = Date.now()
    const hits = (buckets.get(key) || []).filter((t) => now - t < windowMs)
    if (hits.length >= limit) {
        buckets.set(key, hits)
        return false
    }
    hits.push(now)
    buckets.set(key, hits)
    if (buckets.size > 10000) {
        for (const [k, v] of buckets) if (!v.length || now - v[v.length - 1] > windowMs) buckets.delete(k)
    }
    return true
}

export function clientIp(req: Request): string {
    const xff = req.headers.get('x-forwarded-for')
    return (xff ? xff.split(',')[0].trim() : req.headers.get('x-real-ip')) || 'unknown'
}
