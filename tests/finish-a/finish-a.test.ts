import assert from 'node:assert'
import { parseCsv, toCsv, validateStoreRows, validateStaffRows, storeDedupeKey } from '../../src/lib/csv'
import {
    generateInviteToken, hashInviteToken, verifyInviteToken,
    inviteExpiry, isInviteUsable, effectiveInviteStatus,
} from '../../src/lib/invites'
import { buildQuickBooksRows, buildQuickBooksCsv, qbDate } from '../../src/lib/quickbooks'

// --- CSV parsing: quotes, escapes, CRLF, embedded newline/comma, BOM ---
assert.deepEqual(parseCsv('a,b\r\n"1, one","say ""hi"""\r\n'), [['a', 'b'], ['1, one', 'say "hi"']])
assert.deepEqual(parseCsv('\uFEFFx\n"line1\nline2"\n'), [['x'], ['line1\nline2']])
assert.deepEqual(parseCsv('a,b\n\n1,2\n'), [['a', 'b'], ['1', '2']]) // blank lines dropped
assert.throws(() => parseCsv('a\n"unterminated'), /Unterminated/)

// --- CSV writing: formula injection escaped, quotes doubled ---
const written = toCsv([['name', 'memo'], ['=2+2', 'a"b'], ['@SUM(A1)', 'plain']])
assert.ok(written.includes(`"'=2+2"`), written)
assert.ok(written.includes(`"'@SUM(A1)"`), written)
assert.ok(written.includes('"a""b"'), written)

// --- store validation ---
const storeCsv = [
    'name,address,city,state,zip_code,timezone,max_members',
    'Downtown,100 Main St,Los Angeles,CA,90012,America/Los_Angeles,5',   // ok
    'Downtown,100 Main St,Los Angeles,CA,90012,,',                        // dupe in file
    'Existing,1 A St,Los Angeles,CA,90001,,',                             // dupe vs DB
    'Bad Zip,1 A St,Los Angeles,CA,1234,,',                               // bad zip
    'Bad TZ,1 A St,Los Angeles,CA,90002,Not/AZone,',                      // bad timezone
    ',1 A St,Los Angeles,California,90003,,0',                            // name/state/max
].join('\n')
const stores = validateStoreRows(parseCsv(storeCsv), new Set([storeDedupeKey('Existing', '90001')]))
assert.equal(stores.headerError, undefined)
assert.equal(stores.results.filter(r => r.data).length, 1)
assert.equal(stores.results[0].data?.max_members, 5)
assert.ok(stores.results[1].duplicate && stores.results[1].errors.join().includes('duplicate'))
assert.ok(stores.results[2].duplicate)
assert.ok(stores.results[3].errors.join().includes('zip_code'))
assert.ok(stores.results[4].errors.join().includes('timezone'))
assert.ok(stores.results[5].errors.length >= 3)
assert.equal(validateStoreRows(parseCsv('name,address\nx,y'), new Set()).headerError,
    'Missing required column: city')

// --- staff validation: role ceiling, dedupe, store match, email ---
const staffCsv = [
    'name,email,role,store_name,phone',
    'Jane,Jane@Example.com,Staff,Downtown,',     // ok, email normalised
    'Jane Again,jane@example.com,Staff,,',        // dupe in file
    'Old,old@example.com,Staff,,',                // dupe vs existing
    'Boss,boss@example.com,Admin,,',              // Admin cannot invite Admin
    'Mgr,mgr@example.com,Manager,Downtown,',      // ok for Admin actor
    'Lost,lost@example.com,Staff,Nowhere,',       // unknown store
    'Bad,not-an-email,Staff,,',                   // bad email
].join('\n')
const staff = validateStaffRows(
    parseCsv(staffCsv), new Set(['old@example.com']), new Set(['downtown']),
    { id: 'a1', role: 'Admin', companyId: 'A' })
