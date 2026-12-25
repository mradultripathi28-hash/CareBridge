// Patient demographics and health profile, vitals in the EMR, allergy cross-check, front-desk registration, doctor self-profile.
import './setup.js'
import assert from 'node:assert/strict'
delete process.env.REDIS_URL
const { createApp } = await import('../src/app.js')
const { seed } = await import('../src/seed.js')
const { query } = await import('../src/db.js')
const hp = await import('../src/healthprofile.js')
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
  const patient = await login('patient@carebridge.test'), doctor = await login('doctor@carebridge.test'), admin = await login('admin@carebridge.test'), pharm = await login('pharmacy@carebridge.test'), lab = await login('lab@carebridge.test')
  const me = (await query(`SELECT d.id FROM doctors d JOIN users u ON u.id=d.user_id WHERE u.email='doctor@carebridge.test'`))[0].id
  const pid = (await query(`SELECT id FROM users WHERE email='patient@carebridge.test'`))[0].id

  // ---- pure helpers ----
  assert.equal(hp.bmi(70, 175), 22.9); assert.equal(hp.bmi(null, 175), null)
  assert.deepEqual(hp.allergyHits('Penicillin allergy, peanuts', ['Amoxicillin 500', 'Penicillin V', 'Aspirin']).map((h) => h.medicine), ['Penicillin V'])
  assert.deepEqual(hp.allergyHits('', ['Aspirin']), []); assert.deepEqual(hp.allergyHits('allergic to sulfa', ['Sulfasalazine']).map((h) => h.allergy), ['sulfa'])
  assert.throws(() => hp.cleanVitals({ bp_sys: 80, bp_dia: 120 }), /higher than diastolic/); assert.throws(() => hp.cleanVitals({ bp_sys: 120 }), /both/); assert.throws(() => hp.cleanVitals({ pulse: 900 }), /Pulse/)
  assert.equal(hp.cleanVitals({ bp_sys: '', pulse: '' }), null)
  t('helpers: BMI, allergy matching, vitals validation')

  // ---- patient health profile ----
  assert.equal((await call('GET', '/patient/health-profile', null, doctor)).status, 403)
  assert.equal((await call('GET', '/patient/health-profile', null, patient)).body.dob, null)
  for (const bad of [{ dob: '2999-01-01' }, { dob: 'nope' }, { dob: '1700-01-01' }, { gender: 'x' }, { blood_group: 'Z+' }, { emergency_phone: 'abc' }, { allergies: 'x'.repeat(501) }])
    assert.equal((await call('PUT', '/patient/health-profile', bad, patient)).status, 400, JSON.stringify(bad))
  const saved = await call('PUT', '/patient/health-profile', { dob: '1990-06-15', gender: 'Female', blood_group: 'o+', address: '12 MG Road', emergency_name: 'Ravi', emergency_phone: '+91 98765 43210', allergies: 'Penicillin, peanuts', conditions: 'Asthma' }, patient)
  assert.equal(saved.status, 200); assert.equal(saved.body.gender, 'female'); assert.equal(saved.body.blood_group, 'O+'); assert.ok(saved.body.age >= 30)
  assert.equal((await call('GET', '/patient/health-profile', null, patient)).body.allergies, 'Penicillin, peanuts')
  assert.ok((await query(`SELECT 1 FROM audit_log WHERE action='write' AND entity='health_profile'`)).length)
  t('patients keep their own demographics and allergies, validated, audited; other roles cannot use the endpoint')

  // ---- EMR: vitals, patient banner, allergy warning data ----
  let day, s                                                                                   // first day from +2 with a free slot (not every day is a clinic day)
  for (let i = 2; i < 2+14 && !s; i++) { day = addDays(i); s = (await call('GET', `/doctors/${me}/slots?date=${day}`)).body.find((x) => x.available) }
  const ap = (await call('POST', '/appointments', { doctorId: me, date: day, time: s.time }, patient)).body
  await call('PATCH', `/appointments/${ap.id}/status`, { status: 'confirmed' }, doctor); await call('PATCH', `/appointments/${ap.id}/status`, { status: 'checked-in' }, doctor)
  const info = await call('GET', `/records/appointment/${ap.id}/patient`, null, doctor)
  assert.equal(info.status, 200); assert.equal(info.body.profile.allergies, 'Penicillin, peanuts'); assert.equal(info.body.last_vitals, null)
  assert.equal((await call('GET', `/records/appointment/${ap.id}/patient`, null, patient)).status, 403)
  assert.ok((await query(`SELECT 1 FROM audit_log WHERE action='read' AND entity='patient_profile'`)).length)
  const body = { diagnosis: 'Asthma review', prescriptions: [{ medicine: 'Penicillin V 250mg' }, { medicine: 'Salbutamol inhaler' }], vitals: { bp_sys: 118, bp_dia: 76, pulse: 72, spo2: 98, temp_c: 36.8, weight_kg: 70, height_cm: 175 } }
  assert.equal((await call('PUT', `/consultations/appointment/${ap.id}`, { ...body, vitals: { bp_sys: 70, bp_dia: 90 } }, doctor)).status, 400)
  const put = await call('PUT', `/consultations/appointment/${ap.id}`, body, doctor)
  assert.equal(put.status, 200); assert.equal(put.body.vitals.bmi, 22.9); assert.equal(put.body.vitals.bp_sys, 118)
  assert.equal((await call('PUT', `/consultations/appointment/${ap.id}`, { ...body, vitals: { bp_sys: '', pulse: 80 } }, doctor)).body.vitals.pulse, 80)   // partial vitals are fine
  assert.equal((await call('PUT', `/consultations/appointment/${ap.id}`, body, doctor)).status, 200)
  assert.equal((await call('GET', '/records/mine', null, patient)).body.length, 0)                                                                            // drafts stay private
  await call('POST', `/consultations/appointment/${ap.id}/finalize`, null, doctor)
  const rec = (await call('GET', '/records/mine', null, patient)).body[0]
  assert.equal(rec.vitals.weight_kg, 70); assert.equal(rec.vitals.bmi, 22.9)
  assert.equal((await call('GET', `/records/patient/${pid}`, null, doctor)).body[0].vitals.pulse, 72)
  assert.equal((await call('GET', `/records/appointment/${ap.id}/patient`, null, doctor)).body.last_vitals.bmi, 22.9)
  t('doctors see allergies and conditions before a visit, record validated vitals with BMI; patients get them with the finalized record')

  // ---- pharmacy allergy alert ----
  const q = (await call('GET', '/pharmacy/queue', null, pharm)).body
  assert.equal(q.length, 1); assert.equal(q[0].allergies, 'Penicillin, peanuts')
  assert.deepEqual(q[0].allergy_alerts.map((a) => a.medicine), ['Penicillin V 250mg'])
  t('the pharmacy queue flags a prescribed medicine that matches a reported allergy')

  // ---- admin: register, view, edit ----
  assert.equal((await call('POST', '/admin/patients', { name: 'Walk In', email: 'walkin@example.test' }, patient)).status, 403)
  assert.equal((await call('POST', '/admin/patients', { name: '', email: 'x' }, admin)).status, 400)
  assert.equal((await call('POST', '/admin/patients', { name: 'Dup', email: 'patient@carebridge.test' }, admin)).status, 409)
  assert.equal((await call('POST', '/admin/patients', { name: 'Bad', email: 'bad@example.test', gender: 'zzz' }, admin)).status, 400)
  const reg = await call('POST', '/admin/patients', { name: 'Walk In', email: 'Walkin@Example.test', phone: '9876543210', dob: '1985-03-02', allergies: 'Latex' }, admin)
  assert.equal(reg.status, 201); assert.equal(reg.body.role, 'patient'); assert.equal(reg.body.email, 'walkin@example.test')
  assert.equal((await call('POST', '/auth/login', { email: 'walkin@example.test', password: 'Demo@1234' })).status, 401)                                             // no usable password until invited
  assert.equal((await query(`SELECT count(*)::int AS n FROM password_resets WHERE user_id=$1`, [reg.body.id]))[0].n, 1)
  assert.equal((await call('GET', `/admin/patients/${reg.body.id}`, null, admin)).body.profile.allergies, 'Latex')
  const det = (await call('GET', `/admin/patients/${pid}`, null, admin)).body
  assert.equal(det.profile.blood_group, 'O+'); assert.equal(det.appointments.length, 1); assert.ok('unpaid' in det.money)
  assert.ok(!JSON.stringify(det).includes('Asthma review'), 'administrators do not see diagnoses here')
  assert.equal((await call('GET', `/admin/patients/${pid}`, null, doctor)).status, 403)
  const doctorUser = (await query(`SELECT id FROM users WHERE email='doctor@carebridge.test'`))[0].id
  assert.equal((await call('GET', `/admin/patients/${doctorUser}`, null, admin)).status, 404)
  assert.equal((await call('GET', `/admin/patients/abc`, null, admin)).status, 404)
  assert.equal((await call('PUT', `/admin/patients/${pid}/profile`, { dob: '1990-06-16', allergies: 'Peanuts' }, admin)).status, 200)
  assert.equal((await call('GET', '/patient/health-profile', null, patient)).body.dob, '1990-06-16')
  assert.ok((await query(`SELECT 1 FROM audit_log WHERE action='patient_registered'`)).length && (await query(`SELECT 1 FROM audit_log WHERE action='read' AND entity='patient_summary'`)).length)
  t('front desk can register a patient (invited, no shared password), view an administrative summary without clinical notes, and correct demographics')

  // ---- doctor self profile ----
  assert.equal((await call('GET', '/doctor/profile', null, patient)).status, 403)
  const before = (await call('GET', '/doctor/profile', null, doctor)).body
  assert.equal((await call('PUT', '/doctor/profile', { speciality: 'Cardiology', bio: 'x'.repeat(1001), experience_years: 5 }, doctor)).status, 400)
  assert.equal((await call('PUT', '/doctor/profile', { speciality: 'Cardiology', bio: 'Heart specialist.', experience_years: -1 }, doctor)).status, 400)
  const up = await call('PUT', '/doctor/profile', { speciality: 'Interventional cardiology', bio: 'Heart specialist.', experience_years: 12, fee: 99999 }, doctor)
  assert.equal(up.status, 200); assert.equal(up.body.fee, before.fee)                                                                                           // fee is not self-editable
  assert.equal((await call('GET', '/doctors')).body.find((d) => d.id === me).bio, 'Heart specialist.')
  t('doctors maintain their public profile (not their fee), and patients see it when choosing')
  void lab
  console.log(`\n${passed} checks passed`)
} catch (e) { console.error('FAILED:', e); process.exitCode = 1 } finally { server.close(); process.exit(process.exitCode ?? 0) }
