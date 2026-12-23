import assert from 'node:assert'
import {
    parseReportPayments, parseCoreAmounts, parseSaleItems, parseInventoryUsage,
    parseDenominations, countedCash, countedCashCents, digitalPaymentsCents,
    emptyPaymentFormState, paymentFormStateFromReport, paymentPayload,
} from '../../src/lib/report-payments'
import { grossRevenue, grossRevenueCents, summarizeReports, METRIC_DEFINITIONS } from '../../src/lib/metrics'
import {
    enqueueSubmission, listQueuedSubmissions, flushOfflineQueue,
    removeQueuedSubmission, retryQueuedSubmission,
} from '../../src/lib/offline-queue'

// ── Gross definition: cash + card + digital; refunds/tax/tips excluded ──────
const report = {
    cash_amount: '100.10', card_amount: '50.20',
    zelle_amount: '10.00', venmo_amount: '5.05', cashapp_amount: '0', apple_pay_amount: '2.25',
    refunds: '20.00', tax_collected: '8.50', tips: '12.00',
    expenses_amount: '10.00', payouts_amount: '5.05',
}
assert.equal(digitalPaymentsCents(report), 1730) // 10 + 5.05 + 0 + 2.25
assert.equal(grossRevenueCents(report), 10010 + 5020 + 1730)
assert.equal(grossRevenue(report), 167.6)
// Refunds/tax/tips/float never move gross.
assert.equal(grossRevenue({ ...report, refunds: 999, tax_collected: 999, tips: 999 }), 167.6)
// Legacy rows without digital fields: gross is exactly the old cash+card.
assert.equal(grossRevenue({ cash_amount: 100, card_amount: 50 }), 150)
assert.ok(METRIC_DEFINITIONS.grossRevenue.includes('digital'))

const summary = summarizeReports([report, report], 1000)
assert.equal(summary.grossDigital, 34.6)
assert.equal(summary.grossRevenue, 335.2)
assert.equal(summary.refunds, 40)
assert.equal(summary.taxCollected, 17)
assert.equal(summary.tips, 24)
assert.equal(summary.netCash, 160.1) // unchanged: digital is not cash
assert.equal(summary.netTotal, 160.1 + 100.4 + 34.6) // net cash + card + digital

// ── parseReportPayments: defaults, backward compat, validation ──────────────
// Old client omitting every new field (create): all zero, no denominations.
const omitted = parseReportPayments({})
assert.ok(omitted.ok)
if (omitted.ok) {
    assert.deepEqual(omitted.values, {
        zelle_amount: 0, venmo_amount: 0, cashapp_amount: 0, apple_pay_amount: 0,
        refunds: 0, tax_collected: 0, tips: 0, cash_float: 0,
    })
    assert.equal(omitted.denominations, null)
}
// Edit with omitted fields preserves existing values (old clients don't zero).
const preserved = parseReportPayments({ cash_amount: 10 }, { zelle_amount: '7.50', tips: 3, cash_denominations: { '20': 2 } })
assert.ok(preserved.ok)
if (preserved.ok) {
    assert.equal(preserved.values.zelle_amount, 7.5)
    assert.equal(preserved.values.tips, 3)
    assert.deepEqual(preserved.denominations, { '20': 2 })
}
// Present values: cent-rounded via parseMoney; ''/null clear to 0.
const present = parseReportPayments({ zelle_amount: '12.345', venmo_amount: '', refunds: null, cash_float: 100 })
assert.ok(present.ok)
if (present.ok) {
    assert.equal(present.values.zelle_amount, 12.35)
    assert.equal(present.values.venmo_amount, 0)
    assert.equal(present.values.refunds, 0)
    assert.equal(present.values.cash_float, 100)
}
// Negative / non-numeric rejected.
assert.equal(parseReportPayments({ zelle_amount: -1 }).ok, false)
assert.equal(parseReportPayments({ tips: 'abc' }).ok, false)
assert.equal(parseReportPayments({ refunds: {} }).ok, false)
assert.equal(parseReportPayments({ cash_denominations: { '3': 1 } }).ok, false)
assert.equal(parseReportPayments({ cash_denominations: { '20': -1 } }).ok, false)
assert.equal(parseReportPayments({ cash_denominations: { '20': 1.5 } }).ok, false)
assert.equal(parseReportPayments({ cash_denominations: { coins: -0.5 } }).ok, false)
assert.equal(parseReportPayments({ cash_denominations: 'lots' }).ok, false)
// Explicit null denominations clears ({} sentinel), omitted keeps existing.
const cleared = parseReportPayments({ cash_denominations: null }, { cash_denominations: { '20': 1 } })
assert.ok(cleared.ok && cleared.denominations !== null && Object.keys(cleared.denominations).length === 0)

// ── Denominations counter ────────────────────────────────────────────────────
assert.equal(countedCashCents({ '100': 2, '50': 1, '20': 3, '10': 0, '5': 2, '1': 4, coins: 1.37 }), 20000 + 5000 + 6000 + 1000 + 400 + 137)
assert.equal(countedCash({ '20': 1, coins: '0.25' }), 20.25)
assert.equal(countedCash(null), 0)
assert.equal(countedCash(undefined), 0)
assert.equal(countedCash({ bogus: 5 }), 0) // invalid shape counts as 0, never throws
assert.deepEqual(parseDenominations({ '100': 0, '5': 2, coins: 0 }), { '5': 2 }) // zeros dropped
assert.equal(parseDenominations(undefined), null)