assert.equal(staff.results.filter(r => r.data).length, 2)
assert.equal(staff.results[0].data?.email, 'jane@example.com')
assert.ok(staff.results[1].duplicate)
assert.ok(staff.results[2].duplicate)
assert.ok(staff.results[3].errors.join().includes('cannot invite'))
assert.ok(staff.results[5].errors.join().includes('store_name'))
assert.ok(staff.results[6].errors.join().includes('email'))
// Manager actor: Staff only
const byManager = validateStaffRows(
    parseCsv('name,email,role\nM,m@example.com,Manager\nS,s@example.com,Staff'),
    new Set(), new Set(), { id: 'm1', role: 'Manager', companyId: 'A' })
assert.ok(byManager.results[0].errors.join().includes('cannot invite'))
assert.ok(byManager.results[1].data)

// --- invite tokens: hash-only storage, constant-time verify, expiry ---
const token = generateInviteToken()
assert.ok(token.length >= 40)
assert.notEqual(generateInviteToken(), token)
assert.equal(hashInviteToken(token).length, 64)
assert.ok(verifyInviteToken(token, hashInviteToken(token)))
assert.ok(!verifyInviteToken(token + 'x', hashInviteToken(token)))
assert.ok(!verifyInviteToken('', hashInviteToken(token)))
const now = new Date('2026-12-20T12:00:00Z')
assert.equal(inviteExpiry(now).toISOString(), '2026-12-27T12:00:00.000Z')
assert.ok(isInviteUsable({ status: 'Pending', expires_at: inviteExpiry(now) }, now))
assert.ok(!isInviteUsable({ status: 'Pending', expires_at: now }, now)) // expiry instant = dead
assert.ok(!isInviteUsable({ status: 'Revoked', expires_at: inviteExpiry(now) }, now))
assert.ok(!isInviteUsable({ status: 'Accepted', expires_at: inviteExpiry(now) }, now))
assert.equal(effectiveInviteStatus({ status: 'Pending', expires_at: new Date(now.getTime() - 1) }, now), 'Expired')
assert.equal(effectiveInviteStatus({ status: 'Pending', expires_at: inviteExpiry(now) }, now), 'Pending')

// --- QuickBooks: balanced entries, date format, formula escaping ---
assert.equal(qbDate('2026-12-05'), '12/05/2026')
const rows = buildQuickBooksRows(
    [{ report_date: '2026-12-05', store_name: '=Evil Store', cash_amount: '100.00', card_amount: 50, expenses_amount: 10, payouts_amount: 5, status: 'Verified' }],
    [{ expense_date: '2026-12-06', store_name: 'Downtown', category: 'Rent', amount: '200.00', payment_method: 'Card' }],
)
const debit = rows.reduce((s, r) => s + (r[2] ? Number(r[2]) : 0), 0)
const credit = rows.reduce((s, r) => s + (r[3] ? Number(r[3]) : 0), 0)
assert.equal(Math.round(debit * 100), Math.round(credit * 100), `debits ${debit} != credits ${credit}`)
assert.ok(rows.some(r => r[1] === 'Sales Revenue' && r[3] === '150.00'))
assert.ok(rows.some(r => r[1] === 'Cash on Hand' && r[2] === '85.00')) // 100-10-5
assert.ok(rows.some(r => r[1] === 'Expenses:Rent' && r[2] === '200.00'))
const csv = buildQuickBooksCsv(
    [{ report_date: '2026-12-05', store_name: '=Evil Store', cash_amount: 10, card_amount: 0, expenses_amount: 0, payouts_amount: 0 }], [])
assert.ok(csv.startsWith('"Date","Account","Debit","Credit","Memo","Name"'))
assert.ok(csv.includes(`"'=Evil Store"`), 'store name formula-escaped in Name column')
// expenses exceeding cash flips net cash to a credit, still balanced
const flipped = buildQuickBooksRows(
    [{ report_date: '2026-12-05', store_name: 'S', cash_amount: 10, card_amount: 0, expenses_amount: 30, payouts_amount: 0 }], [])
assert.ok(flipped.some(r => r[1] === 'Cash on Hand' && r[3] === '20.00'))

console.log('finish-a tests passed')
