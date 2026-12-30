import { Router } from 'express'
import bcrypt from 'bcryptjs'
import { randomBytes } from 'node:crypto'
import { audit, notify, sendResetLink } from '../services.js'
import { query, one, tx } from '../db.js'
import { verifyChain } from '../auditchain.js'
import { cleanProfile, getProfile, saveProfile } from '../healthprofile.js'
import { HttpError, wrap, auth, toId, todayStr, isDate, APPT_SELECT } from '../util.js'

const r = Router()
r.use(auth('admin'))

r.get('/stats', wrap(async (_req, res) => {
  const t = todayStr()
  const month = t.slice(0, 7) + '-01'
  const s = await one(`
    SELECT (SELECT count(*) FROM users WHERE role='patient')::int AS patients,
           (SELECT count(*) FROM doctors WHERE active)::int AS doctors,
           (SELECT count(*) FROM appointments WHERE date=$1 AND status<>'cancelled')::int AS today,
           (SELECT count(*) FROM appointments WHERE status='pending')::int AS pending,
           (SELECT count(*) FROM appointments WHERE date=$1 AND status='completed')::int AS completed_today,
           (SELECT coalesce(sum(d.fee),0) FROM appointments a JOIN doctors d ON d.id=a.doctor_id
              WHERE a.status='completed' AND a.date >= $2)::int AS month_revenue`, [t, month])
  s.by_department = await query(`
    SELECT dep.name, count(a.id)::int AS count FROM departments dep
    LEFT JOIN doctors d ON d.department_id = dep.id
    LEFT JOIN appointments a ON a.doctor_id = d.id AND a.status <> 'cancelled'
    GROUP BY dep.name ORDER BY count DESC, dep.name`)
  s.trend = await query(`
    SELECT to_char(date,'YYYY-MM-DD') AS date, count(*)::int AS count FROM appointments
    WHERE status <> 'cancelled' AND date BETWEEN (current_date - 6) AND current_date GROUP BY date ORDER BY date`)
  res.json(s)
}))

// Everything that is waiting for someone at the clinic, in one call (the dashboard overview and the tab badges).
r.get('/attention', wrap(async (_req, res) => {
  const s = await one(`SELECT
      (SELECT count(*) FROM account_requests WHERE status='open')::int AS requests,
      (SELECT count(*) FROM doctors WHERE approval='pending')::int AS doctors_waiting,
      (SELECT count(*) FROM appointments WHERE status='pending' AND date >= current_date)::int AS appointments_pending,
      (SELECT count(*) FROM insurance_claims WHERE status='submitted')::int AS claims_waiting,
      (SELECT count(*) FROM lab_requests WHERE status='requested')::int AS lab_waiting,
      (SELECT count(*) FROM lab_requests WHERE status='requested' AND created_at < now() - interval '24 hours')::int AS lab_overdue,
      (SELECT count(*) FROM consultations c WHERE c.finalized_at IS NOT NULL
         AND EXISTS (SELECT 1 FROM prescription_items p WHERE p.consultation_id=c.id)
         AND NOT EXISTS (SELECT 1 FROM dispensations x WHERE x.consultation_id=c.id)
         AND NOT EXISTS (SELECT 1 FROM prescription_dismissals z WHERE z.consultation_id=c.id))::int AS prescriptions_waiting,
      (SELECT count(*) FROM medicines WHERE active AND stock <= reorder_level)::int AS low_stock,
      (SELECT count(*) FROM invoices WHERE status='unpaid')::int AS unpaid_invoices,
      (SELECT coalesce(sum(greatest(t.total - coalesce(c.approved,0),0)),0)
         FROM invoices i
         JOIN LATERAL (SELECT coalesce(sum(amount),0)::int AS total FROM invoice_items WHERE invoice_id=i.id) t ON true
         LEFT JOIN LATERAL (SELECT approved_amount AS approved FROM insurance_claims WHERE invoice_id=i.id AND status='approved' ORDER BY id DESC LIMIT 1) c ON true
         WHERE i.status='unpaid')::int AS unpaid_amount`)
  res.json(s)
}))

