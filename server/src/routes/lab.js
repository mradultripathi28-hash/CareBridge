import { Router } from 'express'
import { query, one, tx } from '../db.js'
import { HttpError, wrap, auth, toId, APPT_SELECT } from '../util.js'
import { notify, audit } from '../services.js'
import { storage, readStored } from '../storage.js'

const r = Router()
const FILE_TYPES = { 'application/pdf': true, 'image/png': true, 'image/jpeg': true }
const MAX_FILE_BYTES = 1.5 * 1024 * 1024

const LAB_SELECT = `
  SELECT l.id, l.appointment_id, l.patient_id, l.doctor_id, l.test_name, l.notes, l.status, l.result_text,
         l.file_name, (l.file_name IS NOT NULL) AS has_file, l.created_at, l.completed_at,
         pu.name AS patient_name, du.name AS doctor_name,
         floor(extract(epoch from (now() - l.created_at)) / 3600)::int AS age_hours,
         (SELECT count(*)::int FROM lab_result_history h WHERE h.lab_request_id = l.id) AS amendments,
         (SELECT max(h.created_at) FROM lab_result_history h WHERE h.lab_request_id = l.id) AS amended_at
  FROM lab_requests l
  JOIN users pu ON pu.id = l.patient_id
  JOIN doctors d ON d.id = l.doctor_id JOIN users du ON du.id = d.user_id`

