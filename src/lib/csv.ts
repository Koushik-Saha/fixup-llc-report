// CSV parsing / validation for admin imports, and safe CSV writing for exports.
// No dependencies: a small RFC 4180 parser (quoted fields, "" escapes, CRLF,
// embedded newlines, BOM). Writing goes through csvCell() from company-scope,
// which neutralises spreadsheet formula injection (=, +, -, @, tab, CR).
import { csvCell, canAssignRole, type Actor } from './company-scope'
import { isValidTimezone, DEFAULT_TIMEZONE } from './time'

export const MAX_IMPORT_ROWS = 500
export const MAX_IMPORT_BYTES = 512 * 1024

/** Parse CSV text into rows of string cells. Throws on an unterminated quote. */
export function parseCsv(text: string): string[][] {
    const src = text.replace(/^\uFEFF/, '')
    const rows: string[][] = []
    let row: string[] = []
    let cell = ''
    let inQuotes = false
    for (let i = 0; i < src.length; i++) {
        const ch = src[i]
        if (inQuotes) {
            if (ch === '"') {
                if (src[i + 1] === '"') { cell += '"'; i++ } else inQuotes = false
            } else cell += ch
        } else if (ch === '"') {
            inQuotes = true
        } else if (ch === ',') {
            row.push(cell); cell = ''
        } else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && src[i + 1] === '\n') i++
            row.push(cell); cell = ''
            rows.push(row); row = []
        } else cell += ch
    }
    if (inQuotes) throw new Error('Unterminated quoted field in CSV')
    if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row) }
    // Drop fully-empty trailing/blank lines.
    return rows.filter((r) => r.some((c) => c.trim() !== ''))
}

