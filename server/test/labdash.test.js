// Lab dashboard: summary, searchable oldest-first queue, publish-once rule, corrections with history.
import './setup.js'
import assert from 'node:assert/strict'
delete process.env.REDIS_URL
const { createApp } = await import('../src/app.js')
const { seed } = await import('../src/seed.js')
const { query } = await import('../src/db.js')
await seed()
const server = createApp().listen(0)
const base = `http://localhost:${server.address().port}/api`
async function call(m, p, b, tk, raw = false) {
  const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: b ? JSON.stringify(b) : undefined })
  if (raw) return r
  return { status: r.status, body: await r.json().catch(() => null) }
}
const login = async (e) => (await call('POST', '/auth/login', { email: e, password: 'Demo@1234' })).body.token
let passed = 0
const t = (n) => { passed++; console.log('  ok -', n) }
const addDays = (n) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const b64 = (s) => Buffer.from(s).toString('base64')
try {
  const lab = await login('lab@carebridge.test'), doctor = await login('doctor@carebridge.test'), patient = await login('patient@carebridge.test'), pharm = await login('pharmacy@carebridge.test'), admin = await login('admin@carebridge.test')
  const me = (await query(`SELECT d.id FROM doctors d JOIN users u ON u.id=d.user_id WHERE u.email='doctor@carebridge.test'`))[0].id
  let slot
  for (let i = 2; i < 16 && !slot; i++) { const s = (await call('GET', `/doctors/${me}/slots?date=${addDays(i)}`)).body; const ok = s.find((x) => x.available); if (ok) slot = { date: addDays(i), time: ok.time } }
  const appt = (await call('POST', '/appointments', { doctorId: me, date: slot.date, time: slot.time }, patient)).body
  const mk = async (name) => (await call('POST', '/lab', { appointmentId: appt.id, testName: name }, doctor)).body.id
  const [a, b, c] = [await mk('Lipid profile'), await mk('CBC'), await mk('Thyroid panel')]

  // ---- summary + queue ----
  for (const tk of [patient, doctor, pharm]) assert.equal((await call('GET', '/lab/summary', null, tk)).status, 403)
  let s = (await call('GET', '/lab/summary', null, lab)).body
  assert.equal(s.waiting, 3); assert.equal(s.overdue, 0); assert.equal(s.completed_today, 0)
  await query(`UPDATE lab_requests SET created_at = now() - interval '30 hours' WHERE id=$1`, [b])   // CBC has waited 30 h
  await query(`UPDATE lab_requests SET created_at = now() - interval '2 hours' WHERE id=$1`, [a])
  s = (await call('GET', '/lab/summary', null, lab)).body
  assert.equal(s.overdue, 1); assert.ok(s.oldest_hours >= 30)
  const q = (await call('GET', '/lab/queue?status=requested', null, lab)).body
  assert.deepEqual(q.map((x) => x.test_name), ['CBC', 'Lipid profile', 'Thyroid panel'])          // oldest first
  assert.equal(q[0].overdue, true); assert.equal(q[1].overdue, false)
  assert.deepEqual((await call('GET', '/lab/queue?q=lipid', null, lab)).body.map((x) => x.test_name), ['Lipid profile'])
  assert.equal((await call('GET', '/lab/queue?q=' + encodeURIComponent(q[0].patient_name.slice(0, 3)), null, lab)).body.length, 3)
  assert.equal((await call('GET', '/lab/queue?status=bogus', null, lab)).status, 400)
  assert.equal((await call('GET', '/lab/queue', null, doctor)).status, 403)
  t('summary counts waiting/overdue/completed; the queue is oldest-first, searchable and flags overdue requests')

  // ---- publish once ----
  assert.equal((await call('POST', `/lab/${a}/result`, { resultText: 'LDL 110' }, lab)).status, 200)
  assert.equal((await call('POST', `/lab/${a}/result`, { resultText: 'LDL 999' }, lab)).status, 409)
  assert.equal((await call('GET', '/lab/summary', null, lab)).body.completed_today, 1)
  t('a published result cannot be overwritten through the publish route')

  // ---- corrections ----
  const amend = (body, tk = lab, id = a) => call('POST', `/lab/${id}/amend`, body, tk)
  assert.equal((await amend({ reason: 'typo', resultText: 'LDL 101' }, patient)).status, 403)
  assert.equal((await amend({ reason: 'typo', resultText: 'LDL 101' }, doctor)).status, 403)
  assert.equal((await amend({ reason: 'x', resultText: 'LDL 101' })).status, 400)                      // reason too short
  assert.equal((await amend({ reason: 'Transcription error', resultText: 'LDL 110' })).status, 400)    // nothing changed
  assert.equal((await amend({ reason: 'Not published yet', resultText: 'x' }, lab, c)).status, 409)    // only published results
  const fixed = await amend({ reason: 'Transcription error', resultText: 'LDL 101', file: { name: 'lipid v2.pdf', type: 'application/pdf', data: b64('%PDF v2') } })
  assert.equal(fixed.status, 200); assert.equal(fixed.body.result_text, 'LDL 101'); assert.equal(fixed.body.amendments, 1); assert.ok(fixed.body.amended_at)
  const fixed2 = await amend({ reason: 'Units were wrong', resultText: 'LDL 101 mg/dL' })                  // text only keeps the current file
  assert.equal(fixed2.status, 200); assert.equal(fixed2.body.file_name, 'lipid v2.pdf'); assert.equal(fixed2.body.amendments, 2)
  const hist = (await call('GET', `/lab/${a}/history`, null, lab)).body
  assert.equal(hist.length, 2); assert.equal(hist[1].previous_text, 'LDL 110'); assert.equal(hist[0].previous_text, 'LDL 101'); assert.equal(hist[1].reason, 'Transcription error')
  assert.equal((await call('GET', `/lab/${a}/history`, null, patient)).status, 403)
  assert.equal(JSON.stringify(hist).includes('file_data'), false)
  t('corrections need a reason and a real change, keep every earlier version, and are refused for patients and doctors')

  // old file stays downloadable from history only for lab/admin, and is audited
  const withFile = await call('POST', `/lab/${b}/result`, { resultText: 'ok', file: { name: 'cbc.pdf', type: 'application/pdf', data: b64('%PDF original') } }, lab)
  assert.equal(withFile.status, 200)
  await amend({ reason: 'Wrong report attached', file: { name: 'cbc2.pdf', type: 'application/pdf', data: b64('%PDF corrected') }, resultText: 'ok' }, lab, b)
  const h2 = (await call('GET', `/lab/${b}/history`, null, admin)).body[0]
  const old = await call('GET', `/lab/${b}/history/${h2.id}/file`, null, lab, true)
  assert.equal(old.status, 200); assert.equal(Buffer.from(await old.arrayBuffer()).toString(), '%PDF original')
  assert.equal((await call('GET', `/lab/${b}/history/${h2.id}/file`, null, patient, true)).status, 403)
  const cur = await call('GET', `/lab/${b}/file`, null, patient, true)
  assert.equal(Buffer.from(await cur.arrayBuffer()).toString(), '%PDF corrected')
  assert.ok((await query(`SELECT 1 FROM audit_log WHERE action='lab_amended'`)).length && (await query(`SELECT 1 FROM audit_log WHERE action='download' AND entity='lab_file_history'`)).length)
  t('the replaced report file is kept, downloadable from history by lab/admin only; patients get the current one; changes are audited')

  // patient and doctor are told
  const notes = await query(`SELECT user_id, title FROM notifications WHERE title LIKE '%corrected%'`)
  assert.ok(notes.length >= 4)
  const mine = (await call('GET', '/lab/mine', null, patient)).body.find((x) => x.id === a)
  assert.equal(mine.amendments, 2); assert.ok(mine.amended_at)
  t('patient and doctor are notified and can see that a result was corrected')
  console.log(`\n${passed} checks passed`)
} catch (e) { console.error('FAILED:', e); process.exitCode = 1 } finally { server.close(); process.exit(process.exitCode ?? 0) }