// Doctor requests a test for one of their own appointments.
r.post('/', auth('doctor'), wrap(async (req, res) => {
  const { appointmentId, testName, notes } = req.body ?? {}
  const a = await one(`${APPT_SELECT} WHERE a.id = $1`, [toId(appointmentId)])
  if (!a || a.doctor_user_id !== req.user.id) throw new HttpError(404, 'Appointment not found')
  if (a.status === 'cancelled') throw new HttpError(409, 'Appointment is cancelled')
  const name = String(testName ?? '').trim()
  if (!name || name.length > 200) throw new HttpError(400, 'Test name is required (max 200 characters)')
  const [l] = await query(`INSERT INTO lab_requests (appointment_id,doctor_id,patient_id,test_name,notes) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [a.id, a.doctor_id, a.patient_id, name, String(notes ?? '').slice(0, 1000)])
  await notify(a.patient_id, 'lab', 'Lab test requested', `${name} was requested by ${a.doctor_name}.`)
  res.status(201).json(await one(`${LAB_SELECT} WHERE l.id=$1`, [l.id]))
}))

r.get('/mine', auth('patient'), wrap(async (req, res) => {
  res.json(await query(`${LAB_SELECT} WHERE l.patient_id=$1 ORDER BY l.id DESC`, [req.user.id]))
}))

r.get('/doctor', auth('doctor'), wrap(async (req, res) => {
  res.json(await query(`${LAB_SELECT} WHERE du.id=$1 ORDER BY l.id DESC LIMIT 200`, [req.user.id]))
}))

// Lab staff (and admins) work the queue. Waiting requests come oldest first; `q` searches patient or test name.
const OVERDUE_HOURS = 24
r.get('/summary', auth('lab', 'admin'), wrap(async (_req, res) => {
  const s = await one(`SELECT count(*) FILTER (WHERE status='requested')::int AS waiting,
      count(*) FILTER (WHERE status='requested' AND created_at < now() - interval '${OVERDUE_HOURS} hours')::int AS overdue,
      count(*) FILTER (WHERE status='completed' AND completed_at >= date_trunc('day', now()))::int AS completed_today,
      count(*) FILTER (WHERE status='completed' AND completed_at >= now() - interval '7 days')::int AS completed_7d,
      floor(extract(epoch from (now() - min(created_at) FILTER (WHERE status='requested'))) / 3600)::int AS oldest_hours
    FROM lab_requests`)
  res.json({ ...s, overdueAfterHours: OVERDUE_HOURS })
}))
r.get('/queue', auth('lab', 'admin'), wrap(async (req, res) => {
  const status = req.query.status ? String(req.query.status) : null
  if (status && !['requested', 'completed'].includes(status)) throw new HttpError(400, 'status must be requested or completed')
  const q = String(req.query.q ?? '').trim().toLowerCase().slice(0, 60)
  const where = [], params = []
  if (status) { params.push(status); where.push(`l.status=$${params.length}`) }
  if (q) { params.push(`%${q}%`); where.push(`(lower(pu.name) LIKE $${params.length} OR lower(l.test_name) LIKE $${params.length})`) }
  const order = status === 'requested' ? 'l.created_at ASC' : 'l.id DESC'
  res.json((await query(`${LAB_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${order} LIMIT 200`, params))
    .map((l) => ({ ...l, overdue: l.status === 'requested' && l.age_hours >= OVERDUE_HOURS })))
}))

// Validates an uploaded report file; returns the parts to store.
function parseFile(file) {
  if (!file) return { name: null, type: null, data: null }
  if (!FILE_TYPES[file.type]) throw new HttpError(400, 'Only PDF, PNG or JPEG files are allowed')
  const b64 = String(file.data ?? '')
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new HttpError(400, 'Invalid file data')
  if (b64.length * 0.75 > MAX_FILE_BYTES) throw new HttpError(413, 'File is too large (max 1.5 MB)')
  return { name: String(file.name ?? 'report').replace(/[^\w.\- ]/g, '_').slice(0, 100), type: file.type, data: b64 }
}

r.post('/:id/result', auth('lab', 'admin'), wrap(async (req, res) => {
  const l = await one(`${LAB_SELECT} WHERE l.id=$1`, [Number(req.params.id)])
  if (!l) throw new HttpError(404, 'Lab request not found')
  if (l.status === 'completed') throw new HttpError(409, 'This result is already published. Use "Correct result" so the change is recorded and the patient is told.')
  const { resultText, file } = req.body ?? {}
  const text = String(resultText ?? '').trim()
  if (!text && !file) throw new HttpError(400, 'Enter a result or attach a file')
  if (text.length > 4000) throw new HttpError(400, 'Result text too long')
  const f = parseFile(file)
  let key = null
  const store = storage()
  if (f.data && store) { key = await store.put(Buffer.from(f.data, 'base64')); f.data = null }
  await query(`UPDATE lab_requests SET status='completed', result_text=$1, file_name=$2, file_type=$3, file_data=$4, file_key=$5, completed_at=now() WHERE id=$6`,
    [text || null, f.name, f.type, f.data, key, l.id])
  await notify(l.patient_id, 'lab', 'Lab report ready', `Your ${l.test_name} result is available.`)
  const [d] = await query('SELECT user_id FROM doctors WHERE id=$1', [l.doctor_id])
  await notify(d.user_id, 'lab', 'Lab result received', `${l.patient_name}: ${l.test_name}.`)
  res.json(await one(`${LAB_SELECT} WHERE l.id=$1`, [l.id]))
}))

// Corrects a published result. The previous version (text and file) is kept in the history, never deleted; patient and doctor are told.
r.post('/:id/amend', auth('lab', 'admin'), wrap(async (req, res) => {
  const l = await one(`${LAB_SELECT} WHERE l.id=$1`, [toId(req.params.id)])
  if (!l) throw new HttpError(404, 'Lab request not found')
  if (l.status !== 'completed') throw new HttpError(409, 'Only a published result can be corrected')
  const reason = String(req.body?.reason ?? '').trim()
  if (reason.length < 5 || reason.length > 300) throw new HttpError(400, 'Please say why the result is being corrected (5-300 characters)')
  const text = String(req.body?.resultText ?? '').trim()
  if (text.length > 4000) throw new HttpError(400, 'Result text too long')
  const f = req.body?.file ? parseFile(req.body.file) : null
  const cur = await one('SELECT result_text, file_name, file_type, file_data, file_key FROM lab_requests WHERE id=$1', [l.id])
  if (!text && !f && !cur.file_name) throw new HttpError(400, 'Enter the corrected result or attach a file')
  if (text === (cur.result_text ?? '') && !f) throw new HttpError(400, 'Nothing has changed')
  const store = storage()
  let key = null
  if (f?.data && store) { key = await store.put(Buffer.from(f.data, 'base64')); f.data = null }
  await tx(async (t) => {
    await t(`INSERT INTO lab_result_history (lab_request_id,result_text,file_name,file_type,file_data,file_key,reason,amended_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [l.id, cur.result_text, cur.file_name, cur.file_type, cur.file_data, cur.file_key, reason, req.user.id])
    if (f) await t(`UPDATE lab_requests SET result_text=$1, file_name=$2, file_type=$3, file_data=$4, file_key=$5 WHERE id=$6`, [text || null, f.name, f.type, f.data, key, l.id])
    else await t(`UPDATE lab_requests SET result_text=$1 WHERE id=$2`, [text || null, l.id])
  })
  await audit(req.user.id, 'lab_amended', 'lab_request', l.id)
  await notify(l.patient_id, 'lab', 'Lab report corrected', `Your ${l.test_name} result was corrected: ${reason}`)
  const [d] = await query('SELECT user_id FROM doctors WHERE id=$1', [l.doctor_id])
  await notify(d.user_id, 'lab', 'Lab result corrected', `${l.patient_name}: ${l.test_name}. ${reason}`)
  res.json(await one(`${LAB_SELECT} WHERE l.id=$1`, [l.id]))
}))

