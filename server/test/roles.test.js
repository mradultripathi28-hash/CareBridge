// Staff roles, file storage outside the database, and the audit-log viewer.
import './setup.js'
import { mkdtempSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
const dir = mkdtempSync(path.join(tmpdir(), 'cb-files-'))
process.env.STORAGE_DRIVER = 'disk'
process.env.STORAGE_DIR = dir
import assert from 'node:assert/strict'
import { createApp } from '../src/app.js'
import { seed } from '../src/seed.js'
import { mailer } from '../src/services.js'
import { query } from '../src/db.js'

await seed()
const server = createApp().listen(0)
const base = `http://localhost:${server.address().port}/api`
async function call(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, headers: res.headers, body: await res.json().catch(() => null), res }
}
const login = async (email, password = 'Demo@1234') => (await call('POST', '/auth/login', { email, password })).body.token
const nextMonday = () => { const d = new Date(); d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7)); return d.toISOString().slice(0, 10) }
let passed = 0
const t = (name) => { passed++; console.log('  ok -', name) }
const mails = []
mailer.send = async (to, subject, text) => { mails.push({ to, subject, text }) }

try {
  const admin = await login('admin@carebridge.test')
  const patient = await login('patient@carebridge.test')
  const doctor = await login('doctor@carebridge.test')
  const lab = await login('lab@carebridge.test')
  const pharm = await login('pharmacy@carebridge.test')
  const stranger = (await call('POST', '/auth/register', { name: 'Str Anger', email: 'str@x.test', password: 'Passw0rd99' })).body.token

  // ---- role boundaries ----
  assert.equal((await call('GET', '/lab/queue', null, lab)).status, 200)
  assert.equal((await call('GET', '/pharmacy/medicines', null, pharm)).status, 200)
  for (const [tok, path] of [[lab, '/pharmacy/medicines'], [pharm, '/lab/queue'], [lab, '/admin/stats'], [pharm, '/admin/stats'], [lab, '/billing'], [pharm, '/billing'],
    [lab, '/insurance/claims'], [pharm, '/insurance/claims'], [lab, '/admin/audit'], [pharm, '/admin/audit'], [lab, '/admin/reports/summary'], [lab, '/doctor/appointments']])
    assert.equal((await call('GET', path, null, tok)).status, 403, `${path} must be forbidden`)
  assert.equal((await call('POST', '/appointments', { doctorId: 1, date: nextMonday(), time: '09:00' }, lab)).status, 403)
  assert.equal((await call('GET', '/records/mine', null, lab)).status === 200, false)
  t('lab and pharmacist reach only their own area (no billing, insurance, admin, reports or records)')

  // ---- staff management ----
  assert.equal((await call('POST', '/admin/staff', { name: 'X', email: 'x@y.test', role: 'lab' }, patient)).status, 403)
  assert.equal((await call('POST', '/admin/staff', { name: 'X', email: 'x@y.test', role: 'admin' }, admin)).status, 400)
  assert.equal((await call('POST', '/admin/staff', { name: 'X', email: 'lab@carebridge.test', role: 'lab' }, admin)).status, 409)
  const created = await call('POST', '/admin/staff', { name: 'New Tech', email: 'newtech@x.test', role: 'lab' }, admin)
  assert.equal(created.status, 201); assert.equal(created.body.role, 'lab')
  const invite = mails.find((m) => m.to === 'newtech@x.test')
  assert.ok(invite && /reset-password\?token=[0-9a-f]{64}/.test(invite.text))
  assert.equal((await call('POST', '/auth/login', { email: 'newtech@x.test', password: 'anything1' })).status, 401)
  const inviteToken = invite.text.match(/token=([0-9a-f]{64})/)[1]
  assert.equal((await call('POST', '/auth/reset-password', { token: inviteToken, password: 'TechPass99' })).status, 200)
  const techTok = await login('newtech@x.test', 'TechPass99')
  assert.equal((await call('GET', '/lab/queue', null, techTok)).status, 200)
  t('admin invites staff by email; they set their own password; no password is ever chosen by the admin')

  assert.equal((await call('PATCH', `/admin/staff/${created.body.id}`, { active: false }, admin)).status, 200)
  assert.equal((await call('GET', '/lab/queue', null, techTok)).status, 401)
  assert.equal((await call('POST', '/auth/login', { email: 'newtech@x.test', password: 'TechPass99' })).status, 403)
  assert.equal((await call('PATCH', `/admin/staff/${created.body.id}`, { active: true }, admin)).status, 200)
  assert.equal((await call('GET', '/lab/queue', null, techTok)).status, 200)
  const patientRow = (await call('GET', '/auth/me', null, patient)).body.user
  assert.equal((await call('PATCH', `/admin/staff/${patientRow.id}`, { active: false }, admin)).status, 404) // cannot deactivate non-staff here
  t('deactivation locks a staff member out immediately and is reversible; only staff accounts can be toggled')

  // ---- lab files outside the database ----
  const docs = (await call('GET', '/doctors')).body
  const asha = docs.find((d) => d.name === 'Dr. Asha Verma')
  const appt = (await call('POST', '/appointments', { doctorId: asha.id, date: nextMonday(), time: '10:00' }, patient)).body
  const lr = await call('POST', '/lab', { appointmentId: appt.id, testName: 'CBC' }, doctor)
  assert.equal(lr.status, 201)
  const bytes = Buffer.from('%PDF-1.4 fake pdf body for test')
  const up = await call('POST', `/lab/${lr.body.id}/result`, { resultText: 'Normal', file: { name: 'cbc.pdf', type: 'application/pdf', data: bytes.toString('base64') } }, lab)
  assert.equal(up.status, 200)
  const row = (await query('SELECT file_data, file_key FROM lab_requests WHERE id=$1', [lr.body.id]))[0]
  assert.equal(row.file_data, null); assert.match(row.file_key, /^[0-9a-f]{32}$/)
  assert.ok(existsSync(path.join(dir, row.file_key)))
  for (const [tok, expect] of [[patient, 200], [doctor, 200], [lab, 200], [admin, 200], [stranger, 404], [pharm, 404]]) {
    const r = await fetch(`${base}/lab/${lr.body.id}/file`, { headers: { Authorization: `Bearer ${tok}` } })
    assert.equal(r.status, expect, `download expected ${expect}`)
    if (expect === 200) { assert.equal(r.headers.get('x-content-type-options'), 'nosniff'); assert.deepEqual(Buffer.from(await r.arrayBuffer()), bytes) }
  }
  // a published result cannot be silently replaced; a correction keeps the old file in the history
  const again = await call('POST', `/lab/${lr.body.id}/result`, { resultText: 'Revised', file: { name: 'cbc2.pdf', type: 'application/pdf', data: Buffer.from('%PDF second').toString('base64') } }, lab)
  assert.equal(again.status, 409)
  const fix = await call('POST', `/lab/${lr.body.id}/amend`, { reason: 'Wrong file attached', resultText: 'Revised', file: { name: 'cbc2.pdf', type: 'application/pdf', data: Buffer.from('%PDF second').toString('base64') } }, lab)
  assert.equal(fix.status, 200); assert.equal(fix.body.amendments, 1)
  assert.ok(existsSync(path.join(dir, row.file_key))); assert.equal(readdirSync(dir).length, 2)
  t('lab files live outside the database, are served only to owner/doctor/lab/admin, and corrections keep the old file')

  // legacy rows (file stored in the database before) still download
  const legacy = await call('POST', `/lab`, { appointmentId: appt.id, testName: 'Old' }, doctor)
  await query(`UPDATE lab_requests SET status='completed', file_name='old.pdf', file_type='application/pdf', file_data=$1 WHERE id=$2`, [Buffer.from('%PDF old').toString('base64'), legacy.body.id])
  assert.equal((await call('GET', `/lab/${legacy.body.id}/file`, null, patient)).status, 200)
  t('files stored in the database by earlier versions still download')

  // ---- audit viewer ----
  assert.equal((await call('GET', '/admin/audit', null, patient)).status, 403)
  const all = (await call('GET', '/admin/audit', null, admin)).body
  assert.ok(all.rows.length > 0 && all.actions.includes('login') && all.actions.includes('staff_created') && all.actions.includes('download'))
  assert.ok(all.rows.every((r) => !('token' in r) && !('password' in r)))
  const f1 = (await call('GET', '/admin/audit?action=staff_created', null, admin)).body.rows
  assert.ok(f1.length === 1 && f1[0].user_name === 'Hospital Admin')
  const f2 = (await call('GET', '/admin/audit?user=lab%40carebridge', null, admin)).body.rows
  assert.ok(f2.length > 0 && f2.every((r) => r.user_id === f2[0].user_id))
  assert.equal((await call('GET', '/admin/audit?from=nope', null, admin)).status, 400)
  const today = new Date().toISOString().slice(0, 10)
  assert.ok((await call('GET', `/admin/audit?from=${today}&to=${today}`, null, admin)).body.rows.length > 0)
  const page1 = (await call('GET', '/admin/audit?limit=2', null, admin)).body
  assert.equal(page1.rows.length, 2); assert.ok(page1.next)
  const page2 = (await call('GET', `/admin/audit?limit=2&before=${page1.next}`, null, admin)).body
  assert.ok(page2.rows.every((r) => r.id < page1.next))
  assert.equal((await call('GET', "/admin/audit?action=' OR 1=1 --", null, admin)).body.rows.length, 0)
  t('audit viewer: admin-only, filterable, paged, injection-safe; staff changes and downloads are recorded')

  console.log(`\n${passed} checks passed`)
} catch (e) {
  console.error('FAILED:', e)
  process.exitCode = 1
} finally {
  server.close()
  process.exit(process.exitCode ?? 0)
}
