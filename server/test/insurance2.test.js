// Insurance: provider registry, claim timeline, documents, partial approval, settlement and reconciliation.
import './setup.js'
import assert from 'node:assert/strict'
delete process.env.REDIS_URL
const { createApp } = await import('../src/app.js')
const { seed } = await import('../src/seed.js')
const { query, migrate } = await import('../src/db.js')
await seed()
const server = createApp().listen(0)
const base = `http://localhost:${server.address().port}/api`
async function call(method, path, body, token) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text()
  let json = null; try { json = JSON.parse(text) } catch { /* binary */ }
  return { status: res.status, body: json, text, headers: res.headers }
}
const login = async (email) => (await call('POST', '/auth/login', { email, password: 'Demo@1234' })).body.token
const raw = async (path, token) => fetch(base + path, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
const b64 = (s) => Buffer.from(s).toString('base64')
let passed = 0
const t = (n) => { passed++; console.log('  ok -', n) }

const p1 = await login('patient@carebridge.test'), admin = await login('admin@carebridge.test')
const p2 = (await call('POST', '/auth/register', { name: 'Other Pat', email: 'other2@x.test', password: 'Passw0rd99' })).body.token
const id1 = (await call('GET', '/auth/me', null, p1)).body.user.id, id2 = (await call('GET', '/auth/me', null, p2)).body.user.id
const doctorId = (await call('GET', '/doctors')).body[0].id
const monday = (() => { const d = new Date(); d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7)); return d.toISOString().slice(0, 10) })()
const times = ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '12:30']
let slot = 0, seq = 0
async function invoice(token, uid, total = 500) {
  const a = await call('POST', '/appointments', { doctorId, date: monday, time: times[slot++] }, token)
  assert.equal(a.status, 201, 'booking for test invoice')
  const [inv] = await query(`INSERT INTO invoices (number, appointment_id, patient_id) VALUES ($1,$2,$3) RETURNING id`, [`INV-I${++seq}`, a.body.id, uid])
  await query(`INSERT INTO invoice_items (invoice_id, description, amount) VALUES ($1,'Consultation',$2)`, [inv.id, total])
  return inv.id
}
const future = new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10)