/** Serialise rows (header first) to CSV text with formula-injection escaping. */
export function toCsv(rows: unknown[][]): string {
    return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

export type RowResult<T> = {
    /** 1-based line number in the uploaded file (header is line 1). */
    line: number
    data: T | null
    errors: string[]
    duplicate: boolean
}

function headerIndex(header: string[], required: string[]): Map<string, number> | string {
    const idx = new Map<string, number>()
    header.forEach((h, i) => idx.set(h.trim().toLowerCase().replace(/[\s-]+/g, '_'), i))
    for (const r of required) if (!idx.has(r)) return `Missing required column: ${r}`
    return idx
}
const get = (row: string[], idx: Map<string, number>, key: string) =>
    (idx.has(key) ? (row[idx.get(key)!] ?? '') : '').trim()

// ---------------------------------------------------------------- stores ---
export type StoreImportRow = {
    name: string; address: string; city: string; state: string; zip_code: string
    timezone: string; max_members: number
}
export const STORE_TEMPLATE =
    'name,address,city,state,zip_code,timezone,max_members\r\n' +
    '"Downtown Store","100 Main St","Los Angeles","CA","90012","America/Los_Angeles","5"\r\n'

export const storeDedupeKey = (name: string, zip: string) =>
    `${name.trim().toLowerCase()}|${zip.trim()}`

/** Validate store rows. `existingKeys` = storeDedupeKey()s already in the company. */
export function validateStoreRows(
    rows: string[][], existingKeys: Set<string>,
): { results: RowResult<StoreImportRow>[]; headerError?: string } {
    if (rows.length === 0) return { results: [], headerError: 'CSV is empty' }
    const idx = headerIndex(rows[0], ['name', 'address', 'city', 'state', 'zip_code'])
    if (typeof idx === 'string') return { results: [], headerError: idx }
    const seen = new Set<string>()
    const results = rows.slice(1, MAX_IMPORT_ROWS + 1).map((row, i) => {
        const errors: string[] = []
        const data: StoreImportRow = {
            name: get(row, idx, 'name'), address: get(row, idx, 'address'),
            city: get(row, idx, 'city'), state: get(row, idx, 'state').toUpperCase(),
            zip_code: get(row, idx, 'zip_code'),
            timezone: get(row, idx, 'timezone') || DEFAULT_TIMEZONE,
            max_members: Number(get(row, idx, 'max_members') || '3'),
        }
        if (!data.name) errors.push('name is required')
        if (data.name.length > 120) errors.push('name is too long (max 120)')
        if (!data.address) errors.push('address is required')
        if (!data.city) errors.push('city is required')
        if (!/^[A-Z]{2}$/.test(data.state)) errors.push('state must be a 2-letter code')
        if (!/^\d{5}(-\d{4})?$/.test(data.zip_code)) errors.push('zip_code must be 5 digits (optionally +4)')
        if (!isValidTimezone(data.timezone)) errors.push(`timezone is not a valid IANA timezone: ${data.timezone}`)
        if (!Number.isInteger(data.max_members) || data.max_members < 1 || data.max_members > 200)
            errors.push('max_members must be a whole number between 1 and 200')
        const key = storeDedupeKey(data.name, data.zip_code)
        const duplicate = errors.length === 0 && (existingKeys.has(key) || seen.has(key))
        if (duplicate) errors.push('duplicate store (same name + zip already exists or appears earlier in this file)')
        seen.add(key)
        return { line: i + 2, data: errors.length ? null : data, errors, duplicate }
    })
    return { results }
}

// ----------------------------------------------------------------- staff ---
export type StaffImportRow = {
    name: string; email: string; role: string; store_name: string; phone: string
}
export const STAFF_TEMPLATE =
    'name,email,role,store_name,phone\r\n' +
    '"Jane Doe","jane@example.com","Staff","Downtown Store",""\r\n'

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
export const normalizeEmail = (email: string) => email.trim().toLowerCase()

/**
 * Validate staff rows. Imported staff are invited by email to set their own
 * password (no passwords in CSV). `existingEmails` covers current users and
 * pending invites; `storeNames` are the company's store names (lowercased).
 * Role ceiling: the actor may only import roles strictly below their own.
 */
export function validateStaffRows(
    rows: string[][], existingEmails: Set<string>, storeNames: Set<string>, actor: Actor,
): { results: RowResult<StaffImportRow>[]; headerError?: string } {
    if (rows.length === 0) return { results: [], headerError: 'CSV is empty' }
    const idx = headerIndex(rows[0], ['name', 'email'])
    if (typeof idx === 'string') return { results: [], headerError: idx }
    const seen = new Set<string>()
    const results = rows.slice(1, MAX_IMPORT_ROWS + 1).map((row, i) => {
        const errors: string[] = []
        const rawRole = get(row, idx, 'role') || 'Staff'
        const role = rawRole.charAt(0).toUpperCase() + rawRole.slice(1).toLowerCase()
        const data: StaffImportRow = {
            name: get(row, idx, 'name'),
            email: normalizeEmail(get(row, idx, 'email')),
            role,
            store_name: get(row, idx, 'store_name'),
            phone: get(row, idx, 'phone'),
        }
        if (!data.name) errors.push('name is required')
        if (!EMAIL_RE.test(data.email)) errors.push('email is not a valid email address')
        if (!['Staff', 'Manager', 'Admin', 'SuperAdmin'].includes(role)) errors.push(`unknown role: ${rawRole}`)
        else if (!canAssignRole(actor, role)) errors.push(`you cannot invite a user with role ${role}`)
        if (data.store_name && !storeNames.has(data.store_name.toLowerCase()))
            errors.push(`store_name does not match a store in your company: ${data.store_name}`)
        const duplicate = EMAIL_RE.test(data.email) && (existingEmails.has(data.email) || seen.has(data.email))
        if (duplicate) errors.push('duplicate email (already a user, already invited, or earlier in this file)')
        seen.add(data.email)
        return { line: i + 2, data: errors.length ? null : data, errors, duplicate }
    })
    return { results }
}