// ── Core amounts (staff writers): required, non-negative, preserve-on-edit ──
assert.equal(parseCoreAmounts({}).ok, false) // cash/card required on create
assert.equal(parseCoreAmounts({ cash_amount: -5, card_amount: 0 }).ok, false)
assert.equal(parseCoreAmounts({ cash_amount: 'x', card_amount: 0 }).ok, false)
const core = parseCoreAmounts({ cash_amount: '57.869998', card_amount: 10 })
assert.ok(core.ok && core.values.cash === 57.87 && core.values.expenses === 0)
const coreEdit = parseCoreAmounts({ cash_amount: 80 }, { cash_amount: 100, card_amount: 50, expenses_amount: 5, payouts_amount: 2 })
assert.ok(coreEdit.ok)
if (coreEdit.ok) assert.deepEqual(coreEdit.values, { cash: 80, card: 50, expenses: 5, payouts: 2 })

// ── Sale items / inventory usage validation ─────────────────────────────────
assert.deepEqual(parseSaleItems(undefined), { ok: true, items: null })
assert.equal(parseSaleItems([{ category: 'Repair', description: 'x', quantity: 1, unit_price: -1 }]).ok, false)
assert.equal(parseSaleItems([{ quantity: 0, unit_price: 5 }]).ok, false)
const items = parseSaleItems([{ category: 'Repair', description: 'Screen', quantity: '2', unit_price: '49.999' }])
assert.ok(items.ok && items.items?.[0].unit_price === 50 && items.items?.[0].quantity === 2)
assert.deepEqual(parseInventoryUsage(undefined), { ok: true, usage: null })
assert.equal(parseInventoryUsage([{ item_id: '', quantity: 1 }]).ok, false)
assert.equal(parseInventoryUsage([{ item_id: 'a', quantity: 1.5 }]).ok, false)
assert.equal(parseInventoryUsage([{ item_id: 'a', quantity: -2 }]).ok, false)

// ── Form state round-trip ────────────────────────────────────────────────────
const state = emptyPaymentFormState()
state.zelle_amount = '10.00'
state.denominations['20'] = '3'
state.denominations.coins = '1.37'
const payload = paymentPayload(state)
assert.equal(payload.zelle_amount, 10)
assert.equal(payload.venmo_amount, 0)
assert.deepEqual(payload.cash_denominations, { '20': 3, coins: 1.37 })
assert.equal(paymentPayload(emptyPaymentFormState()).cash_denominations, null)
const hydrated = paymentFormStateFromReport({ zelle_amount: '10.00', tips: 0, cash_denominations: { '20': 3, coins: 1.37 } })
assert.equal(hydrated.zelle_amount, '10.00')
assert.equal(hydrated.denominations['20'], '3')
assert.equal(hydrated.denominations.coins, '1.37')
assert.equal(paymentFormStateFromReport(null).zelle_amount, '')
assert.equal(paymentFormStateFromReport({}).zelle_amount, '') // legacy row, field absent

// ── Offline queue: enqueue, flush success / 4xx / network, retry, discard ───
function memoryStorage() {
    const map = new Map<string, string>()
    return {
        getItem: (k: string) => map.get(k) ?? null,
        setItem: (k: string, v: string) => { map.set(k, v) },
    }
}

async function queueTests() {
    const storage = memoryStorage()
    const entry = enqueueSubmission('/api/staff/reports', { cash_amount: 10, report_date: '2026-12-20' }, storage)
    assert.equal(listQueuedSubmissions(storage).length, 1)
    assert.equal(listQueuedSubmissions(storage)[0].status, 'pending')

    // Network error: stays pending.
    let result = await flushOfflineQueue(async () => { throw new TypeError('offline') }, storage)
    assert.deepEqual(result, { sent: 0, failed: 0, pending: 1 })
    assert.equal(listQueuedSubmissions(storage)[0].attempts, 1)

    // 5xx: stays pending.
    result = await flushOfflineQueue(async () => ({ ok: false, status: 500 }), storage)
    assert.deepEqual(result, { sent: 0, failed: 0, pending: 1 })

    // 401 (session expired): stays pending for after re-login.
    result = await flushOfflineQueue(async () => ({ ok: false, status: 401 }), storage)
    assert.deepEqual(result, { sent: 0, failed: 0, pending: 1 })

    // 4xx (e.g. duplicate / validation): marked failed with server message, not retried.
    result = await flushOfflineQueue(
        async () => ({ ok: false, status: 400, json: async () => ({ error: 'already submitted' }) }),
        storage,
    )
    assert.deepEqual(result, { sent: 0, failed: 1, pending: 0 })
    assert.equal(listQueuedSubmissions(storage)[0].status, 'failed')
    assert.equal(listQueuedSubmissions(storage)[0].lastError, 'already submitted')
    let calls = 0
    result = await flushOfflineQueue(async () => { calls++; return { ok: true, status: 201 } }, storage)
    assert.equal(calls, 0) // failed entries are not auto-retried

    // Manual retry then success removes the entry.
    retryQueuedSubmission(entry.id, storage)
    result = await flushOfflineQueue(async () => ({ ok: true, status: 201 }), storage)
    assert.deepEqual(result, { sent: 1, failed: 0, pending: 0 })
    assert.equal(listQueuedSubmissions(storage).length, 0)

    // Discard.
    const second = enqueueSubmission('/api/staff/reports', { cash_amount: 1 }, storage)
    removeQueuedSubmission(second.id, storage)
    assert.equal(listQueuedSubmissions(storage).length, 0)

    // Corrupt storage reads as empty, never throws.
    const corrupt = { getItem: () => '{nope', setItem: () => { /* noop */ } }
    assert.deepEqual(listQueuedSubmissions(corrupt), [])
}

queueTests().then(() => console.log('finish-b tests passed'))
