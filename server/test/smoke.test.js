// End-to-end API smoke test against an in-memory database.
import './setup.js'
import assert from 'node:assert/strict'
import { createApp } from '../src/app.js'
import { seed } from '../src/seed.js'

await seed()
const server = createApp().listen(0)
const base = `http://localhost:${server.address().port}/api`

async function call(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, body: await res.json().catch(() => null) }
}
const login = async (email) => (await call('POST', '/auth/login', { email, password: 'Demo@1234' })).body.token

// next Monday (doctors work Mon-Sat)
function nextMonday() {
  const d = new Date(); d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7))
  return d.toISOString().slice(0, 10)
}
let passed = 0
const t = (name, ok) => { passed++; console.log('  ok -', name); return ok }

try {
  // Auth
  assert.equal((await call('POST', '/auth/login', { email: 'patient@carebridge.test', password: 'wrong' })).status, 401)
  t('bad password rejected')
  assert.equal((await call('POST', '/auth/register', { name: 'X', email: 'bad', password: 'longenough' })).status, 400)
  t('register validates email')
  const reg = await call('POST', '/auth/register', { name: 'New Pat', email: 'new@x.test', password: 'password1' })
  assert.equal(reg.status, 201); assert.equal(reg.body.user.role, 'patient')
  assert.equal((await call('POST', '/auth/register', { name: 'New Pat', email: 'NEW@x.test', password: 'password1' })).status, 409)
  t('register creates patient, duplicate email rejected')

  const patient = await login('patient@carebridge.test')
  const doctor = await login('doctor@carebridge.test')
  const admin = await login('admin@carebridge.test')

  // RBAC
  assert.equal((await call('GET', '/admin/stats')).status, 401)
  assert.equal((await call('GET', '/admin/stats', null, patient)).status, 403)
  assert.equal((await call('GET', '/doctor/stats', null, patient)).status, 403)
  assert.equal((await call('GET', '/admin/stats', null, doctor)).status, 403)
  assert.equal((await call('GET', '/admin/stats', null, admin)).status, 200)
  t('role-based access control')

  // Public catalogue
  const deps = (await call('GET', '/departments')).body
  assert.equal(deps.length, 5)
  const docs = (await call('GET', '/doctors')).body
  assert.equal(docs.length, 5)
  const doc = docs.find((d) => d.name === 'Dr. Asha Verma')
  t('departments and doctors listed')

  // Slots + booking
  const date = nextMonday()
  const slots = (await call('GET', `/doctors/${doc.id}/slots?date=${date}`)).body
  assert.equal(slots.length, 16); assert.ok(slots.every((s) => s.available))
  const sunday = new Date(date + 'T00:00:00Z'); sunday.setUTCDate(sunday.getUTCDate() - 1)
  assert.deepEqual((await call('GET', `/doctors/${doc.id}/slots?date=${sunday.toISOString().slice(0, 10)}`)).body, [])
  t('slots generated from schedule; no slots on day off')

  const book = await call('POST', '/appointments', { doctorId: doc.id, date, time: '10:00', reason: 'Checkup' }, patient)
  assert.equal(book.status, 201); assert.equal(book.body.status, 'pending'); assert.match(book.body.code, /^APT-/)
  t('patient books appointment')

  // Double booking
  const dup = await call('POST', '/appointments', { doctorId: doc.id, date, time: '10:00' }, reg.body.token)
  assert.equal(dup.status, 409)
  // Concurrent race for the same slot: exactly one wins
  const race = await Promise.all([
    call('POST', '/appointments', { doctorId: doc.id, date, time: '11:00' }, patient),
    call('POST', '/appointments', { doctorId: doc.id, date, time: '11:00' }, reg.body.token),
  ])
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 409])
  t('double booking prevented (sequential and concurrent)')

  assert.equal((await call('POST', '/appointments', { doctorId: doc.id, date: '2020-01-06', time: '10:00' }, patient)).status, 400)
  assert.equal((await call('POST', '/appointments', { doctorId: doc.id, date, time: '03:00' }, patient)).status, 400)
  t('past date and out-of-hours rejected')

  // Visibility
  const mine = (await call('GET', '/appointments/mine', null, patient)).body
  assert.equal(mine.length, 2)
  assert.equal((await call('PATCH', `/appointments/${book.body.id}/cancel`, null, reg.body.token)).status, 404)
  t("patients cannot touch others' appointments")

  // Doctor flow
  const dAppts = (await call('GET', `/doctor/appointments?date=${date}`, null, doctor)).body
  assert.ok(dAppts.some((a) => a.id === book.body.id))
  const other = await login('rohan@carebridge.test')
  assert.equal((await call('PATCH', `/appointments/${book.body.id}/status`, { status: 'confirmed' }, other)).status, 404)
  assert.equal((await call('PATCH', `/appointments/${book.body.id}/status`, { status: 'completed' }, doctor)).status, 409)
  for (const s of ['confirmed', 'checked-in'])
    assert.equal((await call('PATCH', `/appointments/${book.body.id}/status`, { status: s }, doctor)).body.status, s)
  // Completion only happens by finalizing the consultation (Phase 2), never by a bare status change.
  assert.equal((await call('PATCH', `/appointments/${book.body.id}/status`, { status: 'completed' }, doctor)).status, 409)
  t('doctor status workflow enforced; other doctors blocked')

  // Reschedule + cancel frees slot
  const second = race.find((r) => r.status === 201).body
  const owner = second.patient_id === (await call('GET', '/auth/me', null, patient)).body.user.id ? patient : reg.body.token
  assert.equal((await call('PATCH', `/appointments/${second.id}/reschedule`, { date, time: '10:00' }, owner)).status, 409)
  assert.equal((await call('PATCH', `/appointments/${second.id}/reschedule`, { date, time: '12:00' }, owner)).body.start_time, '12:00')
  assert.equal((await call('PATCH', `/appointments/${second.id}/cancel`, null, owner)).body.status, 'cancelled')
  const after = (await call('GET', `/doctors/${doc.id}/slots?date=${date}`)).body
  assert.ok(after.find((s) => s.time === '12:00').available)
  t('reschedule and cancel free the slot')

  // Admin
  const dep = await call('POST', '/admin/departments', { name: 'Neurology', description: 'Brain' }, admin)
  assert.equal(dep.status, 201)
  assert.equal((await call('POST', '/admin/departments', { name: 'Neurology' }, admin)).status, 409)
  const nd = await call('POST', '/admin/doctors', { name: 'Dr. New', email: 'newdoc@x.test', password: 'password1', department_id: dep.body.id, fee: 500 }, admin)
  assert.equal(nd.status, 201)
  assert.equal((await call('DELETE', `/admin/departments/${dep.body.id}`, null, admin)).status, 409)
  assert.equal((await call('GET', `/doctors/${nd.body.id}/slots?date=${date}`)).body.length, 8)
  const newDocToken = await call('POST', '/auth/login', { email: 'newdoc@x.test', password: 'password1' })
  assert.equal(newDocToken.body.user.role, 'doctor')
  const stats = (await call('GET', '/admin/stats', null, admin)).body
  assert.equal(stats.doctors, 6); assert.equal(stats.month_revenue >= 0, true)
  t('admin manages departments and doctors; stats work')

  console.log(`\n${passed} checks passed`)
} catch (e) {
  console.error('\nFAILED:', e)
  process.exitCode = 1
} finally {
  server.close()
  setTimeout(() => process.exit(process.exitCode ?? 0), 100)
}
