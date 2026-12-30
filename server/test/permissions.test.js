// Route-by-route permission check, derived from the route source files so a new route cannot slip in unchecked:
//  - every route must declare auth(...) (inline or router-wide) or be on the explicit PUBLIC list below
//  - for each protected route, every role is exercised: not allowed -> 403 (anonymous -> 401), allowed -> never 401/403
import './setup.js'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
delete process.env.REDIS_URL
process.env.PAY_RATE_MAX = '1000'
const { createApp } = await import('../src/app.js')
const { seed } = await import('../src/seed.js')
await seed()

// ---- routes that are public ON PURPOSE (each is protected by something else or is harmless) ----
const PUBLIC = new Set([
  'POST /api/auth/register', 'POST /api/auth/register-doctor', 'POST /api/auth/login', 'POST /api/auth/mfa/login', 'POST /api/auth/forgot-password', 'POST /api/auth/reset-password', // rate-limited, same replies for unknown users
  'POST /api/assistant',                                                                                                  // rule-based, rate-limited, no data access
  'GET /api/departments', 'GET /api/doctors', 'GET /api/doctors/:id', 'GET /api/doctors/:id/slots',                      // public directory
  'POST /api/webhooks/razorpay', 'POST /api/webhooks/resend',                                                             // HMAC signature on the raw body
  'ALL /api/internal/drain',                                                                                              // CRON_SECRET bearer
])

// Allowed roles that may still get 403 because access also depends on a relationship (e.g. a doctor must have treated the patient).
const RELATIONSHIP_403 = new Set(['GET /api/records/patient/:patientId'])

// ---- read the code: mounts, then each route's declared roles ----
const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')
const appSrc = src('app.js')
const files = Object.fromEntries([...appSrc.matchAll(/import (\w+) from '\.\/routes\/(\w+)\.js'/g)].map((m) => [m[1], m[2]]))
const mounts = [...appSrc.matchAll(/app\.use\('(\/api[^']*)', (\w+)\)/g)].map((m) => ({ prefix: m[1], file: files[m[2]] })).filter((m) => m.file)
const roleList = (args) => [...args.matchAll(/'(\w+)'/g)].map((m) => m[1])
const routes = []
for (const { prefix, file } of mounts) {
  const code = src(`routes/${file}.js`)
  const wide = code.match(/^r\.use\(auth\(([^)]*)\)\)/m)
  for (const m of code.matchAll(/^r\.(get|post|put|patch|delete|all)\(\s*'([^']*)'(.*)$/gm)) {
    const inline = m[3].match(/\bauth\(([^)]*)\)/)
    const a = inline ?? wide
    const full = (prefix + (m[2] === '/' ? '' : m[2])) || '/'
    routes.push({ method: m[1].toUpperCase(), path: full, protected: Boolean(a), roles: a ? roleList(a[1]) : [], file })
  }
}
assert.ok(routes.length > 80, `parsed ${routes.length} routes`)

const server = createApp().listen(0)
const base = `http://localhost:${server.address().port}`
const login = async (email) => (await (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Demo@1234' }) })).json()).token
const tokens = { patient: await login('patient@carebridge.test'), doctor: await login('doctor@carebridge.test'), admin: await login('admin@carebridge.test'), lab: await login('lab@carebridge.test'), pharmacist: await login('pharmacy@carebridge.test'), receptionist: await login('reception@carebridge.test') }
const hit = async (r, token) => {
  const url = base + r.path.replace(/:\w+/g, '999999')
  const method = r.method === 'ALL' ? 'GET' : r.method
  const res = await fetch(url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: ['POST', 'PUT', 'PATCH'].includes(method) ? '{}' : undefined })
  await res.arrayBuffer()
  return res.status
}

const problems = []
let checks = 0
try {
  for (const r of routes) {
    const label = `${r.method} ${r.path}`
    if (!r.protected) {
      if (!PUBLIC.has(label)) problems.push(`${label} (${r.file}.js) has no auth() and is not on the PUBLIC list`)
      continue
    }
    const anon = await hit(r, null); checks++
    if (anon !== 401) problems.push(`${label}: anonymous got ${anon}, expected 401`)
    for (const [role, token] of Object.entries(tokens)) {
      const allowed = r.roles.length === 0 || r.roles.includes(role)
      const status = await hit(r, token); checks++
      if (!allowed && status !== 403) problems.push(`${label}: ${role} got ${status}, expected 403`)
      if (allowed && (status === 401 || (status === 403 && !RELATIONSHIP_403.has(label)))) problems.push(`${label}: ${role} should be allowed but got ${status}`)
      if (status >= 500) problems.push(`${label}: ${role} caused a server error (${status}) with empty input`)
    }
  }
  const stale = [...PUBLIC].filter((p) => !routes.some((r) => `${r.method} ${r.path}` === p))
  for (const p of stale) problems.push(`PUBLIC list names a route that no longer exists: ${p}`)
  if (problems.length) { console.error('PERMISSION PROBLEMS:\n - ' + problems.join('\n - ')); process.exitCode = 1 }
  else console.log(`  ok - ${routes.length} routes (${routes.filter((r) => r.protected).length} protected, ${PUBLIC.size} deliberately public); ${checks} role checks\n\n1 checks passed`)
} catch (e) { console.error('FAILED:', e); process.exitCode = 1 } finally { server.close(); process.exit(process.exitCode ?? 0) }
