// Patient privacy self-service: consent history and the personal data export.
import './setup.js'
import assert from 'node:assert/strict'
delete process.env.REDIS_URL
const { createApp } = await import('../src/app.js')
const { seed } = await import('../src/seed.js')
const { query } = await import('../src/db.js')
await seed()
const server = createApp().listen(0)
const base = `http://localhost:${server.address().port}/api`
async function call(method, path, body, token) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text()
  return { status: res.status, text, body: (() => { try { return JSON.parse(text) } catch { return null } })(), headers: res.headers }
}
const login = async (email) => (await call('POST', '/auth/login', { email, password: 'Demo@1234' })).body.token
let passed = 0
const t = (n) => { passed++; console.log('  ok -', n) }
try {
  const patient = await login('patient@carebridge.test'), doctor = await login('doctor@carebridge.test'), admin = await login('admin@carebridge.test')

  // ---- consents ----
  assert.equal((await call('GET', '/privacy/consents')).status, 401)
  assert.equal((await call('GET', '/privacy/consents', null, doctor)).status, 403)
  let cs = (await call('GET', '/privacy/consents', null, patient)).body
  assert.deepEqual(cs.map((c) => [c.purpose, c.granted]), [['privacy_notice', false], ['insurance_sharing', false]])
  assert.equal((await call('POST', '/privacy/consents', { purpose: 'selling_data', granted: true }, patient)).status, 400)
  assert.equal((await call('POST', '/privacy/consents', { purpose: 'insurance_sharing', granted: 'yes' }, patient)).status, 400)
  cs = (await call('POST', '/privacy/consents', { purpose: 'insurance_sharing', granted: true }, patient)).body
  assert.equal(cs.find((c) => c.purpose === 'insurance_sharing').granted, true)
  await call('POST', '/privacy/consents', { purpose: 'insurance_sharing', granted: true }, patient)             // same choice again: no new row
  cs = (await call('POST', '/privacy/consents', { purpose: 'insurance_sharing', granted: false }, patient)).body
  assert.equal(cs.find((c) => c.purpose === 'insurance_sharing').granted, false)
  assert.deepEqual((await query(`SELECT granted FROM consents WHERE purpose='insurance_sharing' ORDER BY id`)).map((x) => x.granted), [true, false])   // history kept
  assert.equal((await call('POST', '/privacy/consents', { purpose: 'privacy_notice', granted: false }, patient)).status, 409)
  assert.ok((await query(`SELECT 1 FROM audit_log WHERE action='consent_granted'`)).length && (await query(`SELECT 1 FROM audit_log WHERE action='consent_withdrawn'`)).length)
  t('consent choices are validated, saved as history (never overwritten), audited, and the privacy notice cannot be withdrawn')

  const reg = await call('POST', '/auth/register', { name: 'Consent Cara', email: 'cara@x.test', password: 'Passw0rd99', consent: true })
  const cara = reg.body.token
  const cc = (await call('GET', '/privacy/consents', null, cara)).body.find((c) => c.purpose === 'privacy_notice')
  assert.equal(cc.granted, true); assert.equal(cc.version, '1'); assert.equal(cc.outdated, false)
  const noc = await call('POST', '/auth/register', { name: 'No Consent', email: 'noc@x.test', password: 'Passw0rd99' })
  assert.equal(noc.status, 201)
  assert.equal((await call('GET', '/privacy/consents', null, noc.body.token)).body[0].granted, false)
  t('registering with consent records the privacy-notice agreement with its version')

  // ---- export ----
  assert.equal((await call('GET', '/privacy/export')).status, 401)
  assert.equal((await call('GET', '/privacy/export', null, doctor)).status, 403)
  assert.equal((await call('GET', '/privacy/export', null, admin)).status, 403)
  const doctorId = (await call('GET', '/doctors')).body[0].id
  const mon = (() => { const x = new Date(); x.setUTCDate(x.getUTCDate() + ((8 - x.getUTCDay()) % 7 || 7)); return x.toISOString().slice(0, 10) })()
  assert.equal((await call('POST', '/appointments', { doctorId, date: mon, time: '09:00' }, patient)).status, 201)
  const ex = await call('GET', '/privacy/export', null, patient)
  assert.equal(ex.status, 200)
  assert.match(ex.headers.get('content-disposition'), /attachment; filename="carebridge-my-data-\d{4}-\d\d-\d\d\.json"/)
  assert.equal(ex.headers.get('cache-control'), 'private, no-store')
  const d = ex.body
  assert.equal(d.profile.email, 'patient@carebridge.test')
  for (const k of ['appointments', 'consultations', 'labTests', 'invoices', 'insurance', 'notifications', 'messagesSent', 'consents']) assert.ok(k in d, k)
  assert.ok(d.appointments.length > 0 && d.appointments.every((a) => a.doctor), 'seeded appointments are included')
  assert.ok(d.consents.length === 2)
  assert.ok(!ex.text.includes('password_hash') && !ex.text.includes('$2a$') && !ex.text.includes('$2b$'), 'no password hash')
  const other = (await query(`SELECT email FROM users WHERE email NOT IN ('patient@carebridge.test')`)).map((x) => x.email)
  const doctorOnlyEmail = 'doctor@carebridge.test'
  assert.ok(!ex.text.includes(doctorOnlyEmail) && !ex.text.includes('admin@carebridge.test'), 'no other user e-mail addresses')
  assert.ok(other.length > 0)
  assert.ok((await query(`SELECT 1 FROM audit_log WHERE action='data_export'`)).length)
  const cara2 = (await call('GET', '/privacy/export', null, cara)).body
  assert.equal(cara2.profile.email, 'cara@x.test'); assert.equal(cara2.appointments.length, 0)       // each patient only ever gets their own data
  t('the export contains only the patient\'s own data (no password hash, no other users\' e-mails), is audited, and is patient-only')

  // limit is 5 an hour per user; the patient has used 1
  let last = 200
  for (let i = 0; i < 6 && last === 200; i++) last = (await call('GET', '/privacy/export', null, patient)).status
  assert.equal(last, 429)
  t('repeated exports are rate-limited')
  console.log(`\n${passed} checks passed`)
} catch (e) { console.error('FAILED:', e); process.exitCode = 1 } finally { server.close(); process.exit(process.exitCode ?? 0) }
