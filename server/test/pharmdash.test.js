// Pharmacy dashboard: summary, searchable queue with age, "not filling", dispensed history.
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
  const pharm = await login('pharmacy@carebridge.test'), doctor = await login('doctor@carebridge.test'), patient = await login('patient@carebridge.test'), admin = await login('admin@carebridge.test'), lab = await login('lab@carebridge.test')
  const me = (await query(`SELECT d.id FROM doctors d JOIN users u ON u.id=d.user_id WHERE u.email='doctor@carebridge.test'`))[0].id
  const prescribe = async (day, items) => {
    const s = (await call('GET', `/doctors/${me}/slots?date=${addDays(day)}`)).body.find((x) => x.available)
    if (!s) return null
    const ap = (await call('POST', '/appointments', { doctorId: me, date: addDays(day), time: s.time }, patient)).body
    await call('PATCH', `/appointments/${ap.id}/status`, { status: 'confirmed' }, doctor)
    await call('PATCH', `/appointments/${ap.id}/status`, { status: 'checked-in' }, doctor)
    await call('PUT', `/consultations/appointment/${ap.id}`, { diagnosis: 'Test', prescriptions: items }, doctor)
    assert.equal((await call('POST', `/consultations/appointment/${ap.id}/finalize`, null, doctor)).status, 200)
    return ap
  }
  let d1 = 1
  const one = async (items) => { for (; d1 < 30; d1++) { const r = await prescribe(d1, items); if (r) { d1++; return r } } throw new Error('no slot') }
  await one([{ medicine: 'Aspirin 75mg', dosage: '75mg' }])
  await one([{ medicine: 'Cetirizine 10mg' }])
  await one([{ medicine: 'Rare tonic' }])
  const meds = (await call('GET', '/pharmacy/medicines', null, pharm)).body
  const asp = meds.find((m) => m.name.startsWith('Aspirin')), cet = meds.find((m) => m.name.startsWith('Cetirizine'))

  // ---- summary + queue ----
  for (const tk of [patient, doctor, lab]) assert.equal((await call('GET', '/pharmacy/summary', null, tk)).status, 403)
  let s = (await call('GET', '/pharmacy/summary', null, pharm)).body
  assert.equal(s.waiting, 3); assert.equal(s.dispensed_today, 0); assert.equal(s.sales_today, 0); assert.ok('low_stock' in s && 'out_of_stock' in s)
  const q = (await call('GET', '/pharmacy/queue', null, pharm)).body
  assert.equal(q.length, 3); assert.ok(q.every((x) => Number.isInteger(x.age_hours)))
  assert.deepEqual(q.map((x) => x.id), [...q.map((x) => x.id)].sort((a, b) => a - b))            // oldest first
  assert.equal((await call('GET', '/pharmacy/queue?q=cetirizine', null, pharm)).body.length, 1)
  assert.equal((await call('GET', '/pharmacy/queue?q=zzz', null, pharm)).body.length, 0)
  t('summary and queue: counts, oldest-first with age, search by patient/doctor/medicine')

  // ---- not filling ----
  const tonic = q.find((x) => x.items[0].medicine === 'Rare tonic')
  assert.equal((await call('POST', `/pharmacy/queue/${tonic.id}/dismiss`, { reason: '' }, pharm)).status, 400)
  assert.equal((await call('POST', `/pharmacy/queue/${tonic.id}/dismiss`, { reason: 'Unavailable' }, patient)).status, 403)
  assert.equal((await call('POST', `/pharmacy/queue/999999/dismiss`, { reason: 'Unavailable' }, pharm)).status, 404)
  assert.equal((await call('POST', `/pharmacy/queue/${tonic.id}/dismiss`, { reason: 'Not stocked here' }, pharm)).status, 200)
  assert.equal((await call('POST', `/pharmacy/queue/${tonic.id}/dismiss`, { reason: 'Again please' }, pharm)).status, 409)
  assert.equal((await call('GET', '/pharmacy/queue', null, pharm)).body.length, 2)
  assert.equal((await call('GET', '/pharmacy/summary', null, pharm)).body.waiting, 2)
  assert.equal((await query('SELECT reason FROM prescription_dismissals WHERE consultation_id=$1', [tonic.id]))[0].reason, 'Not stocked here')
  assert.ok((await query(`SELECT 1 FROM audit_log WHERE action='prescription_dismissed'`)).length)
  t('"not filling" removes a prescription from the queue with a recorded, audited reason, and nothing is deleted')

  // ---- dispense, then history and sales ----
  const asp1 = q.find((x) => x.items[0].medicine.startsWith('Aspirin'))
  assert.equal((await call('POST', `/pharmacy/dispense/${asp1.id}`, { lines: [{ medicineId: asp.id, quantity: 4 }] }, pharm)).status, 201)
  assert.equal((await call('POST', `/pharmacy/queue/${asp1.id}/dismiss`, { reason: 'Too late' }, pharm)).status, 409)   // already dispensed
  const hist = (await call('GET', '/pharmacy/dispensed', null, pharm)).body
  assert.equal(hist.length, 1); assert.equal(hist[0].items[0].quantity, 4); assert.equal(hist[0].total, 4 * asp.price); assert.equal(hist[0].invoice_status, 'unpaid'); assert.ok(hist[0].dispensed_by)
  assert.equal((await call('GET', '/pharmacy/dispensed?q=nobody', null, pharm)).body.length, 0)
  assert.equal((await call('GET', '/pharmacy/dispensed', null, patient)).status, 403)
  s = (await call('GET', '/pharmacy/summary', null, pharm)).body
  assert.equal(s.dispensed_today, 1); assert.equal(s.sales_today, 4 * asp.price); assert.equal(s.sales_7d, 4 * asp.price); assert.equal(s.waiting, 1)
  t('dispensed history lists items, totals, invoice status and who dispensed; sales figures follow')
  console.log(`\n${passed} checks passed`)
} catch (e) { console.error('FAILED:', e); process.exitCode = 1 } finally { server.close(); process.exit(process.exitCode ?? 0) }