r.get('/:id/history', auth('lab', 'admin'), wrap(async (req, res) => {
  res.json(await query(`SELECT h.id, h.result_text AS previous_text, h.file_name AS previous_file, (h.file_name IS NOT NULL) AS has_file, h.reason, h.created_at, u.name AS amended_by
    FROM lab_result_history h LEFT JOIN users u ON u.id=h.amended_by WHERE h.lab_request_id=$1 ORDER BY h.id DESC`, [toId(req.params.id)]))
}))
r.get('/:id/history/:hid/file', auth('lab', 'admin'), wrap(async (req, res) => {
  const h = await one(`SELECT file_name, file_type, file_data, file_key FROM lab_result_history WHERE id=$1 AND lab_request_id=$2`, [toId(req.params.hid), toId(req.params.id)])
  if (!h || !(h.file_data || h.file_key)) throw new HttpError(404, 'File not found')
  await audit(req.user.id, 'download', 'lab_file_history', toId(req.params.hid))
  res.set({ 'Content-Type': h.file_type, 'Content-Disposition': `attachment; filename="${h.file_name}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' })
  res.send(h.file_key ? await readStored(h.file_key) : Buffer.from(h.file_data, 'base64'))
}))

// Authorized download: owning patient, requesting doctor, lab staff or admin. Audited.
r.get('/:id/file', auth(), wrap(async (req, res) => {
  const l = await one(`SELECT l.patient_id, l.file_name, l.file_type, l.file_data, l.file_key, du.id AS doctor_user_id
    FROM lab_requests l JOIN doctors d ON d.id=l.doctor_id JOIN users du ON du.id=d.user_id WHERE l.id=$1`, [Number(req.params.id)])
  const allowed = l && (l.file_data || l.file_key) && (['admin', 'lab'].includes(req.user.role) || l.patient_id === req.user.id || l.doctor_user_id === req.user.id)
  if (!allowed) throw new HttpError(404, 'File not found')
  await audit(req.user.id, 'download', 'lab_file', Number(req.params.id))
  res.set({
    'Content-Type': l.file_type,
    'Content-Disposition': `attachment; filename="${l.file_name}"`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  })
  res.send(l.file_key ? await readStored(l.file_key) : Buffer.from(l.file_data, 'base64'))
}))

export default r
