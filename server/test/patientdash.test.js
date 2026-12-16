// Patient dashboard: overview, calendar file, correction/closure requests and how admins resolve them.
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
  const text = await r.text()
  return { status: r.status, text, body: (() => { try { return JSON.parse(text) } catch { return null } })(), headers: r.headers }
}
const login = async (e) => (await call('POST', '/auth/login', { email: e, password: 'Demo@1234' })).body.token
let passed = 0
const t = (n) => { passed++; console.log('  ok -', n) }
try {
  const patient = await login('patient@carebridge.test'), doctor = await login('doctor@carebridge.test'), admin = await login('admin@carebridge.test')

  // ---- overview ----
  assert.equal((await call('GET', '/patient/overview')).status, 401)
  assert.equal((await call('GET', '/patient/overview', null, doctor)).status, 403)
  let ov = (await call('GET', '/patient/overview', null, patient)).body
  assert.equal(ov.next, null); assert.deepEqual(ov.due, { invoices: 0, amount: 0 })
  const doctors = (await call('GET', '/doctors')).body
  const doc = doctors[0]
  const day = (() => { const x = new Date(); x.setUTCDate(x.getUTCDate() + ((8 - x.getUTCDay()) % 7 || 7)); return x.toISOString().slice(0, 10) })()
  const slots = (await call('GET', `/doctors/${doc.id}/slots?date=${day}`)).body
  const time = (slots.slots ?? slots).find((s) => s.available !== false)?.time ?? (slots.slots ?? slots)[0]
  const booked = await call('POST', '/appointments', { doctorId: doc.id, date: day, time, reason: 'check' }, patient)
  assert.equal(booked.status, 201)
  ov = (await call('GET', '/patient/overview', null, patient)).body
  assert.equal(ov.next.id, booked.body.id); assert.equal(ov.next.doctor_name, booked.body.doctor_name)
  t('overview is patient-only and shows the next appointment')

  // ---- calendar file ----
  assert.equal((await call('GET', `/appointments/${booked.body.id}/calendar.ics`)).status, 401)
  const other = await call('POST', '/auth/register', { name: 'Other Pat', email: 'op@x.test', password: 'Passw0rd99', consent: true })
  assert.equal((await call('GET', `/appointments/${booked.body.id}/calendar.ics`, null, other.body.token)).status, 404)
  const ics = await call('GET', `/appointments/${booked.body.id}/calendar.ics`, null, patient)
  assert.equal(ics.status, 200); assert.match(ics.headers.get('content-type'), /text\/calendar/)
  assert.match(ics.text, /^BEGIN:VCALENDAR\r\n/); assert.match(ics.text, /DTSTART:\d{8}T\d{6}Z/); assert.match(ics.text, /END:VCALENDAR\r\n$/)
  const [h, m] = time.split(':').map(Number)
  const utc = new Date(Date.parse(`${day}T${time}:00Z`) - 330 * 60000)
  assert.ok(ics.text.includes('DTSTART:' + utc.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')), `IST ${h}:${m} converted to UTC`)
  t('calendar file is valid, converts clinic time to UTC, and is only available to the appointment\'s own people')

  // ---- requests ----
  assert.equal((await call('POST', '/patient/requests', { kind: 'selling', detail: 'hello there' }, patient)).status, 400)
  assert.equal((await call('POST', '/patient/requests', { kind: 'correction', detail: 'x' }, patient)).status, 400)
  const rq = await call('POST', '/patient/requests', { kind: 'correction', detail: 'My phone number is wrong' }, patient)
  assert.equal(rq.status, 201)
  assert.equal((await call('POST', '/patient/requests', { kind: 'correction', detail: 'second one please' }, patient)).status, 409)
  assert.equal((await call('GET', '/patient/requests', null, patient)).body.length, 1)
  assert.equal((await call('GET', '/patient/requests', null, other.body.token)).body.length, 0)
  assert.ok((await query(`SELECT 1 FROM notifications n JOIN users u ON u.id=n.user_id WHERE u.role='admin' AND n.type='request'`)).length)
  t('requests are validated, one open per kind, private to the patient, and the clinic is notified')

  // ---- admin resolves ----
  assert.equal((await call('GET', '/admin/requests', null, patient)).status, 403)
  const list = (await call('GET', '/admin/requests?status=open', null, admin)).body
  assert.equal(list.length, 1); assert.equal(list[0].patient_email, 'patient@carebridge.test')
  assert.equal((await call('POST', `/admin/requests/${list[0].id}/resolve`, { decision: 'declined' }, admin)).status, 400)  // reason needed
  assert.equal((await call('POST', `/admin/requests/${list[0].id}/resolve`, { decision: 'done', note: 'Updated' }, admin)).status, 200)
  assert.equal((await call('POST', `/admin/requests/${list[0].id}/resolve`, { decision: 'done' }, admin)).status, 409)
  assert.equal((await call('GET', '/patient/requests', null, patient)).body[0].status, 'done')
  assert.equal((await call('GET', '/patient/overview', null, patient)).status, 200)   // a handled correction does not touch the account
  t('admin resolves requests (decline needs a reason); handled requests cannot be handled twice')

  // closure deactivates sign-in but keeps the records
  const cl = await call('POST', '/patient/requests', { kind: 'closure', detail: 'I am moving abroad' }, patient)
  const apptsBefore = (await query('SELECT count(*)::int AS n FROM appointments'))[0].n
  assert.equal((await call('POST', `/admin/requests/${cl.body.id}/resolve`, { decision: 'done', note: 'Closed' }, admin)).status, 200)
  assert.equal((await call('GET', '/patient/overview', null, patient)).status, 401)
  assert.equal((await call('POST', '/auth/login', { email: 'patient@carebridge.test', password: 'Demo@1234' })).status, 403)
  assert.equal((await query('SELECT count(*)::int AS n FROM appointments'))[0].n, apptsBefore)
  assert.equal((await query(`SELECT active FROM users WHERE email='patient@carebridge.test'`))[0].active, false)
  t('a closure request deactivates sign-in at once and keeps the medical and billing records')
  console.log(`\n${passed} checks passed`)
} catch (e) { console.error('FAILED:', e); process.exitCode = 1 } finally { server.close(); process.exit(process.exitCode ?? 0) }
