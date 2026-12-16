import { Router } from 'express'
import { query, one } from '../db.js'
import { HttpError, wrap, auth, toId, APPT_SELECT } from '../util.js'
import { notify, audit } from '../services.js'
import { storage, readStored } from '../storage.js'

const r = Router()
const FILE_TYPES = { 'application/pdf': true, 'image/png': true, 'image/jpeg': true }
const MAX_FILE_BYTES = 1.5 * 1024 * 1024

const LAB_SELECT = `
  SELECT l.id, l.appointment_id, l.patient_id, l.doctor_id, l.test_name, l.notes, l.status, l.result_text,
         l.file_name, (l.file_name IS NOT NULL) AS has_file, l.created_at, l.completed_at,
         pu.name AS patient_name, du.name AS doctor_name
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

// Lab staff (and admins) work the queue.
r.get('/queue', auth('lab', 'admin'), wrap(async (req, res) => {
  const status = req.query.status
  res.json(status
    ? await query(`${LAB_SELECT} WHERE l.status=$1 ORDER BY l.id DESC LIMIT 200`, [String(status)])
    : await query(`${LAB_SELECT} ORDER BY l.id DESC LIMIT 200`))
}))

r.post('/:id/result', auth('lab', 'admin'), wrap(async (req, res) => {
  const l = await one(`${LAB_SELECT} WHERE l.id=$1`, [Number(req.params.id)])
  if (!l) throw new HttpError(404, 'Lab request not found')
  const { resultText, file } = req.body ?? {}
  const text = String(resultText ?? '').trim()
  if (!text && !file) throw new HttpError(400, 'Enter a result or attach a file')
  if (text.length > 4000) throw new HttpError(400, 'Result text too long')
  let f = { name: null, type: null, data: null }
  if (file) {
    if (!FILE_TYPES[file.type]) throw new HttpError(400, 'Only PDF, PNG or JPEG files are allowed')
    const b64 = String(file.data ?? '')
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new HttpError(400, 'Invalid file data')
    if (b64.length * 0.75 > MAX_FILE_BYTES) throw new HttpError(413, 'File is too large (max 1.5 MB)')
    f = { name: String(file.name ?? 'report').replace(/[^\w.\- ]/g, '_').slice(0, 100), type: file.type, data: b64 }
  }
  let key = null
  const store = storage()
  if (f.data && store) { key = await store.put(Buffer.from(f.data, 'base64')); f.data = null }
  const old = await one('SELECT file_key FROM lab_requests WHERE id=$1', [l.id])
  await query(`UPDATE lab_requests SET status='completed', result_text=$1, file_name=$2, file_type=$3, file_data=$4, file_key=$5, completed_at=now() WHERE id=$6`,
    [text || null, f.name, f.type, f.data, key, l.id])
  if (old?.file_key && store) await store.remove(old.file_key).catch(() => {}) // replaced file
  await notify(l.patient_id, 'lab', 'Lab report ready', `Your ${l.test_name} result is available.`)
  const [d] = await query('SELECT user_id FROM doctors WHERE id=$1', [l.doctor_id])
  await notify(d.user_id, 'lab', 'Lab result received', `${l.patient_name}: ${l.test_name}.`)
  res.json(await one(`${LAB_SELECT} WHERE l.id=$1`, [l.id]))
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
