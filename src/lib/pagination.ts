// Shared pagination clamping for list APIs: page/limit from query params
// can never request an unbounded (or negative/NaN) page size.
export function clampPagination(
    searchParams: URLSearchParams,
    opts: { defaultLimit?: number; maxLimit?: number } = {},
): { page: number; limit: number; skip: number } {
    const maxLimit = opts.maxLimit ?? 100
    const rawLimit = Number(searchParams.get('limit'))
    const rawPage = Number(searchParams.get('page'))
    const limit = Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(Math.floor(rawLimit), maxLimit)
        : (opts.defaultLimit ?? 50)
    const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.floor(rawPage) : 1
    return { page, limit, skip: (page - 1) * limit }
}
