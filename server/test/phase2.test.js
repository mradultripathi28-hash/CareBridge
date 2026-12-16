// Phase 2 API tests: consultations, prescriptions, records, lab, billing, payments, notifications, reports.
import './setup.js'
import assert from 'node:assert/strict'
import { createApp } from '../src/app.js'
import { seed } from '../src/seed.js'
import { sendReminders } from '../src/services.js'

await seed()
const server = createApp().listen(0)
const base = `http://localhost:${server.address().port}/api`

async function call(method, path, body, token, raw = false) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (raw) return res
  return { status: res.status, body: await res.json().catch(() => null) }
}
const login = async (email) => (await call('POST', '/auth/login', { email, password: 'Demo@1234' })).body.token
const nextMonday = () => { const d = new Date(); d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7)); return d.toISOString().slice(0, 10) }
let passed = 0
const t = (name) => { passed++; console.log('  ok -', name) }

try {
  const patient = await login('patient@carebridge.test')
  const doctor = await login('doctor@carebridge.test')
  const otherDoctor = await login('rohan@carebridge.test')
  const admin = await login('admin@carebridge.test')
  const other = (await call('POST', '/auth/register', { name: 'Other Pat', email: 'o@x.test', password: 'password1' })).body.token
  const docId = (await call('GET', '/doctors')).body.find((d) => d.name === 'Dr. Asha Verma').id
  const date = nextMonday()

  const appt = (await call('POST', '/appointments', { doctorId: docId, date, time: '09:00', reason: 'Chest pain' }, patient)).body
  const notifs = (await call('GET', '/notifications', null, patient)).body
  assert.ok(notifs.unread >= 1 && notifs.items[0].type === 'booking')
  t('booking notifies the patient')

  // Consultation requires a confirmed/checked-in appointment and the owning doctor
  const consBody = { symptoms: 'Chest tightness', diagnosis: 'Angina', notes: 'ECG normal', treatment_plan: 'Rest', follow_up_date: date,
    prescriptions: [{ medicine: 'Aspirin', dosage: '75mg', frequency: 'Once daily', duration: '30 days', instructions: 'After food' }] }
  assert.equal((await call('PUT', `/consultations/appointment/${appt.id}`, consBody, doctor)).status, 409)
  await call('PATCH', `/appointments/${appt.id}/status`, { status: 'confirmed' }, doctor)
  assert.equal((await call('PUT', `/consultations/appointment/${appt.id}`, consBody, otherDoctor)).status, 404)
  assert.equal((await call('PUT', `/consultations/appointment/${appt.id}`, consBody, patient)).status, 403)
  assert.equal((await call('PUT', `/consultations/appointment/${appt.id}`, { ...consBody, prescriptions: [{ medicine: '' }] }, doctor)).status, 400)
  const saved = await call('PUT', `/consultations/appointment/${appt.id}`, consBody, doctor)
  assert.equal(saved.status, 200); assert.equal(saved.body.prescriptions.length, 1)
  t('consultation drafting is limited to the owning doctor and validated')

  // Draft invisible to patient; finalize needs diagnosis
  assert.equal((await call('GET', '/records/mine', null, patient)).body.length, 0)
  t('drafts are hidden from the patient')

  // Lab request
  assert.equal((await call('POST', '/lab', { appointmentId: appt.id, testName: 'ECG' }, otherDoctor)).status, 404)
  const lab = (await call('POST', '/lab', { appointmentId: appt.id, testName: 'Lipid profile', notes: 'Fasting' }, doctor)).body
  assert.equal(lab.status, 'requested')
  t('doctor requests lab test (own appointments only)')

  // Finalize → completed + invoice + notifications; second finalize fails
  const fin = await call('POST', `/consultations/appointment/${appt.id}/finalize`, null, doctor)
  assert.equal(fin.status, 200)
  assert.equal((await call('POST', `/consultations/appointment/${appt.id}/finalize`, null, doctor)).status, 409)
  assert.equal((await call('PUT', `/consultations/appointment/${appt.id}`, consBody, doctor)).status, 409)
  const mine = (await call('GET', '/appointments/mine', null, patient)).body.find((a) => a.id === appt.id)
  assert.equal(mine.status, 'completed')
  t('finalize completes the visit once and locks the record')

  // Records
  const recs = (await call('GET', '/records/mine', null, patient)).body
  assert.equal(recs.length, 1); assert.equal(recs[0].diagnosis, 'Angina'); assert.equal(recs[0].prescriptions[0].medicine, 'Aspirin')
  assert.equal(recs[0].labs.length, 1)
  assert.equal((await call('GET', '/records/mine', null, other)).body.length, 0)
  assert.equal((await call('GET', '/records/mine', null, doctor)).status, 403)
  const pid = mine.patient_id
  assert.equal((await call('GET', `/records/patient/${pid}`, null, doctor)).body.length, 1)
  assert.equal((await call('GET', `/records/patient/${pid}`, null, otherDoctor)).status, 403)
  assert.equal((await call('GET', `/records/patient/${pid}`, null, admin)).status, 403)
  t('records visible to owner and treating doctor only; admin and unrelated doctors blocked')

  // Lab result + file
  assert.equal((await call('POST', `/lab/${lab.id}/result`, { resultText: 'LDL 110' }, doctor)).status, 403)
  assert.equal((await call('POST', `/lab/${lab.id}/result`, { file: { name: 'x.exe', type: 'application/x-msdownload', data: 'AAAA' } }, admin)).status, 400)
  assert.equal((await call('POST', `/lab/${lab.id}/result`, { resultText: '' }, admin)).status, 400)
  const pdf = Buffer.from('%PDF-1.4 test').toString('base64')
  const done = await call('POST', `/lab/${lab.id}/result`, { resultText: 'LDL 110 mg/dL', file: { name: 'lipid report.pdf', type: 'application/pdf', data: pdf } }, admin)
  assert.equal(done.status, 200); assert.equal(done.body.status, 'completed'); assert.equal(done.body.has_file, true)
  const f = await call('GET', `/lab/${lab.id}/file`, null, patient, true)
  assert.equal(f.status, 200); assert.equal(f.headers.get('content-type'), 'application/pdf'); assert.equal(f.headers.get('x-content-type-options'), 'nosniff')
  assert.equal((await f.text()).startsWith('%PDF'), true)
  assert.equal((await call('GET', `/lab/${lab.id}/file`, null, other, true)).status, 404)
  assert.equal((await call('GET', `/lab/${lab.id}/file`, null, otherDoctor, true)).status, 404)
  assert.equal((await call('GET', `/lab/${lab.id}/file`, null, doctor, true)).status, 200)
  assert.equal((await call('GET', '/lab/mine', null, patient)).body[0].status, 'completed')
  const oversize = 'A'.repeat(2.2 * 1024 * 1024)
  assert.equal((await call('POST', `/lab/${lab.id}/amend`, { reason: 'size check', file: { name: 'big.pdf', type: 'application/pdf', data: oversize } }, admin)).status, 413)
  t('lab results: admin-only upload, type/size checks, owner/doctor/admin download only')

  // Billing
  const invs = (await call('GET', '/billing/mine', null, patient)).body
  assert.equal(invs.length, 1); assert.equal(invs[0].total, 900); assert.equal(invs[0].status, 'unpaid')
  assert.equal((await call('GET', '/billing/mine', null, other)).body.length, 0)
  assert.equal((await call('POST', `/billing/${invs[0].id}/items`, { description: 'Lipid profile', amount: 350 }, patient)).status, 403)
  assert.equal((await call('POST', `/billing/${invs[0].id}/items`, { description: 'Bad', amount: -5 }, admin)).status, 400)
  const added = await call('POST', `/billing/${invs[0].id}/items`, { description: 'Lipid profile', amount: 350 }, admin)
  assert.equal(added.body.total, 1250)
  t('invoice auto-created from consultation; admin adds charges; validation')

  // Payment
  assert.equal((await call('POST', `/billing/${invs[0].id}/pay`, null, other)).status, 404)
  assert.equal((await call('POST', `/billing/${invs[0].id}/pay`, { method: 'cash' }, doctor)).status, 403)
  const paid = await Promise.all([call('POST', `/billing/${invs[0].id}/pay`, null, patient), call('POST', `/billing/${invs[0].id}/pay`, null, patient)])
  assert.deepEqual(paid.map((p) => p.status).sort(), [200, 409])
  const ok = paid.find((p) => p.status === 200).body
  assert.equal(ok.status, 'paid'); assert.equal(ok.payment.amount, 1250); assert.equal(ok.payment.method, 'online'); assert.match(ok.payment.txn_id, /^MOCK-/)
  assert.equal((await call('POST', `/billing/${invs[0].id}/items`, { description: 'Late', amount: 1 }, admin)).status, 409)
  assert.equal((await call('POST', `/billing/${invs[0].id}/void`, null, admin)).status, 409)
  t('online payment is exactly-once even under concurrent clicks; paid invoices are locked')

  // Reports
  const rep = (await call('GET', '/admin/reports', null, admin)).body
  assert.equal(rep.revenue, 1250); assert.equal(rep.paid_invoices, 1)
  assert.equal(rep.by_doctor[0].name, 'Dr. Asha Verma'); assert.equal(rep.by_department[0].name, 'Cardiology')
  assert.equal((await call('GET', '/admin/reports', null, patient)).status, 403)
  assert.equal((await call('GET', '/admin/reports?from=2026-02-01&to=2026-01-01', null, admin)).status, 400)
  const csv = await (await call('GET', '/admin/reports/invoices.csv', null, admin, true)).text()
  assert.ok(csv.startsWith('Invoice,Date,Patient')); assert.ok(csv.includes('1250'))
  t('reports and CSV export are admin-only and correct')

  // CSV formula injection guard
  const evil = (await call('POST', '/auth/register', { name: '=HYPERLINK("x")', email: 'e@x.test', password: 'password1' })).body.token
  const a2 = (await call('POST', '/appointments', { doctorId: docId, date, time: '09:30' }, evil)).body
  await call('PATCH', `/appointments/${a2.id}/status`, { status: 'confirmed' }, doctor)
  await call('PUT', `/consultations/appointment/${a2.id}`, { diagnosis: 'x' }, doctor)
  await call('POST', `/consultations/appointment/${a2.id}/finalize`, null, doctor)
  const csv2 = await (await call('GET', '/admin/reports/invoices.csv', null, admin, true)).text()
  assert.ok(csv2.includes(`"'=HYPERLINK(""x"")"`), 'formula cell must be neutralised')
  t('CSV export neutralises spreadsheet formulas')

  // Notifications
  const n = (await call('GET', '/notifications', null, patient)).body
  assert.ok(n.items.some((x) => x.type === 'record') && n.items.some((x) => x.type === 'lab') && n.items.some((x) => x.type === 'billing'))
  await call('PATCH', `/notifications/${n.items[0].id}/read`, null, other)
  assert.equal((await call('GET', '/notifications', null, patient)).body.unread, n.unread)   // other user cannot mark it
  await call('POST', '/notifications/read-all', null, patient)
  assert.equal((await call('GET', '/notifications', null, patient)).body.unread, 0)
  assert.equal((await call('GET', '/notifications')).status, 401)
  t('notifications: delivered, per-user, mark-read')

  // Reminders: tomorrow's appointment, idempotent
  const tomorrow = new Date(); tomorrow.setUTCDate(tomorrow.getUTCDate() + 1)
  const ymd = tomorrow.toISOString().slice(0, 10)
  const dow = tomorrow.getUTCDay()
  if (dow !== 0) {
    const a3 = (await call('POST', '/appointments', { doctorId: docId, date: ymd, time: '09:00' }, other)).body
    assert.ok(a3.id)
    assert.equal(await sendReminders(), 1)
    assert.equal(await sendReminders(), 0)
    assert.ok((await call('GET', '/notifications', null, other)).body.items.some((x) => x.type === 'reminder'))
    t('reminders sent once for tomorrow\'s appointments')
  }

  console.log(`\n${passed} checks passed`)
} catch (e) {
  console.error('\nFAILED:', e)
  process.exitCode = 1
} finally {
  server.close()
  setTimeout(() => process.exit(process.exitCode ?? 0), 100)
}
