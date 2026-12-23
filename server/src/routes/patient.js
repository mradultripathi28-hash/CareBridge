import { Router } from 'express'
import { query, one } from '../db.js'
import { HttpError, wrap, auth } from '../util.js'
import { audit, notify } from '../services.js'
import { cleanProfile, getProfile, saveProfile } from '../healthprofile.js'

// Patient home screen data and requests to the clinic.
const r = Router()
r.use(auth('patient'))

r.get('/overview', wrap(async (req, res) => {
  const id = req.user.id
  const next = await one(`SELECT a.id, a.code, to_char(a.date,'YYYY-MM-DD') AS date, a.start_time, a.status, a.consult_mode, du.name AS doctor_name, dep.name AS department
    FROM appointments a JOIN doctors d ON d.id=a.doctor_id JOIN users du ON du.id=d.user_id JOIN departments dep ON dep.id=d.department_id
    WHERE a.patient_id=$1 AND a.status IN ('pending','confirmed','checked-in') AND a.date >= current_date ORDER BY a.date, a.start_time LIMIT 1`, [id])
  const due = await one(`SELECT count(*)::int AS invoices,
      coalesce(sum(greatest(t.total - coalesce(c.approved,0), 0)),0)::int AS amount
    FROM invoices i
    JOIN LATERAL (SELECT coalesce(sum(amount),0)::int AS total FROM invoice_items WHERE invoice_id=i.id) t ON true
    LEFT JOIN LATERAL (SELECT approved_amount AS approved FROM insurance_claims WHERE invoice_id=i.id AND status='approved' ORDER BY id DESC LIMIT 1) c ON true
    WHERE i.patient_id=$1 AND i.status='unpaid'`, [id])
  const labs = await one(`SELECT count(*) FILTER (WHERE status='requested')::int AS waiting,
      count(*) FILTER (WHERE status='completed' AND completed_at > now() - interval '14 days')::int AS recent FROM lab_requests WHERE patient_id=$1`, [id])
  const claims = await one(`SELECT count(*)::int AS n FROM insurance_claims c JOIN invoices i ON i.id=c.invoice_id WHERE i.patient_id=$1 AND c.status='submitted'`, [id])
  const unread = await one(`SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND NOT read`, [id])
  const lastNotes = await query(`SELECT id, title, body, created_at FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 3`, [id])
  const completed = await one(`SELECT count(*)::int AS n FROM appointments WHERE patient_id=$1 AND status='completed'`, [id])
  res.json({ next, due, labs, claimsInReview: claims.n, unread: unread.n, recent: lastNotes, completedVisits: completed.n })
}))

const KINDS = { correction: 'Correct my information', closure: 'Close my account' }

r.get('/requests', wrap(async (req, res) => {
  res.json(await query(`SELECT id, kind, detail, status, admin_note, created_at, handled_at FROM account_requests WHERE user_id=$1 ORDER BY id DESC`, [req.user.id]))
}))

r.post('/requests', wrap(async (req, res) => {
  const kind = req.body?.kind
  if (!KINDS[kind]) throw new HttpError(400, 'kind must be correction or closure')
  const detail = String(req.body?.detail ?? '').trim()
  if (detail.length < 5 || detail.length > 1000) throw new HttpError(400, 'Please describe the request (5-1000 characters)')
  try {
    const [row] = await query(`INSERT INTO account_requests (user_id, kind, detail) VALUES ($1,$2,$3) RETURNING id, kind, detail, status, created_at`, [req.user.id, kind, detail])
    await audit(req.user.id, 'account_request', 'account_request', row.id)
    for (const a of await query(`SELECT id FROM users WHERE role='admin' AND active`)) await notify(a.id, 'request', KINDS[kind], `A patient has made a request (#${row.id}). Open Requests in the admin dashboard.`)
    res.status(201).json(row)
  } catch (e) {
    if (/uniq_open_request|duplicate key/i.test(e.message)) throw new HttpError(409, 'You already have an open request of this kind')
    throw e
  }
}))

// The patient's own demographics and health summary (shown to their doctors during a visit).
r.get('/health-profile', wrap(async (req, res) => { res.json(await getProfile(req.user.id)) }))
r.put('/health-profile', wrap(async (req, res) => {
  const saved = await saveProfile(req.user.id, cleanProfile(req.body), req.user.id)
  await audit(req.user.id, 'write', 'health_profile', req.user.id)
  res.json(saved)
}))

export default r
