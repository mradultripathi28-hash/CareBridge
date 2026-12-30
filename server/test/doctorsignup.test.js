// Doctor self sign-up: hidden until approved, editable until then, and never able to publish themselves.
import './setup.js'
import assert from 'node:assert/strict'
delete process.env.REDIS_URL
const { createApp } = await import('../src/app.js')
const { seed } = await import('../src/seed.js')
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
try {
  const admin = await login('admin@carebridge.test'), patient = await login('patient@carebridge.test')
  const dep = (await call('GET', '/departments')).body[0].id
  const form = { name: 'Meera Shah', email: 'meera@example.test', phone: '9876501234', password: 'Signup@123', consent: true, department_id: dep,
    speciality: 'Cardiologist', qualification: 'MBBS, MD', registration_number: 'TEST-0001', registration_council: 'Test Council', experience_years: 8, fee: 700, bio: 'Hello' }

  for (const bad of [{ registration_number: '' }, { fee: '' }, { fee: -1 }, { department_id: 999999 }, { consent: false }, { password: 'short' }, { phone: 'x' }])
    assert.equal((await call('POST', '/auth/register-doctor', { ...form, ...bad })).status, 400, JSON.stringify(bad))
  t('sign-up rejects missing or invalid details')

  const made = await call('POST', '/auth/register-doctor', { ...form, role: 'admin', approval: 'approved', active: true })
  assert.equal(made.status, 201); assert.equal(made.body.user.role, 'doctor'); assert.equal(made.body.user.name, 'Dr. Meera Shah')
  const me = made.body.token
  assert.equal((await call('POST', '/auth/register-doctor', form)).status, 409)
  const listing = (await call('GET', '/doctor/listing', null, me)).body
  assert.equal(listing.approval, 'pending'); assert.equal(listing.active, false)
  t('a sign-up creates a pending doctor account, whatever extra fields are sent')

  const id = (await call('GET', '/admin/doctors', null, admin)).body.find((d) => d.email === form.email).id
  const listed = async () => (await call('GET', '/doctors')).body.some((d) => d.id === id)
  assert.equal(await listed(), false)
  assert.equal((await call('GET', `/doctors/${id}`)).status, 404)
  const day = new Date(Date.now() + 7 * 864e5); while ([0, 6].includes(day.getUTCDay())) day.setUTCDate(day.getUTCDate() + 1)
  const booking = { doctorId: id, date: day.toISOString().slice(0, 10), time: '10:00', reason: 'x' }
  assert.ok((await call('POST', '/appointments', booking, patient)).status >= 400)
  assert.equal((await call('GET', '/admin/attention', null, admin)).body.doctors_waiting, 1)
  t('a pending doctor is not listed or bookable, and the admin is told one is waiting')

  assert.equal((await call('POST', `/admin/doctors/${id}/review`, { decision: 'approve' }, me)).status, 403)
  await call('PUT', `/admin/doctors/${id}`, { name: 'Dr. Meera Shah', department_id: dep, fee: 700, active: true }, admin)
  assert.equal(await listed(), false)
  t('neither the doctor nor an ordinary edit can publish an unapproved listing')

  assert.equal((await call('POST', `/admin/doctors/${id}/review`, { decision: 'reject' }, admin)).status, 400)
  assert.equal((await call('POST', `/admin/doctors/${id}/review`, { decision: 'reject', note: 'Number not found.' }, admin)).status, 200)
  assert.equal((await call('GET', '/doctor/listing', null, me)).body.review_note, 'Number not found.')
  const fixed = await call('PUT', '/doctor/listing', { ...form, registration_number: 'TEST-0002' }, me)
  assert.equal(fixed.status, 200); assert.equal(fixed.body.approval, 'pending'); assert.equal(fixed.body.review_note, '')
  t('a rejected doctor sees the reason, corrects it and resubmits')

  assert.equal((await call('POST', `/admin/doctors/${id}/review`, { decision: 'approve' }, admin)).status, 200)
  assert.equal(await listed(), true)
  assert.equal((await call('POST', '/appointments', booking, patient)).status, 201)
  assert.equal((await call('POST', `/admin/doctors/${id}/review`, { decision: 'approve' }, admin)).status, 409)
  assert.equal((await call('PUT', '/doctor/listing', { ...form, fee: 1 }, me)).status, 409)
  t('once approved the doctor is listed and bookable, and fee and registration are locked')

  console.log(`\n${passed} checks passed`)
} catch (e) { console.error('FAILED:', e); process.exitCode = 1 } finally { server.close(); process.exit(process.exitCode ?? 0) }
