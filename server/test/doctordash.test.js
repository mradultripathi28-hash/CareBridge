// Doctor dashboard: date ranges, own-patient list, follow-ups, time off.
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
  const doctor = await login('doctor@carebridge.test'), patient = await login('patient@carebridge.test'), admin = await login('admin@carebridge.test')
  const me = (await query(`SELECT d.id FROM doctors d JOIN users u ON u.id=d.user_id WHERE u.email='doctor@carebridge.test'`))[0].id
  const free = async (offset) => {      // first available slot on a day this doctor works, from `offset` days ahead
    for (let i = offset; i < offset + 14; i++) {
      const s = (await call('GET', `/doctors/${me}/slots?date=${addDays(i)}`)).body
      const arr = s.slots ?? s
      const ok = arr.find((x) => x.available)
      if (ok) return { date: addDays(i), time: ok.time }
    }
    throw new Error('no free slot')
  }

  // ---- booked visits for the range, patient list ----
  const s1 = await free(2)
  const b1 = await call('POST', '/appointments', { doctorId: me, date: s1.date, time: s1.time, reason: 'range test' }, patient)
  assert.equal(b1.status, 201)
  assert.equal((await call('GET', `/doctor/appointments?from=${s1.date}&to=${s1.date}`, null, doctor)).body.length, 1)
  assert.equal((await call('GET', `/doctor/appointments?from=${s1.date}&to=2099-01-01`, null, doctor)).status, 400)
  assert.equal((await call('GET', `/doctor/appointments?from=${s1.date}`, null, doctor)).status, 400)
  assert.equal((await call('GET', `/doctor/appointments?from=${s1.date}&to=${s1.date}`, null, patient)).status, 403)
  const pts = (await call('GET', '/doctor/patients', null, doctor)).body
  assert.ok(pts.some((p) => p.patient_email === undefined && p.patient_name && p.next_visit === s1.date))
  assert.equal((await call('GET', '/doctor/patients?q=zzzz', null, doctor)).body.length, 0)
  assert.equal((await call('GET', '/doctor/patients?q=' + encodeURIComponent(pts[0].patient_name.slice(0, 3).toLowerCase()), null, doctor)).body.length >= 1, true)
  assert.ok(!JSON.stringify(pts).includes('@'), 'patient list carries no e-mail addresses')
  t('appointment ranges are validated (max 31 days) and the doctor sees only their own patients, searchable by name')

  // ---- follow-ups ----
  await call('PATCH', `/appointments/${b1.body.id}/status`, { status: 'confirmed' }, doctor)
  await call('PATCH', `/appointments/${b1.body.id}/status`, { status: 'checked-in' }, doctor)
  const fu = addDays(10)
  const put = await call('PUT', `/consultations/appointment/${b1.body.id}`, { symptoms: 'cough', diagnosis: 'Bronchitis', notes: 'n', treatment_plan: 'rest', follow_up_date: fu, prescriptions: [] }, doctor)
  assert.equal(put.status, 200, JSON.stringify(put.body))
  assert.equal((await call('POST', `/consultations/appointment/${b1.body.id}/finalize`, {}, doctor)).status, 200)
  let f = (await call('GET', '/doctor/followups', null, doctor)).body
  assert.equal(f.length, 1); assert.equal(f[0].follow_up_date, fu); assert.equal(f[0].overdue, false)
  const s2 = await free(addDaysOffset(fu))
  function addDaysOffset(d) { return Math.round((Date.parse(d) - Date.parse(addDays(0))) / 864e5) }
  const b2 = await call('POST', '/appointments', { doctorId: me, date: s2.date, time: s2.time }, patient)
  assert.equal(b2.status, 201)
  assert.equal((await call('GET', '/doctor/followups', null, doctor)).body.length, 0)    // booked since, so no longer waiting
  t('follow-ups list finalized visits whose follow-up has not been booked yet')

  // ---- time off ----
  assert.equal((await call('GET', '/doctor/time-off', null, patient)).status, 403)
  const day = (await free(20)).date
  assert.equal((await call('POST', '/doctor/time-off', { from: day, to: addDays(1) }, doctor)).status, 400)           // to before from
  assert.equal((await call('POST', '/doctor/time-off', { from: '2020-01-01', to: '2020-01-02' }, doctor)).status, 400) // past
  const off = await call('POST', '/doctor/time-off', { from: s2.date, to: s2.date, reason: 'Conference' }, doctor)
  assert.equal(off.status, 201); assert.equal(off.body.affected.length, 1); assert.equal(off.body.affected[0].id, b2.body.id); assert.equal(off.body.cancelled, 0)
  assert.equal((await call('GET', `/doctors/${me}/slots?date=${s2.date}`)).body.length, 0)
  const blocked = await call('POST', '/appointments', { doctorId: me, date: s2.date, time: s2.time }, (await call('POST', '/auth/register', { name: 'Late P', email: 'late@x.test', password: 'Passw0rd99', consent: true })).body.token)
  assert.equal(blocked.status, 400)
  assert.equal((await call('POST', '/doctor/time-off', { from: s2.date, to: s2.date }, doctor)).status, 409)          // overlap
  assert.equal((await query(`SELECT status FROM appointments WHERE id=$1`, [b2.body.id]))[0].status, 'pending')        // not cancelled unless asked
  assert.equal((await call('DELETE', `/doctor/time-off/${off.body.id}`, null, admin)).status, 403)
  assert.equal((await call('DELETE', `/doctor/time-off/${off.body.id}`, null, doctor)).status, 200)
  assert.ok((await call('GET', `/doctors/${me}/slots?date=${s2.date}`)).body.length > 0)
  t('time off removes bookable slots, rejects overlaps, lists affected appointments and removing it restores slots')

  const off2 = await call('POST', '/doctor/time-off', { from: s2.date, to: s2.date, cancelAffected: true }, doctor)
  assert.equal(off2.status, 201); assert.equal(off2.body.cancelled, 1)
  assert.equal((await query(`SELECT status FROM appointments WHERE id=$1`, [b2.body.id]))[0].status, 'cancelled')
  assert.ok((await query(`SELECT 1 FROM notifications WHERE type='cancel' AND body LIKE '%away%'`)).length)
  t('cancel-affected cancels booked visits in the period and tells the patients')
  console.log(`\n${passed} checks passed`)
} catch (e) { console.error('FAILED:', e); process.exitCode = 1 } finally { server.close(); process.exit(process.exitCode ?? 0) }
