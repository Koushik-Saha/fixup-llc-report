import type { ReactNode } from "react"

/** "1 Report" / "2 Reports" — pass the plural label used in the UI. */
export function pluralize(count: number, plural: string, singular?: string): string {
    if (count === 1) return `1 ${singular ?? plural.replace(/ies$/, "y").replace(/s$/, "")}`
    return `${count} ${plural}`
}

export function BetaBadge() {
    return (
        <span className="ml-2 inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 align-middle text-[10px] font-bold uppercase tracking-wide text-amber-800 border border-amber-200">
            Beta
        </span>
    )
}

/** Honest unfinished-module notice: shown in the page header area, route stays live. */
export function BetaNotice({ children }: { children: ReactNode }) {
    return (
        <div role="note" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <span className="font-bold">Beta — unfinished module. </span>
            {children}
        </div>
    )
}
