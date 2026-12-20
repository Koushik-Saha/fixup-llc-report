// One source of truth for store/revenue definitions.
//
// Every rollup (Dashboard, Analytics, Analytics/Stores, Reconciliation,
// Monthly Report) must use these definitions so the same month shows the
// same numbers everywhere:
// - Active store: status = 'Active' AND belonging to the actor's company.
//   Inactive stores are excluded from every count and every revenue sum.
// - Gross revenue: cash_amount + card_amount + digital payments
//   (zelle/venmo/cashapp/apple_pay amounts). Digital sales are revenue just
//   like cash/card (Batch B decision, 2026-12-20). NEVER the stored
//   total_amount column (historical rows mix gross and net-of-expenses
//   totals depending on which form created them) and never net of
//   expenses/payouts. Refunds, tax_collected and tips are recorded and
//   reported separately and are NOT in gross (money returned / held for
//   the state / owed to staff); cash_float and cash_denominations are
//   drawer-counting aids, not revenue. See lib/report-payments.
// - Net cash: gross cash − report expenses − report payouts − approved
//   cash-paid admin (StoreExpense) expenses.
// - Net total: net cash + card + digital payments.
// All sums are integer-cents (see lib/money).

import { toCents, fromCents, type MoneyInput } from './money'
import { digitalPaymentsCents } from './report-payments'

export { digitalPaymentsCents }

export const ACTIVE_STORE_STATUS = 'Active'

/** Prisma where-fragment for the one active-store definition. */
export function activeStoreWhere(companyId: string | null | undefined) {
    return { company_id: companyId ?? '__no_company__', status: ACTIVE_STORE_STATUS }
}

/** Prisma relation filter for reports/expenses of active stores in a company. */
export function activeStoreRelationWhere(companyId: string | null | undefined) {
    return { store: activeStoreWhere(companyId) }
}

export function isActiveStore(store: { status?: string | null; company_id?: string | null } | null | undefined, companyId?: string | null): boolean {
    if (!store || store.status !== ACTIVE_STORE_STATUS) return false
    return companyId === undefined || store.company_id === companyId
}

export type ReportAmounts = {
    cash_amount?: MoneyInput
    card_amount?: MoneyInput
    zelle_amount?: MoneyInput
    venmo_amount?: MoneyInput
    cashapp_amount?: MoneyInput
    apple_pay_amount?: MoneyInput
    refunds?: MoneyInput
    tax_collected?: MoneyInput
    tips?: MoneyInput
    expenses_amount?: MoneyInput
    payouts_amount?: MoneyInput
}

/** Gross revenue in integer cents: cash + card + digital payments. */
export function grossRevenueCents(report: ReportAmounts): number {
    return toCents(report.cash_amount) + toCents(report.card_amount) + digitalPaymentsCents(report)
}

/** Gross revenue in dollars (cent-rounded): cash + card + digital payments. */
export function grossRevenue(report: ReportAmounts): number {
    return fromCents(grossRevenueCents(report))
}

/** Report-level outflows in cents: expenses + payouts. */
export function reportOutflowsCents(report: ReportAmounts): number {
    return toCents(report.expenses_amount) + toCents(report.payouts_amount)
}

/**
 * Net cash in integer cents:
 * gross cash − report expenses − report payouts − approved cash admin expenses.
 */
export function netCashCents(report: ReportAmounts, adminCashExpensesCents = 0): number {
    return toCents(report.cash_amount) - reportOutflowsCents(report) - adminCashExpensesCents
}

export type ReportSummary = {
    reportCount: number
    grossCash: number
    grossCard: number
    /** Digital payments (Zelle/Venmo/Cash App/Apple Pay), part of gross. */
    grossDigital: number
    /** Gross revenue = grossCash + grossCard + grossDigital. */
    grossRevenue: number
    /** Recorded separately, NOT in gross revenue. */
    refunds: number
    taxCollected: number
    tips: number
    staffExpenses: number
    payouts: number
    /** Net cash = grossCash − staffExpenses − payouts − adminCashExpenses. */
    netCash: number
    /** Net total = netCash + grossCard + grossDigital. */
    netTotal: number
}

/** Aggregate reports (+ approved cash admin expenses, in cents) by the shared definitions. */
export function summarizeReports(reports: ReportAmounts[], adminCashExpensesCents = 0): ReportSummary {
    let cash = 0, card = 0, digital = 0, expenses = 0, payouts = 0
    let refunds = 0, taxCollected = 0, tips = 0
    for (const r of reports) {
        cash += toCents(r.cash_amount)
        card += toCents(r.card_amount)
        digital += digitalPaymentsCents(r)
        expenses += toCents(r.expenses_amount)
        payouts += toCents(r.payouts_amount)
        refunds += toCents(r.refunds)
        taxCollected += toCents(r.tax_collected)
        tips += toCents(r.tips)
    }
    const netCash = cash - expenses - payouts - adminCashExpensesCents
    return {
        reportCount: reports.length,
        grossCash: fromCents(cash),
        grossCard: fromCents(card),
        grossDigital: fromCents(digital),
        grossRevenue: fromCents(cash + card + digital),
        refunds: fromCents(refunds),
        taxCollected: fromCents(taxCollected),
        tips: fromCents(tips),
        staffExpenses: fromCents(expenses),
        payouts: fromCents(payouts),
        netCash: fromCents(netCash),
        netTotal: fromCents(netCash + card + digital),
    }
}

/** Human-readable definitions, echoed in API responses so labels stay honest. */
export const METRIC_DEFINITIONS = {
    activeStore: "status = 'Active' within the company; inactive stores are excluded from all counts and sums",
    grossRevenue: 'cash_amount + card_amount + digital payments (zelle/venmo/cashapp/apple_pay), before expenses/payouts; refunds, tax_collected and tips are reported separately and not included; stored total_amount is not used',
    digitalPayments: 'zelle_amount + venmo_amount + cashapp_amount + apple_pay_amount (included in gross revenue)',
    refundsTaxTips: 'refunds, tax_collected and tips are recorded per report and reported separately; they are not part of gross revenue',
    netCash: 'gross cash − report expenses − report payouts − approved cash-paid admin expenses',
    netTotal: 'net cash + card_amount + digital payments',
    totalExpenses: 'report expenses + report payouts + approved admin expenses',
    missing: 'no report for an open day at/after the store-local report cutoff + grace; before that the status is Pending',
} as const

/** Prisma select fragment: every amount grossRevenueCents/summarizeReports read.
 * Rollups MUST select the digital fields or gross silently drops them. */
export const REPORT_AMOUNT_SELECT = {
    cash_amount: true, card_amount: true,
    zelle_amount: true, venmo_amount: true, cashapp_amount: true, apple_pay_amount: true,
    refunds: true, tax_collected: true, tips: true,
    expenses_amount: true, payouts_amount: true,
} as const
