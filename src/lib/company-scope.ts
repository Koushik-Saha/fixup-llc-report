// Shared tenant-isolation helpers. SuperAdmin is the only cross-company role.
export type Actor = { id?: string; role?: string; companyId?: string | null }

export function isSuperAdmin(actor: Actor | null | undefined): boolean {
    return actor?.role === 'SuperAdmin'
}

/** True if actor may access a resource belonging to companyId. */
export function canAccessCompany(actor: Actor | null | undefined, companyId: string | null | undefined): boolean {
    if (!actor?.role) return false
    if (isSuperAdmin(actor)) return true
    return !!actor.companyId && !!companyId && actor.companyId === companyId
}

/** Prisma where-fragment scoping to actor's company ({} for SuperAdmin). */
export function companyWhere(actor: Actor | null | undefined): { company_id?: string } {
    if (isSuperAdmin(actor)) return {}
    return { company_id: actor?.companyId ?? '__no_company__' }
}

const ROLE_RANK: Record<string, number> = { Staff: 1, Manager: 2, Admin: 3, SuperAdmin: 4 }
export function roleRank(role: string | null | undefined): number {
    return ROLE_RANK[role || ''] || 0
}
/** Actor may only create/promote to roles strictly below their own (SuperAdmin: any). */
export function canAssignRole(actor: Actor | null | undefined, targetRole: string): boolean {
    if (isSuperAdmin(actor)) return true
    return roleRank(targetRole) < roleRank(actor?.role)
}

export function maskTaxId(taxId: string | null | undefined): string | null {
    if (!taxId) return null
    const digits = taxId.replace(/\D/g, '')
    return digits.length >= 4 ? `***-**-${digits.slice(-4)}` : '***'
}
/** Store only last 4 digits, never the full SSN/EIN. */
export function normalizeTaxId(taxId: string | null | undefined): string | null {
    if (!taxId) return null
    const digits = taxId.replace(/\D/g, '')
    if (!digits) return null
    return digits.slice(-4)
}

export function csvCell(value: unknown): string {
    let s = value === null || value === undefined ? '' : String(value)
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s
    return `"${s.replace(/"/g, '""')}"`
}

export type ScopedTarget = { id?: string | null; role?: string | null; company_id?: string | null; companyId?: string | null; status?: string | null }

/** Extract actor from a NextAuth session (session.user.{id,role,companyId}). */
export function sessionActor(session: any): Actor | null {
    const u = session?.user ?? session
    if (!u?.id || !u?.role || !u?.companyId) return null
    return { id: u.id, role: u.role, companyId: u.companyId }
}

/** Strict same-company check, no SuperAdmin exception (impersonation). */
export function sameCompany(actor: Actor | null | undefined, companyId: string | null | undefined): boolean {
    return !!actor?.companyId && !!companyId && actor.companyId === companyId
}

/** requireCompanyScope: true iff actor may touch a resource of this company. */
export function requireCompanyScope(actor: Actor | null | undefined, resource: ScopedTarget | string | null | undefined): boolean {
    const cid = typeof resource === 'string' ? resource : (resource?.company_id ?? resource?.companyId)
    return canAccessCompany(actor, cid)
}

/** Manager: Staff only. Admin: never SuperAdmin. SuperAdmin: any (company rule applies). */
export function canModifyUser(actor: Actor | null | undefined, target: ScopedTarget | null | undefined): boolean {
    if (!actor?.role || !target || !requireCompanyScope(actor, target)) return false
    if (isSuperAdmin(actor)) return true
    if (actor.role === 'Admin') return target.role !== 'SuperAdmin'
    if (actor.role === 'Manager') return target.role === 'Staff'
    return false
}
export function canResetPassword(actor: Actor | null | undefined, target: ScopedTarget | null | undefined): boolean {
    // Managers never reset passwords (audit P0-3); Admin not SuperAdmin's.
    if (actor?.role !== 'Admin' && actor?.role !== 'SuperAdmin') return false
    return canModifyUser(actor, target)
}
export function canSetBaseSalary(actor: Actor | null | undefined, target: ScopedTarget | null | undefined): boolean {
    if (actor?.role !== 'Admin' && actor?.role !== 'SuperAdmin') return false
    return canModifyUser(actor, target)
}

/** Impersonation: Admin/SuperAdmin, strictly same company, never Admin/SuperAdmin/self, active only. */
export function canImpersonate(actor: Actor | null | undefined, target: ScopedTarget | null | undefined): boolean {
    if (!actor || !target) return false
    if (actor.role !== 'Admin' && actor.role !== 'SuperAdmin') return false
    if (!sameCompany(actor, target.company_id ?? target.companyId)) return false
    if (target.role === 'Admin' || target.role === 'SuperAdmin') return false
    if (target.status && target.status !== 'Active') return false
    if (actor.id && target.id && actor.id === target.id) return false
    return true
}

const SENSITIVE_KEYS = new Set(['password','password_hash','tax_id','totp_secret','backup_codes','reset_token','reset_token_expiry'])
/** Deep-copy with sensitive fields removed, for SystemLog details. */
export function sanitizeForLog<T>(value: T): T {
    if (Array.isArray(value)) return value.map(v => sanitizeForLog(v)) as T
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {}
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
            if (!SENSITIVE_KEYS.has(k)) out[k] = sanitizeForLog(v)
        }
        return out as T
    }
    return value
}
export function isMaskedTaxId(value: unknown): boolean {
    return typeof value === 'string' && value.includes('*')
}
