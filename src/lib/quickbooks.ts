// QuickBooks Online journal-style CSV export.
//
// Columns follow QBO's journal import shape (Date, Account, Debit, Credit,
// Memo, Name). Each daily report becomes one balanced entry:
//   Debit  Cash on Hand        (gross cash - report expenses - payouts)
//   Debit  Card Clearing       (card amount)
//   Debit  Digital Payments Clearing (Zelle/Venmo/Cash App/Apple Pay)
//   Debit  Store Expenses      (report expenses)
//   Debit  Cash Payouts        (report payouts)
//   Credit Sales Revenue       (gross = cash + card + digital payments,
//                               the lib/metrics definition; refunds/tax/tips
//                               are recorded separately and not in gross)
// so debits always equal the credit. Approved store expenses (the separate
// admin expense ledger) become: Debit <category>, Credit Cash/Card.
// This is a convenience export for review in QuickBooks, not a tax filing;
// account names should be mapped to the company's own chart of accounts.
import { toCsv } from './csv'
import { toCents, fromCents, type MoneyInput } from './money'

export type QbReport = {
    report_date: Date | string
    store_name: string
    cash_amount: MoneyInput
    card_amount: MoneyInput
    zelle_amount?: MoneyInput
    venmo_amount?: MoneyInput
    cashapp_amount?: MoneyInput
    apple_pay_amount?: MoneyInput
    expenses_amount: MoneyInput
    payouts_amount: MoneyInput
    status?: string
}
export type QbExpense = {
    expense_date: Date | string
    store_name: string
    category: string
    amount: MoneyInput
    payment_method: string
}

export const QB_HEADER = ['Date', 'Account', 'Debit', 'Credit', 'Memo', 'Name']

/** MM/DD/YYYY, the date format QBO's US import expects. Date-only, UTC-safe. */
export function qbDate(d: Date | string): string {
    const s = typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10)
    const [y, m, day] = s.split('-')
    return `${m}/${day}/${y}`
}

const amt = (cents: number) => (cents === 0 ? '' : fromCents(cents).toFixed(2))

type Row = [string, string, string, string, string, string]
function entry(rows: Row[], date: string, account: string, debitCents: number, memo: string, name: string) {
    if (debitCents === 0) return
    // A negative debit (e.g. expenses exceeded cash) flips to a credit.
    if (debitCents > 0) rows.push([date, account, amt(debitCents), '', memo, name])
    else rows.push([date, account, '', amt(-debitCents), memo, name])
}

export function buildQuickBooksRows(reports: QbReport[], expenses: QbExpense[]): Row[] {
    const rows: Row[] = []
    for (const r of reports) {
        const date = qbDate(r.report_date)
        const cash = toCents(r.cash_amount) || 0
        const card = toCents(r.card_amount) || 0
        const digital = (toCents(r.zelle_amount) || 0) + (toCents(r.venmo_amount) || 0)
            + (toCents(r.cashapp_amount) || 0) + (toCents(r.apple_pay_amount) || 0)
        const exp = toCents(r.expenses_amount) || 0
        const payouts = toCents(r.payouts_amount) || 0
        const gross = cash + card + digital
        if (gross === 0 && exp === 0 && payouts === 0) continue
        const memo = `Daily report ${r.store_name}${r.status ? ` (${r.status})` : ''}`
        entry(rows, date, 'Cash on Hand', cash - exp - payouts, memo, r.store_name)
        entry(rows, date, 'Card Clearing', card, memo, r.store_name)
        entry(rows, date, 'Digital Payments Clearing', digital, memo, r.store_name)
        entry(rows, date, 'Store Expenses', exp, memo, r.store_name)
        entry(rows, date, 'Cash Payouts', payouts, memo, r.store_name)
        entry(rows, date, 'Sales Revenue', -gross, memo, r.store_name)
    }
    for (const e of expenses) {
        const date = qbDate(e.expense_date)
        const cents = toCents(e.amount) || 0
        if (cents === 0) continue
        const memo = `Store expense ${e.store_name} (${e.category})`
        const account = e.category?.trim() ? `Expenses:${e.category.trim()}` : 'Store Expenses'
        entry(rows, date, account, cents, memo, e.store_name)
        entry(rows, date, e.payment_method === 'Card' ? 'Card Clearing' : 'Cash on Hand', -cents, memo, e.store_name)
    }
    return rows
}

export function buildQuickBooksCsv(reports: QbReport[], expenses: QbExpense[]): string {
    return toCsv([QB_HEADER, ...buildQuickBooksRows(reports, expenses)])
}
