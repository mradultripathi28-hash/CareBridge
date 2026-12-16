// Phase 3 API tests: video consultations, pharmacy/inventory, insurance claims, ABHA profile, assistant.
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
const nextMonday = () => { const d = new Date(); d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7)); return d.toISOString().slice(0, 10) }
let passed = 0
const t = (name) => { passed++; console.log('  ok -', name) }

try {
  const p1 = await login('patient@carebridge.test')
  const p2 = (await call('POST', '/auth/register', { name: 'Second Pat', email: 'p2@x.test', password: 'password1' })).body.token
  const asha = await login('doctor@carebridge.test')       // video enabled in seed
  const rohan = await login('rohan@carebridge.test')       // not video enabled
  const admin = await login('admin@carebridge.test')
  const docs = (await call('GET', '/doctors')).body
  const ashaId = docs.find((d) => d.name === 'Dr. Asha Verma').id
  const rohanId = docs.find((d) => d.name === 'Dr. Rohan Mehta').id
  assert.equal(docs.find((d) => d.id === ashaId).video_enabled, true)
  assert.equal(docs.find((d) => d.id === rohanId).video_enabled, false)
  const date = nextMonday()

  // ---------- Video ----------
  assert.equal((await call('POST', '/appointments', { doctorId: rohanId, date, time: '09:00', mode: 'video' }, p1)).status, 400)
  assert.equal((await call('POST', '/appointments', { doctorId: ashaId, date, time: '09:00', mode: 'hologram' }, p1)).status, 400)
  const v = (await call('POST', '/appointments', { doctorId: ashaId, date, time: '09:00', mode: 'video' }, p1)).body
  assert.equal(v.consult_mode, 'video'); assert.equal(v.video_room, undefined)
  const inperson = (await call('POST', '/appointments', { doctorId: ashaId, date, time: '09:30' }, p1)).body
  assert.equal(inperson.consult_mode, 'in-person')
  t('video booking only with video-enabled doctors; room id never in listings')

  assert.equal((await call('GET', `/appointments/${v.id}/video`, null, p1)).status, 409)   // still pending
  await call('PATCH', `/appointments/${v.id}/status`, { status: 'confirmed' }, asha)
  const early = await call('GET', `/appointments/${v.id}/video`, null, p1)               // far-future date: too early
  assert.equal(early.status, 409); assert.match(early.body.error, /15 minutes/)
  process.env.VIDEO_JOIN_ANYTIME = '1'
  const jp = await call('GET', `/appointments/${v.id}/video`, null, p1)
  const jd = await call('GET', `/appointments/${v.id}/video`, null, asha)
  assert.equal(jp.status, 200); assert.equal(jd.status, 200)
  assert.equal(jp.body.url, jd.body.url); assert.match(jp.body.room, /^CareBridge-[0-9a-f]{24}$/)
  assert.equal(jp.body.url, `https://meet.jit.si/${jp.body.room}`)
  assert.equal((await call('GET', `/appointments/${v.id}/video`, null, p2)).status, 404)
  assert.equal((await call('GET', `/appointments/${v.id}/video`, null, rohan)).status, 404)
  assert.equal((await call('GET', `/appointments/${v.id}/video`, null, admin)).status, 403)
  assert.equal((await call('GET', `/appointments/${v.id}/video`)).status, 401)
  await call('PATCH', `/appointments/${inperson.id}/status`, { status: 'confirmed' }, asha)
  assert.equal((await call('GET', `/appointments/${inperson.id}/video`, null, p1)).status, 400)
  const v2 = (await call('POST', '/appointments', { doctorId: ashaId, date, time: '10:00', mode: 'video' }, p2)).body
  assert.notEqual((await call('GET', `/appointments/${v.id}/video`, null, p1)).body.room.length, 0)
  await call('PATCH', `/appointments/${v2.id}/status`, { status: 'confirmed' }, asha)
  assert.notEqual((await call('GET', `/appointments/${v2.id}/video`, null, p2)).body.room, jp.body.room)
  t('video join: owner patient + doctor only, window enforced, unique unguessable rooms')
  delete process.env.VIDEO_JOIN_ANYTIME

  // Admin can enable video on a doctor
  const adminDocs = (await call('GET', '/admin/doctors', null, admin)).body.find((d) => d.id === rohanId)
  await call('PUT', `/admin/doctors/${rohanId}`, { ...adminDocs, video_enabled: true }, admin)
  assert.equal((await call('GET', '/doctors')).body.find((d) => d.id === rohanId).video_enabled, true)
  t('admin can toggle video for a doctor')

  // ---------- Consultation → invoice, then pharmacy ----------
  await call('PUT', `/consultations/appointment/${inperson.id}`, {
    diagnosis: 'Hypertension',
    prescriptions: [{ medicine: 'Aspirin 75mg', dosage: '75mg' }, { medicine: 'Cetirizine 10mg', dosage: '10mg' }],
  }, asha)
  assert.equal((await call('POST', `/consultations/appointment/${inperson.id}/finalize`, null, asha)).status, 200)

  assert.equal((await call('GET', '/pharmacy/medicines', null, p1)).status, 403)
  assert.equal((await call('GET', '/pharmacy/queue', null, asha)).status, 403)
  const meds = (await call('GET', '/pharmacy/medicines', null, admin)).body
  const byName = (n) => meds.find((m) => m.name === n)
  assert.ok(meds.length >= 6); assert.equal(byName('Cetirizine 10mg').low, true); assert.equal(byName('Aspirin 75mg').low, false)
  t('pharmacy is admin-only; low-stock flag works')

  assert.equal((await call('POST', '/pharmacy/medicines', { name: 'Aspirin 75mg', price: 1 }, admin)).status, 409)
  assert.equal((await call('POST', '/pharmacy/medicines', { name: 'Bad', price: -1 }, admin)).status, 400)
  const newMed = (await call('POST', '/pharmacy/medicines', { name: 'Ibuprofen 400mg', price: 4, stock: 10, reorder_level: 5 }, admin)).body
  assert.equal(newMed.stock, 10)
  assert.equal((await call('POST', `/pharmacy/medicines/${newMed.id}/stock`, { delta: -11, reason: 'Expired' }, admin)).status, 409)
  assert.equal((await call('POST', `/pharmacy/medicines/${newMed.id}/stock`, { delta: -3 }, admin)).status, 400)
  assert.equal((await call('POST', `/pharmacy/medicines/${newMed.id}/stock`, { delta: 5, reason: 'Supplier delivery' }, admin)).body.stock, 15)
  const mv = (await call('GET', `/pharmacy/medicines/${newMed.id}/movements`, null, admin)).body
  assert.deepEqual(mv.map((m) => m.delta), [5, 10])
  t('inventory: validation, no negative stock, movement log')

  const queue = (await call('GET', '/pharmacy/queue', null, admin)).body
  const q1 = queue.find((q) => q.code === inperson.code)
  assert.ok(q1); assert.equal(q1.items.length, 2)

  // All-or-nothing: second line is short on stock, first line must roll back.
  const asp = byName('Aspirin 75mg'), cet = byName('Cetirizine 10mg'), par = byName('Paracetamol 500mg')
  const fail = await call('POST', `/pharmacy/dispense/${q1.id}`, { lines: [{ medicineId: asp.id, quantity: 2 }, { medicineId: cet.id, quantity: 13 }] }, admin)
  assert.equal(fail.status, 409); assert.match(fail.body.error, /Not enough stock/)
  const after = (await call('GET', '/pharmacy/medicines', null, admin)).body
  assert.equal(after.find((m) => m.id === asp.id).stock, asp.stock)
  assert.ok((await call('GET', '/pharmacy/queue', null, admin)).body.some((q) => q.id === q1.id))
  assert.equal((await call('POST', `/pharmacy/dispense/${q1.id}`, { lines: [{ medicineId: asp.id, quantity: 0 }] }, admin)).status, 400)
  assert.equal((await call('POST', `/pharmacy/dispense/${q1.id}`, { lines: [{ medicineId: asp.id, quantity: 1 }, { medicineId: asp.id, quantity: 1 }] }, admin)).status, 400)
  assert.equal((await call('POST', `/pharmacy/dispense/${q1.id}`, { lines: [{ medicineId: asp.id, quantity: 1 }] }, p1)).status, 403)
  t('dispensing is atomic: a short line rolls back the whole sale')

  const [d1, d2] = await Promise.all([
    call('POST', `/pharmacy/dispense/${q1.id}`, { lines: [{ medicineId: asp.id, quantity: 30 }, { medicineId: par.id, quantity: 10 }] }, admin),
    call('POST', `/pharmacy/dispense/${q1.id}`, { lines: [{ medicineId: asp.id, quantity: 30 }, { medicineId: par.id, quantity: 10 }] }, admin),
  ])
  assert.deepEqual([d1.status, d2.status].sort(), [201, 409])
  const sale = [d1, d2].find((d) => d.status === 201).body.invoice
  assert.equal(sale.total, 50); assert.match(sale.number, /^PH-/)
  const stock = (await call('GET', '/pharmacy/medicines', null, admin)).body
  assert.equal(stock.find((m) => m.id === asp.id).stock, asp.stock - 30)      // only once, even with two simultaneous requests
  assert.equal(stock.find((m) => m.id === par.id).stock, par.stock - 10)
  assert.ok(!(await call('GET', '/pharmacy/queue', null, admin)).body.some((q) => q.id === q1.id))
  const bills = (await call('GET', '/billing/mine', null, p1)).body
  assert.equal(bills.find((b) => b.kind === 'pharmacy').total, 50)
  assert.equal(bills.filter((b) => b.appointment_id === inperson.id).length, 2)   // consultation + pharmacy invoices
  t('dispense once: stock deducted exactly once, pharmacy invoice created, patient sees it')

  // ---------- Insurance ----------
  const consultInv = bills.find((b) => b.kind === 'consultation')
  assert.equal(consultInv.total, 900)
  assert.equal((await call('POST', '/insurance/claims', { invoiceId: consultInv.id }, p1)).status, 400)   // no policy yet
  assert.equal((await call('PUT', '/insurance/policy', { provider: 'Acme Health', policy_number: '!!', valid_until: '2030-01-01' }, p1)).status, 400)
  assert.equal((await call('PUT', '/insurance/policy', { provider: 'Acme Health', policy_number: 'POL-12345', valid_until: 'soon' }, p1)).status, 400)
  const expired = await call('PUT', '/insurance/policy', { provider: 'Acme Health', policy_number: 'POL-12345', valid_until: '2020-01-01' }, p1)
  assert.equal(expired.status, 200)
  assert.equal((await call('POST', '/insurance/claims', { invoiceId: consultInv.id }, p1)).status, 400)   // expired
  assert.equal((await call('PUT', '/insurance/policy', { provider: 'Acme Health', policy_number: 'POL-12345', member_id: 'M1', valid_until: '2099-01-01' }, p1)).status, 200)
  assert.equal((await call('POST', '/insurance/claims', { invoiceId: consultInv.id }, p2)).status, 404)    // not their invoice
  assert.equal((await call('POST', '/insurance/claims', { invoiceId: consultInv.id, claimedAmount: 901 }, p1)).status, 400)
  await call('POST', '/privacy/consents', { purpose: 'insurance_sharing', granted: true }, p1)
  const claim = await call('POST', '/insurance/claims', { invoiceId: consultInv.id }, p1)
  assert.equal(claim.status, 201); assert.equal(claim.body.claimed_amount, 900)
  assert.equal((await call('POST', '/insurance/claims', { invoiceId: consultInv.id }, p1)).status, 409)
  t('claims: policy validation, ownership, amount limits, one active claim per invoice')

  assert.equal((await call('POST', `/billing/${consultInv.id}/pay`, null, p1)).status, 409)                // under review
  assert.equal((await call('POST', `/billing/${consultInv.id}/items`, { description: 'x', amount: 1 }, admin)).status, 409)
  assert.equal((await call('POST', `/insurance/claims/${claim.body.id}/decide`, { decision: 'approve' }, p1)).status, 403)
  assert.equal((await call('POST', `/insurance/claims/${claim.body.id}/decide`, { decision: 'maybe' }, admin)).status, 400)
  assert.equal((await call('POST', `/insurance/claims/${claim.body.id}/decide`, { decision: 'approve', approvedAmount: 901 }, admin)).status, 400)
  const ok = await call('POST', `/insurance/claims/${claim.body.id}/decide`, { decision: 'approve', approvedAmount: 600, note: 'Co-pay applies' }, admin)
  assert.equal(ok.body.status, 'approved')
  assert.equal((await call('POST', `/insurance/claims/${claim.body.id}/decide`, { decision: 'reject' }, admin)).status, 409)
  const partial = (await call('GET', '/billing/mine', null, p1)).body.find((b) => b.id === consultInv.id)
  assert.equal(partial.insurance_approved, 600); assert.equal(partial.payable, 300)
  const paid = await call('POST', `/billing/${consultInv.id}/pay`, null, p1)
  assert.equal(paid.status, 200); assert.equal(paid.body.payment.amount, 300)
  assert.equal((await call('POST', `/insurance/claims/${claim.body.id}/decide`, { decision: 'reject' }, admin)).status, 409)
  t('approved claim reduces patient payable; payment charges only the remainder')

  // Fully covered pharmacy invoice
  const phInv = (await call('GET', '/billing/mine', null, p1)).body.find((b) => b.kind === 'pharmacy')
  const c2 = (await call('POST', '/insurance/claims', { invoiceId: phInv.id }, p1)).body
  await call('POST', `/insurance/claims/${c2.id}/decide`, { decision: 'reject', note: 'Not covered' }, admin)
  const c3 = (await call('POST', '/insurance/claims', { invoiceId: phInv.id }, p1))             // resubmit allowed after rejection
  assert.equal(c3.status, 201)
  await call('POST', `/insurance/claims/${c3.body.id}/decide`, { decision: 'approve' }, admin)
  assert.equal((await call('POST', `/billing/${phInv.id}/pay`, null, p1)).status, 409)          // fully covered
  assert.equal((await call('POST', `/billing/${phInv.id}/pay`, { method: 'cash' }, admin)).status, 400)
  const settled = await call('POST', `/billing/${phInv.id}/pay`, { method: 'insurance' }, admin)
  assert.equal(settled.status, 200); assert.equal(settled.body.payment.amount, 0); assert.equal(settled.body.status, 'paid')
  assert.equal((await call('GET', '/insurance/claims?status=approved', null, admin)).body.length, 2)
  assert.equal((await call('GET', '/insurance/claims', null, p1)).status, 403)
  t('fully covered invoices settle via insurance; rejected claims can be resubmitted')

  // ---------- ABHA profile ----------
  assert.equal((await call('PUT', '/auth/profile', { abha_number: '1234' }, p1)).status, 400)
  assert.equal((await call('PUT', '/auth/profile', { abha_address: 'not an address' }, p1)).status, 400)
  const prof = await call('PUT', '/auth/profile', { phone: '9876543210', abha_number: '12345678901234', abha_address: 'Demo.Patient@abdm' }, p1)
  assert.equal(prof.body.user.abha_number, '12-3456-7890-1234'); assert.equal(prof.body.user.abha_address, 'demo.patient@abdm')
  assert.equal((await call('PUT', '/auth/profile', {}, admin)).status, 403)
  assert.equal((await call('GET', '/auth/me', null, p1)).body.user.abha_number, '12-3456-7890-1234')
  t('ABHA fields validated and stored (not verified)')

  // ---------- Assistant ----------
  const ask = async (m) => (await call('POST', '/assistant', { message: m })).body
  const em = await ask('I have chest pain and cannot breathe')
  assert.equal(em.emergency, true); assert.match(em.reply, /112/)
  assert.equal((await ask('I want to kill myself')).emergency, true)
  const advice = await ask('Should I take ibuprofen for my headache? what dose?')
  assert.match(advice.reply, /can't give medical advice/); assert.ok(!/mg/.test(advice.reply))
  const rash = await ask('I have a rash on my arm')
  const derm = (await call('GET', '/departments')).body.find((d) => d.name === 'Dermatology')
  assert.ok(rash.actions.some((a) => a.to === `/doctors?department=${derm.id}`)); assert.match(rash.reply, /can't diagnose/)
  assert.ok((await ask('how do I cancel my appointment')).actions.some((a) => a.to === '/patient?tab=appointments'))
  assert.ok((await ask('where is my insurance claim')).actions.some((a) => a.to === '/patient?tab=insurance'))
  assert.ok((await ask('how do I download my data')).actions.some((a) => a.to === '/privacy'))
  assert.ok((await ask('reset my password')).actions.some((a) => a.to === '/forgot-password'))
  // every link the assistant can offer must point at a real dashboard tab or page
  const tabs = ['appointments', 'records', 'labs', 'billing', 'payments', 'insurance']
  for (const q of ['cancel', 'my records', 'lab report', 'pay my bill', 'insurance claim', 'privacy', 'sms reminders']) for (const a of (await ask(q)).actions) assert.ok(!a.to.startsWith('/patient?tab=') || tabs.includes(a.to.split('=')[1]), a.to)
  assert.ok((await ask('blah blah')).actions.length > 0)
  assert.equal((await call('POST', '/assistant', { message: '' })).status, 400)
  assert.equal((await call('POST', '/assistant', { message: 'x'.repeat(501) })).status, 400)
  assert.equal((await call('POST', '/assistant', { message: 42 })).status, 400)
  t('assistant: emergency first, no medical advice, correct routing, input validation')

  let limited = false
  for (let i = 0; i < 40 && !limited; i++) limited = (await call('POST', '/assistant', { message: 'hi' })).status === 429
  assert.ok(limited)
  t('assistant is rate limited')

  console.log(`\n${passed} checks passed`)
} catch (e) {
  console.error('\nFAILED:', e)
  process.exitCode = 1
} finally {
  server.close()
  setTimeout(() => process.exit(process.exitCode ?? 0), 100)
}