try {
  // ---- providers ----
  assert.equal((await call('POST', '/insurance/providers', { name: 'Star Health' }, p1)).status, 403)
  const star = (await call('POST', '/insurance/providers', { name: 'Star Health' }, admin))
  assert.equal(star.status, 201); assert.equal(star.body.adapter, 'manual')
  const care = (await call('POST', '/insurance/providers', { name: 'Care Insure' }, admin)).body
  assert.equal((await call('POST', '/insurance/providers', { name: 'star health' }, admin)).status, 409)
  assert.equal((await call('POST', '/insurance/providers', { name: 'X', adapter: 'tpa_api' }, admin)).status, 400)  // no fake integrations
  assert.equal((await call('POST', '/insurance/providers', { name: '' }, admin)).status, 400)
  const pl = (await call('GET', '/insurance/providers', null, p1)).body
  assert.deepEqual(pl.adapters.map((a) => a.id), ['manual']); assert.equal(pl.providers.length, 2)
  assert.equal((await call('PATCH', `/insurance/providers/${care.id}`, { active: false }, admin)).body.active, false)
  assert.equal((await call('GET', '/insurance/providers', null, p1)).body.providers.length, 1)
  assert.equal((await call('GET', '/insurance/providers', null, admin)).body.providers.length, 2)
  assert.equal((await call('PUT', '/insurance/policy', { provider_id: care.id, policy_number: 'POL-1001', valid_until: future }, p1)).status, 400)  // inactive
  const pol = await call('PUT', '/insurance/policy', { provider_id: star.body.id, policy_number: 'POL-1001', member_id: 'M1', valid_until: future }, p1)
  assert.equal(pol.status, 200); assert.equal(pol.body.provider, 'Star Health'); assert.equal(pol.body.provider_id, star.body.id)
  t('insurer registry: admin-managed, unique names, only the manual adapter exists, inactive insurers cannot be picked')

  // ---- timeline ----
  const inv1 = await invoice(p1, id1, 500)
  assert.equal((await call('POST', '/insurance/claims', { invoiceId: inv1 }, p1)).body?.code, 'consent_required')
  await call('POST', '/privacy/consents', { purpose: 'insurance_sharing', granted: true }, p1)
  const cl = await call('POST', '/insurance/claims', { invoiceId: inv1 }, p1)
  assert.equal(cl.status, 201)
  const cid = cl.body.id
  let tl = (await call('GET', `/insurance/claims/${cid}/timeline`, null, p1)).body
  assert.deepEqual(tl.events.map((e) => e.event), ['submitted']); assert.equal(tl.events[0].amount, 500); assert.equal(tl.events[0].actor, 'patient')
  assert.equal((await call('GET', `/insurance/claims/${cid}/timeline`, null, p2)).status, 404)
  assert.equal((await call('GET', `/insurance/claims/${cid}/timeline`)).status, 401)
  assert.equal((await call('GET', `/insurance/claims/${cid}/timeline`, null, admin)).status, 200)
  t('every claim has a timeline visible to its patient and to admins only')

  // ---- documents ----
  const up = (token, file) => call('POST', `/insurance/claims/${cid}/documents`, { file }, token)
  const pdf = { name: 'bill 1.pdf', type: 'application/pdf', data: b64('%PDF-1.4 hospital bill') }
  const d1 = await up(p1, pdf)
  assert.equal(d1.status, 201); assert.equal(d1.body.file_name, 'bill 1.pdf')
  assert.equal((await up(p1, { ...pdf, type: 'text/html' })).status, 400)
  assert.equal((await up(p1, { ...pdf, data: 'not base64!!' })).status, 400)
  assert.equal((await up(p1, { ...pdf, data: Buffer.alloc(2 * 1024 * 1024).toString('base64') })).status, 413)
  assert.equal((await up(p2, pdf)).status, 404)
  for (let i = 0; i < 4; i++) assert.equal((await up(p1, pdf)).status, 201)
  assert.equal((await up(p1, pdf)).status, 409)                                                 // limit of 5
  const dl = await raw(`/insurance/claims/${cid}/documents/${d1.body.id}`, p1)
  assert.equal(dl.status, 200); assert.equal(Buffer.from(await dl.arrayBuffer()).toString(), '%PDF-1.4 hospital bill')
  assert.equal(dl.headers.get('x-content-type-options'), 'nosniff')
  assert.equal((await raw(`/insurance/claims/${cid}/documents/${d1.body.id}`, admin)).status, 200)
  assert.equal((await raw(`/insurance/claims/${cid}/documents/${d1.body.id}`, p2)).status, 404)
  assert.equal((await raw(`/insurance/claims/${cid}/documents/${d1.body.id}`)).status, 401)
  assert.equal((await call('GET', `/insurance/claims/${cid}/documents`, null, p1)).body.length, 5)
  assert.ok((await query(`SELECT 1 FROM audit_log WHERE action='download' AND entity='claim_document'`)).length)
  assert.equal((await call('GET', '/insurance/claims/mine', null, p1)).body[0].documents, 5)
  t('claim documents: type/size/count limits, owner and admin only, downloads audited')

  // ---- partial approval ----
  assert.equal((await call('POST', `/insurance/claims/${cid}/decide`, { decision: 'approve', approvedAmount: 600 }, admin)).status, 400)
  const dec = await call('POST', `/insurance/claims/${cid}/decide`, { decision: 'approve', approvedAmount: 300, note: 'Room rent capped' }, admin)
  assert.equal(dec.status, 200); assert.equal(dec.body.outcome, 'partially_approved'); assert.equal(dec.body.approved_amount, 300)
  tl = (await call('GET', `/insurance/claims/${cid}/timeline`, null, p1)).body
  assert.deepEqual(tl.events.map((e) => e.event), ['submitted', 'document_added', 'document_added', 'document_added', 'document_added', 'document_added', 'partially_approved'])
  assert.equal(tl.events.at(-1).detail, 'Room rent capped')
  assert.equal((await up(p1, pdf)).status, 409)                                                 // locked after the decision
  assert.equal((await call('GET', '/billing/mine', null, p1)).body.find((i) => i.id === inv1).payable, 200)
  t('partial approval is recorded with its reason, lowers what the patient pays, and locks documents')

  // ---- settlement and reconciliation ----
  assert.equal((await call('POST', `/insurance/claims/${cid}/settle`, { amount: 100, reference: 'UTR1' }, p1)).status, 403)
  assert.equal((await call('POST', `/insurance/claims/${cid}/settle`, { amount: 0, reference: 'UTR1' }, admin)).status, 400)
  assert.equal((await call('POST', `/insurance/claims/${cid}/settle`, { amount: 100 }, admin)).status, 400)
  assert.equal((await call('POST', `/insurance/claims/${cid}/settle`, { amount: 100, reference: 'UTR1' }, admin)).body.settled_amount, 100)
  const over = await call('POST', `/insurance/claims/${cid}/settle`, { amount: 250, reference: 'UTR2' }, admin)
  assert.equal(over.status, 409); assert.match(over.body.error, /200/)
  // a second approved, unsettled claim for the reconciliation view
  const inv2 = await invoice(p1, id1, 500)
  const c2 = (await call('POST', '/insurance/claims', { invoiceId: inv2 }, p1)).body
  assert.equal((await call('POST', `/insurance/claims/${c2.id}/settle`, { amount: 10, reference: 'X' }, admin)).status, 409)   // not approved yet
  await call('POST', `/insurance/claims/${c2.id}/decide`, { decision: 'approve' }, admin)
  assert.equal((await call('GET', `/insurance/claims/${c2.id}/timeline`, null, p1)).body.events.at(-1).event, 'approved')
  let rec = (await call('GET', '/insurance/reconciliation', null, admin)).body
  let row = rec.byProvider.find((x) => x.provider === 'Star Health')
  assert.deepEqual([row.claims, row.approved, row.settled, row.outstanding], [2, 800, 100, 700])
  assert.equal(rec.open.length, 2); assert.equal(rec.open[0].days, 0)
  assert.equal((await call('GET', '/insurance/reconciliation', null, p1)).status, 403)
  assert.equal((await call('POST', `/insurance/claims/${cid}/settle`, { amount: 200, reference: 'UTR3' }, admin)).status, 200)
  assert.equal((await call('POST', `/insurance/claims/${cid}/settle`, { amount: 1, reference: 'UTR4' }, admin)).status, 409)  // fully settled
  rec = (await call('GET', '/insurance/reconciliation', null, admin)).body
  assert.equal(rec.byProvider.find((x) => x.provider === 'Star Health').outstanding, 500); assert.equal(rec.open.length, 1)
  assert.ok(!(await call('GET', `/insurance/claims/${cid}/timeline`, null, p1)).body.events.some((e) => e.event === 'settlement_received'))
  assert.equal((await call('GET', `/insurance/claims/${cid}/timeline`, null, admin)).body.events.filter((e) => e.event === 'settlement_received').length, 2)
  t('settlements accumulate up to the approved amount, never beyond; reconciliation shows what each insurer still owes; patients do not see settlements')

  // ---- manual fallback with a free-text insurer, rejection, legacy backfill ----
  assert.equal((await call('PUT', '/insurance/policy', { provider: 'Local Mutual', policy_number: 'LM-2002', valid_until: future }, p2)).body.provider_id, null)
  await call('POST', '/privacy/consents', { purpose: 'insurance_sharing', granted: true }, p2)
  const inv3 = await invoice(p2, id2, 400)
  const c3 = (await call('POST', '/insurance/claims', { invoiceId: inv3 }, p2)).body
  await call('POST', `/insurance/claims/${c3.id}/decide`, { decision: 'reject', note: 'Not covered' }, admin)
  const e3 = (await call('GET', `/insurance/claims/${c3.id}/timeline`, null, p2)).body.events
  assert.deepEqual(e3.map((e) => e.event), ['submitted', 'rejected']); assert.equal(e3[1].detail, 'Not covered')
  assert.equal((await call('POST', '/insurance/claims', { invoiceId: inv3 }, p2)).status, 201)   // a rejected invoice can be claimed again
  const [pol2] = await query('SELECT id FROM insurance_policies WHERE user_id=$1', [id2])
  const inv4 = await invoice(p2, id2, 100)
  const [legacy] = await query(`INSERT INTO insurance_claims (invoice_id,policy_id,claimed_amount,approved_amount,status,decided_at) VALUES ($1,$2,100,100,'approved', now()) RETURNING id`, [inv4, pol2.id])
  await migrate(); await migrate()
  const ev = await query('SELECT event FROM claim_events WHERE claim_id=$1 ORDER BY id', [legacy.id])
  assert.deepEqual(ev.map((e) => e.event), ['submitted', 'approved'])                          // reconstructed once, not duplicated
  t('free-text insurers still work, rejections keep their reason, and older claims get a timeline without duplicates')

  // ---- consent is enforced, and withdrawing it stops further sharing ----
  const kinv4 = await invoice(p1, id1, 300)
  const kc4 = (await call('POST', '/insurance/claims', { invoiceId: kinv4 }, p1)).body
  await call('POST', '/privacy/consents', { purpose: 'insurance_sharing', granted: false }, p1)
  const blockedDoc = await call('POST', `/insurance/claims/${kc4.id}/documents`, { file: pdf }, p1)
  assert.equal(blockedDoc.status, 403); assert.equal(blockedDoc.body.code, 'consent_required')
  await call('POST', `/insurance/claims/${kc4.id}/decide`, { decision: 'reject' }, admin)
  const kinv5 = await invoice(p1, id1, 300)
  assert.equal((await call('POST', '/insurance/claims', { invoiceId: kinv5 }, p1)).status, 403)
  assert.equal((await query('SELECT count(*)::int AS n FROM insurance_claims WHERE invoice_id=$1', [kinv5]))[0].n, 0)
  await call('POST', '/privacy/consents', { purpose: 'insurance_sharing', granted: true }, p1)
  assert.equal((await call('POST', '/insurance/claims', { invoiceId: kinv5 }, p1)).status, 201)
  // a consent given for older wording no longer counts
  await query(`UPDATE consents SET version='0' WHERE user_id=(SELECT id FROM users WHERE email='patient@carebridge.test') AND purpose='insurance_sharing'`)
  const kinv6 = await invoice(p1, id1, 300)
  assert.equal((await call('POST', '/insurance/claims', { invoiceId: kinv6 }, p1)).status, 403)
  t('claims and claim documents need current insurer-sharing consent; withdrawing it blocks new sharing; outdated wording counts as no consent')
  console.log(`\n${passed} checks passed`)
} catch (e) { console.error('FAILED:', e); process.exitCode = 1 } finally { server.close(); process.exit(process.exitCode ?? 0) }
