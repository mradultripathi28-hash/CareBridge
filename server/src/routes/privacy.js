import { Router } from 'express'
import { query, one } from '../db.js'
import { HttpError, wrap, auth } from '../util.js'
import { audit } from '../services.js'
import { rateLimit } from '../security.js'
import { PURPOSES, currentConsents } from '../consent.js'

// Patient self-service privacy: consent choices and a download of everything the app holds about the patient.
const r = Router()
const exportLimit = rateLimit({ name: 'export', windowMs: 60 * 60 * 1000, max: Number(process.env.EXPORT_RATE_MAX ?? 5), key: (req) => `u${req.user?.id ?? req.ip}`, message: 'You can download your data a few times an hour. Please try later.' })

r.get('/consents', auth('patient'), wrap(async (req, res) => {
  res.json(await currentConsents(req.user.id))
}))

// Grant or withdraw. Every change is a new row, so the history is kept. The privacy notice is a condition of using the service.
r.post('/consents', auth('patient'), wrap(async (req, res) => {
  const { purpose, granted } = req.body ?? {}
  const def = PURPOSES[purpose]
  if (!def) throw new HttpError(400, 'Unknown purpose')
  if (typeof granted !== 'boolean') throw new HttpError(400, 'granted must be true or false')
  if (def.required && !granted) throw new HttpError(409, 'The privacy notice is needed to use CareBridge. To stop using the service, ask the clinic to close your account.')
  const cur = (await currentConsents(req.user.id)).find((c) => c.purpose === purpose)
  if (cur.granted !== granted || cur.version !== def.version) {
    await query('INSERT INTO consents (user_id, purpose, version, granted) VALUES ($1,$2,$3,$4)', [req.user.id, purpose, def.version, granted])
    await audit(req.user.id, granted ? 'consent_granted' : 'consent_withdrawn', 'consent', null)
  }
  res.json(await currentConsents(req.user.id))
}))

// Machine-readable copy of the patient's own data (JSON). Lab/claim files are listed by name, not embedded.
r.get('/export', auth('patient'), exportLimit, wrap(async (req, res) => {
  const id = req.user.id
  const me = await one('SELECT id, name, email, phone, abha_number, abha_address, created_at FROM users WHERE id=$1', [id])
  const consultations = await query(`SELECT c.id, c.appointment_id, c.symptoms, c.diagnosis, c.notes, c.treatment_plan, c.follow_up_date, c.finalized_at, du.name AS doctor
    FROM consultations c JOIN doctors d ON d.id=c.doctor_id JOIN users du ON du.id=d.user_id WHERE c.patient_id=$1 ORDER BY c.id`, [id])
  for (const c of consultations) c.prescriptions = await query('SELECT medicine, dosage, frequency, duration, instructions FROM prescription_items WHERE consultation_id=$1 ORDER BY id', [c.id])
  const invoices = await query('SELECT id, number, kind, status, created_at, paid_at FROM invoices WHERE patient_id=$1 ORDER BY id', [id])
  for (const i of invoices) {
    i.items = await query('SELECT description, amount FROM invoice_items WHERE invoice_id=$1 ORDER BY id', [i.id])
    i.payments = await query('SELECT amount, method, txn_id, created_at FROM payments WHERE invoice_id=$1 ORDER BY id', [i.id])
  }
  const claims = await query(`SELECT c.id, i.number AS invoice, c.claimed_amount, c.approved_amount, c.status, c.note, c.created_at, c.decided_at FROM insurance_claims c JOIN invoices i ON i.id=c.invoice_id WHERE i.patient_id=$1 ORDER BY c.id`, [id])
  for (const c of claims) {
    c.events = await query('SELECT event, amount, detail, created_at FROM claim_events WHERE claim_id=$1 AND event <> $2 ORDER BY id', [c.id, 'settlement_received'])
    c.documents = (await query('SELECT file_name FROM claim_documents WHERE claim_id=$1 ORDER BY id', [c.id])).map((d) => d.file_name)
  }
  const data = {
    generatedAt: new Date().toISOString(),
    about: 'A copy of the data CareBridge holds about you. Files (lab reports, claim documents) are listed by name; download them from the app.',
    profile: me,
    appointments: await query(`SELECT a.code, a.date, a.start_time, a.status, a.reason, du.name AS doctor FROM appointments a JOIN doctors d ON d.id=a.doctor_id JOIN users du ON du.id=d.user_id WHERE a.patient_id=$1 ORDER BY a.date, a.start_time`, [id]),
    consultations,
    labTests: await query('SELECT test_name, notes, status, result_text, file_name, created_at, completed_at FROM lab_requests WHERE patient_id=$1 ORDER BY id', [id]),
    invoices,
    insurance: { policy: await one('SELECT provider, policy_number, member_id, valid_until FROM insurance_policies WHERE user_id=$1', [id]), claims },
    notifications: await query('SELECT type, title, body, read, created_at FROM notifications WHERE user_id=$1 ORDER BY id', [id]),
    notificationPreferences: await one('SELECT email_enabled, sms_enabled, sms_consent_at, email_suppressed FROM notification_preferences WHERE user_id=$1', [id]),
    messagesSent: await query('SELECT channel, category, status, created_at FROM message_outbox WHERE user_id=$1 ORDER BY id', [id]),
    consents: await query('SELECT purpose, version, granted, created_at FROM consents WHERE user_id=$1 ORDER BY id', [id]),
  }
  await audit(id, 'data_export', 'user', id)
  res.set({ 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="carebridge-my-data-${new Date().toISOString().slice(0, 10)}.json"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' })
  res.send(JSON.stringify(data, null, 2))
}))

export default r