// Figures behind the overview charts. `month` picks the calendar month, `period` the "popular doctors" window.
r.get('/dashboard', wrap(async (req, res) => {
  const t = todayStr()
  const month = String(req.query.month ?? t.slice(0, 7))
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, 'month must look like 2026-05')
  const days = req.query.period === 'month' ? 30 : 7
  const shift = (n) => { const d = new Date(t + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
  const last14 = Array.from({ length: 14 }, (_, i) => shift(i - 13))

  // one value per day for the last 14 days; the card shows the latest 7 against the 7 before
  const card = async (sql, total) => {
    const rows = await query(sql, [last14[0], t])
    const all = last14.map((d) => Number(rows.find((x) => x.d === d)?.n ?? 0))
    const sum = (a) => a.reduce((x, y) => x + y, 0)
    const now = sum(all.slice(7)), before = sum(all.slice(0, 7))
    return { total: total ?? now, recent: now, change: before ? Math.round(((now - before) / before) * 100) : null, series: all.slice(7) }
  }
  const count = async (sql) => Number((await one(sql)).n)
  const cards = {
    doctors: await card(`SELECT to_char(u.created_at,'YYYY-MM-DD') AS d, count(*)::int AS n FROM doctors x JOIN users u ON u.id=x.user_id
      WHERE u.created_at::date BETWEEN $1 AND $2 GROUP BY 1`, await count('SELECT count(*)::int AS n FROM doctors WHERE active')),
    patients: await card(`SELECT to_char(created_at,'YYYY-MM-DD') AS d, count(*)::int AS n FROM users WHERE role='patient' AND created_at::date BETWEEN $1 AND $2 GROUP BY 1`,
      await count(`SELECT count(*)::int AS n FROM users WHERE role='patient'`)),
    appointments: await card(`SELECT to_char(date,'YYYY-MM-DD') AS d, count(*)::int AS n FROM appointments WHERE status<>'cancelled' AND date BETWEEN $1 AND $2 GROUP BY 1`),
    revenue: await card(`SELECT to_char(i.paid_at,'YYYY-MM-DD') AS d, sum(ii.amount)::int AS n FROM invoices i JOIN invoice_items ii ON ii.invoice_id=i.id
      WHERE i.status='paid' AND i.paid_at::date BETWEEN $1 AND $2 GROUP BY 1`),
  }

  // last 12 months of appointments by outcome
  const months = Array.from({ length: 12 }, (_, i) => { const d = new Date(t.slice(0, 7) + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() - (11 - i)); return d.toISOString().slice(0, 7) })
  const by = await query(`SELECT to_char(date,'YYYY-MM') AS m,
      count(*) FILTER (WHERE status='completed')::int AS completed,
      count(*) FILTER (WHERE status IN ('pending','confirmed','checked-in'))::int AS upcoming,
      count(*) FILTER (WHERE status='cancelled')::int AS cancelled
    FROM appointments WHERE date >= $1 GROUP BY 1`, [months[0] + '-01'])
  const monthly = months.map((m) => { const x = by.find((y) => y.m === m); return { month: m, completed: x?.completed ?? 0, upcoming: x?.upcoming ?? 0, cancelled: x?.cancelled ?? 0 } })

  const popular = await query(`SELECT d.id, u.name, d.speciality, dep.name AS department, count(a.id)::int AS bookings
    FROM appointments a JOIN doctors d ON d.id=a.doctor_id JOIN users u ON u.id=d.user_id JOIN departments dep ON dep.id=d.department_id
    WHERE a.status<>'cancelled' AND a.created_at::date >= $1 GROUP BY d.id, u.name, d.speciality, dep.name ORDER BY bookings DESC, u.name LIMIT 3`, [shift(1 - days)])

  const cal = await query(`SELECT to_char(date,'YYYY-MM-DD') AS d, count(*)::int AS n FROM appointments
    WHERE status<>'cancelled' AND to_char(date,'YYYY-MM') = $1 GROUP BY 1`, [month])
  res.json({ today: t, month, cards, monthly, popular, calendar: Object.fromEntries(cal.map((x) => [x.d, x.n])) })
}))

r.get('/appointments', wrap(async (req, res) => {
  const { date, status } = req.query
  const where = [], p = []
  if (date) { if (!isDate(date)) throw new HttpError(400, 'Invalid date'); p.push(date); where.push(`a.date = $${p.length}`) }
  if (status) { p.push(String(status)); where.push(`a.status = $${p.length}`) }
  res.json(await query(`${APPT_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.date DESC, a.start_time DESC LIMIT 200`, p))
}))

r.get('/patients', wrap(async (req, res) => {
  const q = `%${String(req.query.q ?? '').toLowerCase()}%`
  const st = req.query.status
  if (st && !['active', 'inactive'].includes(String(st))) throw new HttpError(400, 'status must be active or inactive')
  res.json(await query(`SELECT u.id, u.name, u.email, u.phone, u.active, to_char(u.created_at,'YYYY-MM-DD') AS joined,
      (SELECT count(*) FROM appointments a WHERE a.patient_id=u.id AND a.status='completed')::int AS visits,
      (SELECT to_char(max(a.date),'YYYY-MM-DD') FROM appointments a WHERE a.patient_id=u.id AND a.status='completed') AS last_visit,
      (SELECT coalesce(sum(ii.amount),0) FROM invoices i JOIN invoice_items ii ON ii.invoice_id=i.id WHERE i.patient_id=u.id AND i.status='unpaid')::int AS unpaid
    FROM users u WHERE u.role='patient' AND (lower(u.name) LIKE $1 OR lower(u.email) LIKE $1)
      ${st === 'active' ? 'AND u.active' : st === 'inactive' ? 'AND NOT u.active' : ''} ORDER BY u.created_at DESC LIMIT 200`, [q]))
}))

// Registers a patient at the front desk. They get an e-mail to choose their own password (no password is ever shared).
r.post('/patients', wrap(async (req, res) => res.status(201).json(await registerPatient(req.body, req.user.id))))

export async function registerPatient(body, byUserId) {
  const { name, email, phone } = body ?? {}
  if (!String(name ?? '').trim() || !/^\S+@\S+\.\S+$/.test(email ?? '')) throw new HttpError(400, 'Name and a valid email are required')
  if (phone && !/^[0-9+\-\s]{7,20}$/.test(String(phone))) throw new HttpError(400, 'Enter a valid phone number')
  const profile = cleanProfile(body)
  if (await one('SELECT id FROM users WHERE email=$1', [email.toLowerCase()])) throw new HttpError(409, 'An account with this email already exists')
  const hash = await bcrypt.hash(randomBytes(24).toString('hex'), 10)
  const [u] = await query(`INSERT INTO users (name,email,phone,password_hash,role) VALUES ($1,$2,$3,$4,'patient') RETURNING id,name,email,phone,role,active`,
    [name.trim(), email.toLowerCase(), phone || null, hash])
  await saveProfile(u.id, profile, byUserId)
  await sendResetLink(u, { invite: true })
  await audit(byUserId, 'patient_registered', 'user', u.id)
  return u
}

// Administrative summary of one patient: contact, demographics, visits and money. Diagnoses and notes are not shown here.
r.get('/patients/:id', wrap(async (req, res) => {
  const id = toId(req.params.id)
  const u = await one(`SELECT id, name, email, phone, active, abha_number, to_char(created_at,'YYYY-MM-DD') AS joined FROM users WHERE id=$1 AND role='patient'`, [id])
  if (!u) throw new HttpError(404, 'Patient not found')
  const [profile, appts, money, reqs] = await Promise.all([
    getProfile(id),
    query(`SELECT a.id, a.code, to_char(a.date,'YYYY-MM-DD') AS date, a.start_time, a.status, du.name AS doctor_name, dep.name AS department
      FROM appointments a JOIN doctors d ON d.id=a.doctor_id JOIN users du ON du.id=d.user_id JOIN departments dep ON dep.id=d.department_id
      WHERE a.patient_id=$1 ORDER BY a.date DESC, a.start_time DESC LIMIT 10`, [id]),
    one(`SELECT coalesce(sum(ii.amount) FILTER (WHERE i.status='unpaid'),0)::int AS unpaid, coalesce(sum(ii.amount) FILTER (WHERE i.status='paid'),0)::int AS paid
      FROM invoices i JOIN invoice_items ii ON ii.invoice_id=i.id WHERE i.patient_id=$1`, [id]),
    query(`SELECT id, kind, status FROM account_requests WHERE user_id=$1 AND status='open'`, [id]),
  ])
  await audit(req.user.id, 'read', 'patient_summary', id)
  res.json({ ...u, profile, appointments: appts, money, open_requests: reqs })
}))

// Front-desk edit of demographics (for example a corrected date of birth or a new emergency contact).
r.put('/patients/:id/profile', wrap(async (req, res) => {
  const id = toId(req.params.id)
  if (!(await one(`SELECT 1 AS x FROM users WHERE id=$1 AND role='patient'`, [id]))) throw new HttpError(404, 'Patient not found')
  const saved = await saveProfile(id, cleanProfile(req.body), req.user.id)
  await audit(req.user.id, 'write', 'health_profile', id)
  res.json(saved)
}))

// Deactivate / reactivate a patient account (sign-in only; records are never touched). Takes effect on the next request.
r.patch('/patients/:id', wrap(async (req, res) => {
  if (typeof req.body?.active !== 'boolean') throw new HttpError(400, 'active must be true or false')
  const u = await one(`UPDATE users SET active=$1 WHERE id=$2 AND role='patient' RETURNING id,name,email,active`, [req.body.active, toId(req.params.id)])
  if (!u) throw new HttpError(404, 'Patient not found')
  await audit(req.user.id, req.body.active ? 'patient_reactivated' : 'patient_deactivated', 'user', u.id)
  res.json(u)
}))

// Departments
r.post('/departments', wrap(async (req, res) => {
  const { name, description } = req.body ?? {}
  if (!name?.trim()) throw new HttpError(400, 'Name required')
  try {
    const [d] = await query(`INSERT INTO departments (name,description) VALUES ($1,$2) RETURNING *`, [name.trim(), description ?? ''])
    res.status(201).json(d)
  } catch (e) {
    if (/duplicate/i.test(e.message)) throw new HttpError(409, 'Department already exists')
    throw e
  }
}))
r.put('/departments/:id', wrap(async (req, res) => {
  const { name, description } = req.body ?? {}
  if (!name?.trim()) throw new HttpError(400, 'Name required')
  const [d] = await query(`UPDATE departments SET name=$1, description=$2 WHERE id=$3 RETURNING *`, [name.trim(), description ?? '', Number(req.params.id)])
  if (!d) throw new HttpError(404, 'Not found')
  res.json(d)
}))
r.delete('/departments/:id', wrap(async (req, res) => {
  const inUse = await one('SELECT 1 AS x FROM doctors WHERE department_id=$1', [Number(req.params.id)])
  if (inUse) throw new HttpError(409, 'Department still has doctors assigned')
  await query('DELETE FROM departments WHERE id=$1', [Number(req.params.id)])
  res.json({ ok: true })
}))

// Doctors (admin also sees inactive ones)
r.get('/doctors', wrap(async (_req, res) => {
  res.json(await query(`SELECT d.id, u.name, u.email, u.phone, d.speciality, d.bio, d.fee, d.experience_years, d.active, d.video_enabled,
      d.department_id, dep.name AS department, d.approval, d.qualification, d.registration_number, d.registration_council, d.review_note
    FROM doctors d JOIN users u ON u.id=d.user_id JOIN departments dep ON dep.id=d.department_id ORDER BY u.name`))
}))

function checkDoctor(b, creating) {
  if (!b.name?.trim()) throw new HttpError(400, 'Name required')
  if (!Number.isInteger(Number(b.department_id))) throw new HttpError(400, 'Department required')
  if (!(Number(b.fee) >= 0)) throw new HttpError(400, 'Fee must be 0 or more')
  if (creating) {
    if (!/^\S+@\S+\.\S+$/.test(b.email ?? '')) throw new HttpError(400, 'Valid email required')
    if ((b.password ?? '').length < 8) throw new HttpError(400, 'Password must be at least 8 characters')
  }
}

r.post('/doctors', wrap(async (req, res) => {
  const b = req.body ?? {}
  checkDoctor(b, true)
  if (await one('SELECT id FROM users WHERE email=$1', [b.email.toLowerCase()])) throw new HttpError(409, 'Email already in use')
  const hash = await bcrypt.hash(b.password, 10)
  const id = await tx(async (q) => {
    const [u] = await q(`INSERT INTO users (name,email,phone,password_hash,role) VALUES ($1,$2,$3,$4,'doctor') RETURNING id`,
      [b.name.trim(), b.email.toLowerCase(), b.phone ?? null, hash])
    const [d] = await q(`INSERT INTO doctors (user_id,department_id,speciality,bio,fee,experience_years,video_enabled) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [u.id, Number(b.department_id), b.speciality ?? '', b.bio ?? '', Number(b.fee), Number(b.experience_years) || 0, b.video_enabled === true])
    // Default Mon-Fri 09:00-13:00 in 30 min slots; the doctor can edit it.
    for (const wd of [1, 2, 3, 4, 5])
      await q(`INSERT INTO availability (doctor_id,weekday,start_time,end_time,slot_minutes) VALUES ($1,$2,'09:00','13:00',30)`, [d.id, wd])
    return d.id
  })
  res.status(201).json({ id })
}))

r.put('/doctors/:id', wrap(async (req, res) => {
  const b = req.body ?? {}
  checkDoctor(b, false)
  const d = await one('SELECT user_id FROM doctors WHERE id=$1', [Number(req.params.id)])
  if (!d) throw new HttpError(404, 'Not found')
  await tx(async (q) => {
    await q('UPDATE users SET name=$1, phone=$2 WHERE id=$3', [b.name.trim(), b.phone ?? null, d.user_id])
    await q(`UPDATE doctors SET department_id=$1, speciality=$2, bio=$3, fee=$4, experience_years=$5, active=($6 AND approval='approved'), video_enabled=$7 WHERE id=$8`,
      [Number(b.department_id), b.speciality ?? '', b.bio ?? '', Number(b.fee), Number(b.experience_years) || 0, b.active !== false, b.video_enabled === true, Number(req.params.id)])
  })
  res.json({ ok: true })
}))

// Self sign-ups: approving publishes the listing; rejecting keeps it hidden and tells the doctor why.
r.post('/doctors/:id/review', wrap(async (req, res) => {
  const decision = req.body?.decision
  if (!['approve', 'reject'].includes(decision)) throw new HttpError(400, 'decision must be approve or reject')
  const note = String(req.body?.note ?? '').trim().slice(0, 500)
  if (decision === 'reject' && !note) throw new HttpError(400, 'Please give the doctor a reason')
  const ok = decision === 'approve'
  const d = await one(`UPDATE doctors SET approval=$1, active=$2, review_note=$3 WHERE id=$4 AND approval='pending' RETURNING id, user_id`,
    [ok ? 'approved' : 'rejected', ok, ok ? '' : note, toId(req.params.id)])
  if (!d) throw new HttpError(409, 'There is no application waiting for this doctor')
  await audit(req.user.id, ok ? 'doctor_approved' : 'doctor_rejected', 'doctor', d.id)
  await notify(d.user_id, 'request', ok ? 'Your listing is approved' : 'Your listing was not approved', ok ? 'Patients can now find and book you.' : note)
  res.json({ ok: true })
}))

// ---- Staff accounts (lab technicians, pharmacists, receptionists). Doctors are managed under /doctors. ----
const STAFF_ROLES = ['lab', 'pharmacist', 'receptionist']

r.get('/staff', wrap(async (_req, res) => {
  res.json(await query(`SELECT id, name, email, phone, role, active, created_at FROM users WHERE role = ANY($1) ORDER BY role, name`, [STAFF_ROLES]))
}))

// Creates the account with an unusable random password and emails an invite link to set a real one.
r.post('/staff', wrap(async (req, res) => {
  const { name, email, phone, role } = req.body ?? {}
  if (!String(name ?? '').trim() || !/^\S+@\S+\.\S+$/.test(email ?? '')) throw new HttpError(400, 'Name and a valid email are required')
  if (!STAFF_ROLES.includes(role)) throw new HttpError(400, 'Role must be lab, pharmacist or receptionist')
  if (await one('SELECT id FROM users WHERE email=$1', [email.toLowerCase()])) throw new HttpError(409, 'Email already in use')
  const hash = await bcrypt.hash(randomBytes(24).toString('hex'), 10)
  const [u] = await query(`INSERT INTO users (name,email,phone,password_hash,role) VALUES ($1,$2,$3,$4,$5) RETURNING id,name,email,role,active`,
    [name.trim(), email.toLowerCase(), phone ?? null, hash, role])
  await sendResetLink(u, { invite: true })
  await audit(req.user.id, 'staff_created', 'user', u.id)
  res.status(201).json(u)
}))

// Deactivate / reactivate. Takes effect on the next request because every request re-checks the account.
r.patch('/staff/:id', wrap(async (req, res) => {
  if (typeof req.body?.active !== 'boolean') throw new HttpError(400, 'active must be true or false')
  const u = await one(`UPDATE users SET active=$1 WHERE id=$2 AND role = ANY($3) RETURNING id,name,email,role,active`, [req.body.active, Number(req.params.id), STAFF_ROLES])
  if (!u) throw new HttpError(404, 'Staff account not found')
  await audit(req.user.id, req.body.active ? 'staff_reactivated' : 'staff_deactivated', 'user', u.id)
  res.json(u)
}))

// ---- Patient requests (data correction, account closure) ----
r.get('/requests', wrap(async (req, res) => {
  const s = req.query.status
  res.json(await query(`SELECT q.id, q.kind, q.detail, q.status, q.admin_note, q.created_at, q.handled_at, u.id AS user_id, u.name AS patient_name, u.email AS patient_email
    FROM account_requests q JOIN users u ON u.id=q.user_id ${s ? 'WHERE q.status=$1' : ''} ORDER BY (q.status='open') DESC, q.id DESC LIMIT 200`, s ? [String(s)] : []))
}))
// Closing an account deactivates it at once. Medical and billing records are KEPT: they may have to be retained by law.
r.post('/requests/:id/resolve', wrap(async (req, res) => {
  const decision = req.body?.decision
  if (!['done', 'declined'].includes(decision)) throw new HttpError(400, 'decision must be done or declined')
  const note = String(req.body?.note ?? '').trim().slice(0, 500)
  if (decision === 'declined' && !note) throw new HttpError(400, 'Please give the patient a reason')
  const q = await one(`SELECT id, user_id, kind, status FROM account_requests WHERE id=$1`, [Number(req.params.id)])
  if (!q) throw new HttpError(404, 'Request not found')
  if (q.status !== 'open') throw new HttpError(409, 'This request was already handled')
  await tx(async (t) => {
    await t(`UPDATE account_requests SET status=$1, admin_note=$2, handled_by=$3, handled_at=now() WHERE id=$4`, [decision, note, req.user.id, q.id])
    if (decision === 'done' && q.kind === 'closure') await t(`UPDATE users SET active=false WHERE id=$1 AND role='patient'`, [q.user_id])
  })
  await audit(req.user.id, `request_${decision}`, 'account_request', q.id)
  if (!(decision === 'done' && q.kind === 'closure')) await notify(q.user_id, 'request', decision === 'done' ? 'Your request was completed' : 'Your request was declined', note || 'Your request has been handled by the clinic.')
  res.json({ ok: true })
}))

// Lost phone and recovery codes: remove a person's two-step sign-in so they can set it up again. Audited; the person is told.
r.post('/users/:id/mfa-reset', wrap(async (req, res) => {
  const id = toId(req.params.id)
  if (id === req.user.id) throw new HttpError(400, 'Use your own recovery codes, or ask another admin')
  const u = await one(`SELECT id, role FROM users WHERE id=$1`, [id])
  if (!u) throw new HttpError(404, 'User not found')
  const had = await query('DELETE FROM user_mfa WHERE user_id=$1 RETURNING user_id', [id])
  await query('DELETE FROM mfa_recovery_codes WHERE user_id=$1', [id])
  if (!had.length) throw new HttpError(409, 'This person has not set up two-step sign-in')
  await audit(req.user.id, 'mfa_reset', 'user', id)
  await notify(id, 'security', 'Two-step sign-in was reset', 'A clinic administrator removed your two-step sign-in. If you did not ask for this, contact the clinic.')
  res.json({ ok: true })
}))

// Integrity check of the audit hash chain. Detects edits and removals; see docs/AUDIT_CHAIN.md for what it cannot detect.
r.get('/audit/verify', wrap(async (req, res) => {
  const result = await verifyChain()
  await audit(req.user.id, 'audit_verify', 'audit_log', null)
  res.json(result)
}))

// ---- Audit log viewer (admin only). Read-only. ----
r.get('/audit', wrap(async (req, res) => {
  const where = [], params = []
  // `?` in the fragment is replaced (every occurrence) by the new parameter's placeholder.
  const add = (sql, v) => { params.push(v); where.push(sql.replaceAll('?', `$${params.length}`)) }
  const { action, entity, user, from, to, before } = req.query
  if (action) add('a.action = ?', String(action).slice(0, 60))
  if (entity) add('a.entity = ?', String(entity).slice(0, 60))
  if (user) add('(lower(u.name) LIKE ? OR lower(u.email) LIKE ?)', `%${String(user).toLowerCase().slice(0, 60)}%`)
  if (from) { if (!isDate(from)) throw new HttpError(400, 'from must be YYYY-MM-DD'); add('a.created_at >= ?::date', from) }
  if (to) { if (!isDate(to)) throw new HttpError(400, 'to must be YYYY-MM-DD'); add('a.created_at < (?::date + 1)', to) }
  if (before) add('a.id < ?', Number(before) || 0)
  const limit = Math.min(Number(req.query.limit) || 100, 500)
  const rows = await query(`
    SELECT a.id, a.action, a.entity, a.entity_id, a.created_at, a.request_id, a.ip, u.id AS user_id, u.name AS user_name, u.role AS user_role
    FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.id DESC LIMIT ${limit}`, params)
  const actions = await query('SELECT DISTINCT action FROM audit_log ORDER BY action')
  res.json({ rows, actions: actions.map((x) => x.action), next: rows.length === limit ? rows.at(-1).id : null })
}))

export default r
