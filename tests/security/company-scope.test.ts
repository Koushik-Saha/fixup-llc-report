import assert from 'node:assert'
import { canAccessCompany, canAssignRole, maskTaxId, normalizeTaxId, csvCell, canImpersonate, canModifyUser, canResetPassword, canSetBaseSalary, sameCompany, requireCompanyScope, sanitizeForLog, sessionActor } from '../../src/lib/company-scope'
import { rateLimit } from '../../src/lib/rate-limit'
// two-company isolation
assert.equal(canAccessCompany({role:'Admin',companyId:'A'},'B'), false)
assert.equal(canAccessCompany({role:'Admin',companyId:'A'},'A'), true)
assert.equal(canAccessCompany({role:'Manager',companyId:'A'},'B'), false)
assert.equal(canAccessCompany({role:'SuperAdmin',companyId:'A'},'B'), true)
assert.equal(canAccessCompany({role:'Admin',companyId:null},'A'), false)
// role ceiling
assert.equal(canAssignRole({role:'Admin'},'SuperAdmin'), false)
assert.equal(canAssignRole({role:'Admin'},'Admin'), false)
assert.equal(canAssignRole({role:'Admin'},'Manager'), true)
assert.equal(canAssignRole({role:'SuperAdmin'},'SuperAdmin'), true)
// tax id
assert.equal(maskTaxId('123-45-6789'),'***-**-6789')
assert.equal(normalizeTaxId('123-45-6789'),'6789')
// csv injection
assert.equal(csvCell('=2+2'),`"'=2+2"`)
assert.equal(csvCell('a"b'),'"a""b"')
// rate limit
assert.equal(rateLimit('t',2,60000),true); assert.equal(rateLimit('t',2,60000),true); assert.equal(rateLimit('t',2,60000),false)

// --- two-company scenarios (A = actor company, B = other tenant) ---
const adminA = { id: 'adminA', role: 'Admin', companyId: 'A' }
const managerA = { id: 'mgrA', role: 'Manager', companyId: 'A' }
const superA = { id: 'superA', role: 'SuperAdmin', companyId: 'A' }
const staffA = { id: 'staffA', role: 'Staff', company_id: 'A', status: 'Active' }
const staffB = { id: 'staffB', role: 'Staff', company_id: 'B', status: 'Active' }
const adminB = { id: 'adminB', role: 'Admin', company_id: 'B', status: 'Active' }
const superTargetA = { id: 'super2', role: 'SuperAdmin', company_id: 'A', status: 'Active' }

// impersonation: same-company Staff/Manager ok; cross-tenant, Admin/SuperAdmin, self, inactive denied
assert.equal(canImpersonate(adminA, staffA), true)
assert.equal(canImpersonate(adminA, { ...staffA, id: 'mgrA2', role: 'Manager' }), true)
assert.equal(canImpersonate(adminA, staffB), false)
assert.equal(canImpersonate(superA, staffB), false) // strict same-company even for SuperAdmin
assert.equal(canImpersonate(adminA, { ...staffA, id: 'adminA2', role: 'Admin' }), false)
assert.equal(canImpersonate(adminA, superTargetA), false)
assert.equal(canImpersonate(adminA, { ...staffA, id: 'adminA' }), false)
assert.equal(canImpersonate(adminA, { ...staffA, status: 'Inactive' }), false)
assert.equal(canImpersonate(managerA, staffA), false)

// modify / password / salary ceilings
assert.equal(canModifyUser(adminA, staffB), false)
assert.equal(canModifyUser(adminA, adminB), false)
assert.equal(canModifyUser(adminA, superTargetA), false)
assert.equal(canModifyUser(managerA, staffA), true)
assert.equal(canModifyUser(managerA, { ...staffA, id: 'm2', role: 'Manager' }), false)
assert.equal(canModifyUser(managerA, staffB), false)
assert.equal(canResetPassword(managerA, staffA), false)
assert.equal(canResetPassword(adminA, staffA), true)
assert.equal(canResetPassword(adminA, superTargetA), false)
assert.equal(canSetBaseSalary(managerA, staffA), false)
assert.equal(canSetBaseSalary(adminA, staffA), true)
assert.equal(canSetBaseSalary(adminA, staffB), false)

// scope helpers
assert.equal(sameCompany(adminA, 'A'), true)
assert.equal(sameCompany(superA, 'B'), false)
assert.equal(requireCompanyScope(adminA, staffB), false)
assert.equal(requireCompanyScope(superA, staffB), true) // SuperAdmin cross-company where route allows it
assert.deepEqual(sessionActor({ user: { id: 'x', role: 'Admin', companyId: 'A' } }), { id: 'x', role: 'Admin', companyId: 'A' })
assert.equal(sessionActor({ user: { id: 'x', role: 'Admin' } }), null)
assert.equal(sessionActor(null), null)

// log sanitisation: no password_hash / tax_id / secrets, nested too
assert.deepEqual(
  sanitizeForLog({ name: 'n', password_hash: 'h', tax_id: '123-45-6789', nested: { totp_secret: 's', ok: 1 }, list: [{ backup_codes: 'b', v: 2 }] }),
  { name: 'n', nested: { ok: 1 }, list: [{ v: 2 }] }
)

// csv formula injection: all trigger prefixes
for (const c of ['=1+1', '+1', '-1', '@SUM(A1)', '\t=1', '\r=1']) {
  assert.ok(csvCell(c).startsWith("\"'"), `csvCell should neutralise ${JSON.stringify(c)}`)
}
assert.equal(csvCell('normal'), '"normal"')
assert.equal(maskTaxId(null), null)

console.log('security tests passed')
