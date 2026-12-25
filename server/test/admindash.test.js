// Admin dashboard: attention counts, richer patient list, blocking/reactivating patient accounts.
import './setup.js'
import assert from 'node:assert/strict'
delete process.env.REDIS_URL
const { createApp } = await import('../src/app.js')
const { seed } = await import('../src/seed.js')
const { query } = await import('../src/db.js')
await seed()
const server = createApp().listen(0)
const base = `http://localhost:${server.address().port}/api`
async function call(m, p, b, tk) {
  const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: b ? JSON.stringify(b) : undefined })
  return { status: r.status, body: await r.json().catch(() => null) }
}
const login = async (e) => (await call('POST', '/auth/login', { email: e, password: 'Demo@1234' })).body.token
let passed = 0
const t = (n) => { passed++; console.log('  ok -', n) }
const addDays = (n) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
try {
  const admin = await login('admin@carebridge.test'), patient = await login('patient@carebridge.test'), doctor = await login('doctor@carebridge.test'), pharm = await login('pharmacy@carebridge.test')
  const me = (await query(`SELECT d.id FROM doctors d JOIN users u ON u.id=d.user_id WHERE u.email='doctor@carebridge.test'`))[0].id

  // ---- attention ----
  for (const tk of [patient, doctor, pharm]) assert.equal((await call('GET', '/admin/attention', null, tk)).status, 403)
  const zero = (await call('GET', '/admin/attention', null, admin)).body
  assert.equal(zero.requests, 0); assert.equal(zero.appointments_pending, 0); assert.equal(zero.lab_waiting, 0)
  let day, s                                                                                   // first day from +3 with a free slot (not every day is a clinic day)
  for (let i = 3; i < 3+14 && !s; i++) { day = addDays(i); s = (await call('GET', `/doctors/${me}/slots?date=${day}`)).body.find((x) => x.available) }
  const ap = (await call('POST', '/appointments', { doctorId: me, date: day, time: s.time }, patient)).body
  await call('POST', '/lab', { appointmentId: ap.id, testName: 'CBC' }, doctor)
  await call('POST', '/patient/requests', { kind: 'correction', detail: 'Spelling of my name is wrong' }, patient)
  let a = (await call('GET', '/admin/attention', null, admin)).body
  assert.equal(a.appointments_pending, 1); assert.equal(a.lab_waiting, 1); assert.equal(a.requests, 1); assert.equal(a.lab_overdue, 0)
  await query(`UPDATE lab_requests SET created_at = now() - interval '30 hours'`)
  assert.equal((await call('GET', '/admin/attention', null, admin)).body.lab_overdue, 1)
  const q = (await call('GET', '/admin/requests?status=open', null, admin)).body
  await call('POST', `/admin/requests/${q[0].id}/resolve`, { decision: 'done', note: 'Fixed' }, admin)
  assert.equal((await call('GET', '/admin/attention', null, admin)).body.requests, 0)
  t('attention counts follow reality: pending visits, waiting/overdue lab work, open patient requests')

  // ---- patients ----
  const list = (await call('GET', '/admin/patients', null, admin)).body
  const demo = list.find((p) => p.email === 'patient@carebridge.test')
  assert.equal(demo.active, true); assert.equal(demo.visits, 0); assert.equal(demo.unpaid, 0)
  assert.equal((await call('GET', '/admin/patients?status=weird', null, admin)).status, 400)
  assert.equal((await call('PATCH', `/admin/patients/${demo.id}`, { active: false }, patient)).status, 403)
  assert.equal((await call('PATCH', `/admin/patients/${demo.id}`, { active: 'no' }, admin)).status, 400)
  assert.equal((await call('PATCH', `/admin/patients/${me}`, { active: false }, admin)).status, 404)                     // not a patient id (doctor row id)
  const doctorUser = (await query(`SELECT id FROM users WHERE email='doctor@carebridge.test'`))[0].id
  assert.equal((await call('PATCH', `/admin/patients/${doctorUser}`, { active: false }, admin)).status, 404)             // staff cannot be blocked here
  assert.equal((await call('PATCH', `/admin/patients/${demo.id}`, { active: false }, admin)).status, 200)
  assert.equal((await call('GET', '/patient/overview', null, patient)).status, 401)                                      // signed out at once
  assert.equal((await call('POST', '/auth/login', { email: 'patient@carebridge.test', password: 'Demo@1234' })).status, 403)
  assert.deepEqual((await call('GET', '/admin/patients?status=inactive', null, admin)).body.map((p) => p.email), ['patient@carebridge.test'])
  assert.ok((await call('GET', '/admin/patients?status=active', null, admin)).body.every((p) => p.active))
  assert.equal((await query('SELECT count(*)::int AS n FROM appointments WHERE patient_id=$1', [demo.id]))[0].n, 1)       // records untouched
  assert.equal((await call('PATCH', `/admin/patients/${demo.id}`, { active: true }, admin)).status, 200)
  assert.equal((await call('POST', '/auth/login', { email: 'patient@carebridge.test', password: 'Demo@1234' })).status, 200)
  assert.ok((await query(`SELECT 1 FROM audit_log WHERE action='patient_deactivated'`)).length && (await query(`SELECT 1 FROM audit_log WHERE action='patient_reactivated'`)).length)
  t('admins can block and reactivate patient accounts (not staff), sign-in stops at once, records stay, and it is audited')
  // ---- overview figures ----
  assert.ok([401, 403].includes((await call('GET', '/admin/dashboard', null, patient)).status))
  assert.ok([401, 403].includes((await call('GET', '/admin/dashboard', null, doctor)).status))
  assert.equal((await call('GET', '/admin/dashboard?month=2026-13', null, admin)).status, 400)
  const dash = (await call('GET', `/admin/dashboard?month=${ap.date.slice(0, 7)}&period=month`, null, admin)).body
  assert.equal(dash.monthly.length, 12); assert.equal(dash.cards.patients.series.length, 7)
  assert.equal(dash.cards.patients.recent, 1); assert.equal(dash.cards.patients.change, null)                  // nothing the week before
  assert.equal(dash.calendar[ap.date], 1)
  assert.equal(dash.popular[0].bookings, 1)
  assert.equal(dash.cards.revenue.total, 0)
  t('overview figures: 12 months of outcomes, weekly cards, calendar counts and popular doctors come from real rows')
  console.log(`\n${passed} checks passed`)
} catch (e) { console.error('FAILED:', e); process.exitCode = 1 } finally { server.close(); process.exit(process.exitCode ?? 0) }
