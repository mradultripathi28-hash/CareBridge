// Receptionist role: walk-in, check-in with queue tokens, calling in, desk payments, and what the desk must not see.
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
try {
  const desk = await login('reception@carebridge.test'), admin = await login('admin@carebridge.test'), doctor = await login('doctor@carebridge.test')
  const today = new Date().toISOString().slice(0, 10)

  const made = await call('POST', '/admin/staff', { name: 'Front Desk', email: 'desk2@example.test', role: 'receptionist' }, admin)
  assert.equal(made.status, 201); assert.equal(made.body.role, 'receptionist')
  assert.ok((await call('GET', '/admin/staff', null, admin)).body.some((u) => u.email === 'desk2@example.test'))
  t('an administrator can invite a receptionist')

  for (const p of ['/admin/stats', '/admin/patients', '/admin/staff', '/admin/audit', '/billing', '/admin/appointments'])
    assert.equal((await call('GET', p, null, desk)).status, 403, p)
  t('the desk cannot use administrator screens')

  const reg = await call('POST', '/reception/patients', { name: 'Walk In', email: 'desk.walkin@example.test', phone: '9876543210', allergies: 'Latex' }, desk)
  assert.equal(reg.status, 201)
  assert.equal((await query('SELECT allergies FROM patient_profiles WHERE user_id=$1', [reg.body.id]))[0].allergies, '')   // medical fields are ignored
  assert.equal((await call('GET', '/reception/patients?q=98765', null, desk)).body[0].email, 'desk.walkin@example.test')
  t('the desk registers a patient and finds them by phone')

  // two bookings for the same doctor today, inserted directly so the test does not depend on the time of day
  const [{ id: doctorId }] = await query(`SELECT d.id FROM doctors d JOIN users u ON u.id=d.user_id WHERE u.email='doctor@carebridge.test'`)
  const add = async (code, time, date = today) => (await query(`INSERT INTO appointments (code,patient_id,doctor_id,date,start_time,reason,status) VALUES ($1,$2,$3,$4,$5,'private complaint','confirmed') RETURNING id`, [code, reg.body.id, doctorId, date, time]))[0].id
  const a = await add('APT-DESK01', '23:00'), b = await add('APT-DESK02', '23:30'), later = await add('APT-DESK03', '10:00', '2099-01-05')

  const first = await call('PATCH', `/appointments/${a}/status`, { status: 'checked-in' }, desk)
  assert.equal(first.status, 200); assert.equal(first.body.token_no, 1); assert.equal(first.body.reason, undefined)
  assert.equal((await call('PATCH', `/appointments/${b}/status`, { status: 'checked-in' }, desk)).body.token_no, 2)
  assert.equal((await call('PATCH', `/appointments/${later}/status`, { status: 'checked-in' }, desk)).status, 409)
  t('check-in gives tokens in order, only on the day, without showing the visit reason')

  const future = new Date(Date.now() + 14 * 864e5); while ([0, 6].includes(future.getUTCDay())) future.setUTCDate(future.getUTCDate() + 1)
  const on = future.toISOString().slice(0, 10)
  const booked = await call('POST', '/appointments', { doctorId, patientId: reg.body.id, date: on, time: '09:00' }, desk)
  assert.equal(booked.status, 201); assert.equal(booked.body.status, 'pending')
  for (const staff of [desk, admin]) assert.equal((await call('PATCH', `/appointments/${booked.body.id}/status`, { status: 'confirmed' }, staff)).status, 403)
  assert.equal((await call('PATCH', `/appointments/${booked.body.id}/status`, { status: 'confirmed' }, doctor)).body.status, 'confirmed')
  const moved = await call('PATCH', `/appointments/${booked.body.id}/reschedule`, { date: on, time: '09:30' }, admin)
  assert.equal(moved.body.status, 'pending')
  t('only the doctor confirms; staff bookings and moved appointments wait as pending')

  const day = (await call('GET', '/reception/today', null, desk)).body
  assert.ok(!JSON.stringify(day).includes('private complaint'))
  assert.equal((await call('POST', `/reception/call/${a}`, {}, desk)).status, 200)
  assert.equal((await call('POST', `/reception/call/${a}`, {}, desk)).status, 409)
  assert.ok((await call('GET', '/reception/today', null, desk)).body.appointments.find((x) => x.id === a).called_at)
  assert.ok((await call('GET', '/doctor/appointments', null, doctor)).status < 500)
  t('a waiting patient is called in once')

  const [inv] = await query(`INSERT INTO invoices (number,appointment_id,patient_id) VALUES ('INV-DESK-1',$1,$2) RETURNING id`, [a, reg.body.id])
  await query(`INSERT INTO invoice_items (invoice_id,description,amount) VALUES ($1,'Secret test',500)`, [inv.id])
  const due = (await call('GET', '/reception/invoices', null, desk)).body
  assert.equal(due.find((x) => x.id === inv.id).payable, 500); assert.ok(!JSON.stringify(due).includes('Secret test'))
  const paid = await call('POST', `/billing/${inv.id}/pay`, { method: 'cash' }, desk)
  assert.equal(paid.status, 200); assert.equal(paid.body.status, 'paid'); assert.equal(paid.body.items, undefined)
  t('the desk takes a payment and sees totals only')

  console.log(`\n${passed} checks passed`)
} finally { server.close() }
process.exit(0)
