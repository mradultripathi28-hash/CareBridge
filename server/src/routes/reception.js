// The front desk: today's queue, finding and registering patients, and taking payments.
// Deliberately narrow: no diagnoses, notes, health profile, visit reasons or invoice line items.
import { Router } from 'express'
import { query, one } from '../db.js'
import { HttpError, wrap, auth, toId, todayStr } from '../util.js'
import { audit } from '../services.js'
import { registerPatient } from './admin.js'

const r = Router()
r.use(auth('receptionist', 'admin'))

// Today's appointments with their place in the queue.
r.get('/today', wrap(async (_req, res) => {
  const date = todayStr()
  const rows = await query(`SELECT a.id, a.code, a.start_time, a.status, a.consult_mode, a.token_no, a.checked_in_at, a.called_at,
      a.patient_id, p.name AS patient_name, p.phone AS patient_phone, a.doctor_id, du.name AS doctor_name, dep.name AS department
    FROM appointments a JOIN users p ON p.id=a.patient_id JOIN doctors d ON d.id=a.doctor_id
    JOIN users du ON du.id=d.user_id JOIN departments dep ON dep.id=d.department_id
    WHERE a.date=$1 ORDER BY a.start_time, a.id`, [date])
  res.json({ date, appointments: rows })
}))

// Sends a waiting patient in to the doctor.
r.post('/call/:id', wrap(async (req, res) => {
  const id = toId(req.params.id)
  const done = await query(`UPDATE appointments SET called_at=now() WHERE id=$1 AND status='checked-in' AND date=$2 AND called_at IS NULL RETURNING id`, [id, todayStr()])
  if (!done.length) throw new HttpError(409, 'Only a patient who is waiting today can be called')
  await audit(req.user.id, 'patient_called', 'appointment', id)
  res.json({ ok: true })
}))

r.get('/patients', wrap(async (req, res) => {
  const q = `%${String(req.query.q ?? '').toLowerCase()}%`
  res.json(await query(`SELECT u.id, u.name, u.email, u.phone, u.active FROM users u
    WHERE u.role='patient' AND (lower(u.name) LIKE $1 OR lower(u.email) LIKE $1 OR coalesce(u.phone,'') LIKE $1)
    ORDER BY u.name LIMIT 100`, [q]))
}))

r.post('/patients', wrap(async (req, res) => {
  const { name, email, phone, dob, gender } = req.body ?? {}
  const u = await registerPatient({ name, email, phone, dob, gender }, req.user.id)
  res.status(201).json({ id: u.id, name: u.name, email: u.email, phone: u.phone })
}))

// Keeps the contact number current.
r.patch('/patients/:id', wrap(async (req, res) => {
  const phone = String(req.body?.phone ?? '').trim()
  if (!/^[0-9+\-\s]{7,20}$/.test(phone)) throw new HttpError(400, 'Enter a valid phone number')
  const u = await one(`UPDATE users SET phone=$1 WHERE id=$2 AND role='patient' RETURNING id, name, email, phone`, [phone, toId(req.params.id)])
  if (!u) throw new HttpError(404, 'Patient not found')
  await audit(req.user.id, 'patient_phone_updated', 'user', u.id)
  res.json(u)
}))

// Unpaid invoices that can be collected at the desk (totals only).
r.get('/invoices', wrap(async (_req, res) => {
  res.json(await query(`SELECT * FROM (
      SELECT i.id, i.number, to_char(i.created_at,'YYYY-MM-DD') AS date, u.name AS patient_name, u.phone AS patient_phone,
        greatest(coalesce((SELECT sum(amount) FROM invoice_items WHERE invoice_id=i.id),0)
          - coalesce((SELECT approved_amount FROM insurance_claims WHERE invoice_id=i.id AND status='approved'),0), 0)::int AS payable,
        EXISTS (SELECT 1 FROM insurance_claims WHERE invoice_id=i.id AND status='submitted') AS under_review
      FROM invoices i JOIN users u ON u.id=i.patient_id WHERE i.status='unpaid') x
    WHERE payable > 0 ORDER BY id DESC LIMIT 200`))
}))

export default r
