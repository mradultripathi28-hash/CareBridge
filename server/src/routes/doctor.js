import { Router } from 'express'
import { query, one, tx } from '../db.js'
import { HttpError, wrap, auth, toId, isDate, isTime, todayStr, APPT_SELECT } from '../util.js'
import { audit, notify } from '../services.js'
import { cleanListing } from '../listing.js'

const r = Router()
r.use(auth('doctor'))

r.use(wrap(async (req, _res, next) => {
  const d = await one('SELECT id FROM doctors WHERE user_id = $1', [req.user.id])
  if (!d) throw new HttpError(403, 'No doctor profile linked to this account')
  req.doctorId = d.id
  next()
}))

r.get('/appointments', wrap(async (req, res) => {
  const { date, from, to } = req.query
  if (date && !isDate(date)) throw new HttpError(400, 'Invalid date')
  if (from || to) {   // a range, at most 31 days
    if (!isDate(from) || !isDate(to) || to < from || (Date.parse(to) - Date.parse(from)) / 864e5 > 31) throw new HttpError(400, 'from and to must be dates, at most 31 days apart')
    return res.json(await query(`${APPT_SELECT} WHERE a.doctor_id=$1 AND a.date BETWEEN $2 AND $3 ORDER BY a.date, a.start_time`, [req.doctorId, from, to]))
  }
  res.json(date
    ? await query(`${APPT_SELECT} WHERE a.doctor_id=$1 AND a.date=$2 ORDER BY a.start_time`, [req.doctorId, date])
    : await query(`${APPT_SELECT} WHERE a.doctor_id=$1 AND a.date >= $2 ORDER BY a.date, a.start_time`, [req.doctorId, todayStr()]))
}))

r.get('/stats', wrap(async (req, res) => {
  const s = await one(`
    SELECT count(*) FILTER (WHERE date = $2 AND status <> 'cancelled')::int AS today,
           count(*) FILTER (WHERE date = $2 AND status = 'completed')::int AS completed_today,
           count(*) FILTER (WHERE status = 'pending')::int AS pending,
           count(DISTINCT patient_id)::int AS patients
    FROM appointments WHERE doctor_id = $1`, [req.doctorId, todayStr()])
  res.json(s)
}))

// The doctor's own listing application. Editable until approved; after that the clinic controls department and fee.
const LISTING = `SELECT d.approval, d.review_note, d.active, d.department_id, d.speciality, d.qualification, d.registration_number, d.registration_council,
  d.bio, d.fee, d.experience_years, d.video_enabled FROM doctors d WHERE d.id=$1`
r.get('/listing', wrap(async (req, res) => {
  res.json(await one(LISTING, [req.doctorId]))
}))
r.put('/listing', wrap(async (req, res) => {
  const cur = await one('SELECT approval FROM doctors WHERE id=$1', [req.doctorId])
  if (cur.approval === 'approved') throw new HttpError(409, 'Your listing is approved. Contact the clinic to change these details.')
  const f = await cleanListing(req.body)
  await query(`UPDATE doctors SET department_id=$1, speciality=$2, qualification=$3, registration_number=$4, registration_council=$5, bio=$6, fee=$7,
      experience_years=$8, video_enabled=$9, approval='pending', review_note='' WHERE id=$10 AND approval <> 'approved'`,
    [f.department_id, f.speciality, f.qualification, f.registration_number, f.registration_council, f.bio, f.fee, f.experience_years, f.video_enabled, req.doctorId])
  await audit(req.user.id, 'doctor_applied', 'doctor', req.doctorId)
  if (cur.approval === 'rejected')
    for (const a of await query(`SELECT id FROM users WHERE role='admin' AND active`))
      await notify(a.id, 'request', 'Doctor application resubmitted', 'A doctor corrected their application. Review it under Doctors.')
  res.json(await one(LISTING, [req.doctorId]))
}))

// The doctor's own public profile (what patients see when choosing a doctor). Fee and department stay with the admin.
r.get('/profile', wrap(async (req, res) => {
  res.json(await one(`SELECT d.speciality, d.bio, d.experience_years, d.fee, dep.name AS department FROM doctors d JOIN departments dep ON dep.id=d.department_id WHERE d.id=$1`, [req.doctorId]))
}))
r.put('/profile', wrap(async (req, res) => {
  const speciality = String(req.body?.speciality ?? '').trim(), bio = String(req.body?.bio ?? '').trim(), years = Number(req.body?.experience_years ?? 0)
  if (speciality.length > 100) throw new HttpError(400, 'Speciality is too long (max 100 characters)')
  if (bio.length > 1000) throw new HttpError(400, 'Bio is too long (max 1000 characters)')
  if (!Number.isInteger(years) || years < 0 || years > 70) throw new HttpError(400, 'Years of experience should be a whole number from 0 to 70')
  const row = await one(`UPDATE doctors SET speciality=$1, bio=$2, experience_years=$3 WHERE id=$4 RETURNING speciality, bio, experience_years, fee`, [speciality, bio, years, req.doctorId])
  await audit(req.user.id, 'write', 'doctor_profile', req.doctorId)
  res.json(row)
}))

// The doctor's own patients (anyone with a non-cancelled appointment), newest visit first.
r.get('/patients', wrap(async (req, res) => {
  const q = String(req.query.q ?? '').trim().toLowerCase().slice(0, 60)
  res.json(await query(`SELECT u.id AS patient_id, u.name AS patient_name, u.phone AS patient_phone,
      max(a.date) FILTER (WHERE a.status = 'completed')::text AS last_visit,
      count(*) FILTER (WHERE a.status = 'completed')::int AS visits,
      min(a.date) FILTER (WHERE a.status IN ('pending','confirmed','checked-in') AND a.date >= current_date)::text AS next_visit
    FROM appointments a JOIN users u ON u.id = a.patient_id
    WHERE a.doctor_id = $1 AND a.status <> 'cancelled' ${q ? 'AND lower(u.name) LIKE $2' : ''}
    GROUP BY u.id, u.name, u.phone ORDER BY max(a.date) DESC, u.name LIMIT 200`, q ? [req.doctorId, `%${q}%`] : [req.doctorId]))
}))

// Finalized consultations with a follow-up date that has no appointment booked since.
r.get('/followups', wrap(async (req, res) => {
  res.json(await query(`SELECT c.id, c.patient_id, u.name AS patient_name, c.diagnosis, c.treatment_plan, c.follow_up_date::text AS follow_up_date, (c.follow_up_date < current_date) AS overdue
    FROM consultations c JOIN users u ON u.id = c.patient_id
    WHERE c.doctor_id = $1 AND c.finalized_at IS NOT NULL AND c.follow_up_date IS NOT NULL
      AND c.follow_up_date >= current_date - 30
      AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.doctor_id = c.doctor_id AND a.patient_id = c.patient_id AND a.status <> 'cancelled'
                      AND a.date > (SELECT date FROM appointments WHERE id = c.appointment_id))
    ORDER BY c.follow_up_date LIMIT 200`, [req.doctorId]))
}))

// Time off: no slots are offered on these dates. Existing appointments in the range are listed, or cancelled (and the patients told) on request.
r.get('/time-off', wrap(async (req, res) => {
  res.json(await query(`SELECT id, from_date::text AS from_date, to_date::text AS to_date, reason FROM doctor_time_off WHERE doctor_id=$1 AND to_date >= current_date ORDER BY from_date`, [req.doctorId]))
}))
r.post('/time-off', wrap(async (req, res) => {
  const { from, to, reason, cancelAffected } = req.body ?? {}
  if (!isDate(from) || !isDate(to) || to < from) throw new HttpError(400, 'from and to must be dates, and to cannot be before from')
  if (from < todayStr()) throw new HttpError(400, 'Time off cannot start in the past')
  if ((Date.parse(to) - Date.parse(from)) / 864e5 > 365) throw new HttpError(400, 'Time off can be at most one year')
  if (await one(`SELECT 1 AS x FROM doctor_time_off WHERE doctor_id=$1 AND from_date <= $3 AND to_date >= $2`, [req.doctorId, from, to])) throw new HttpError(409, 'This overlaps time off you already set')
  const [row] = await query(`INSERT INTO doctor_time_off (doctor_id, from_date, to_date, reason) VALUES ($1,$2,$3,$4) RETURNING id, from_date::text AS from_date, to_date::text AS to_date, reason`,
    [req.doctorId, from, to, String(reason ?? '').trim().slice(0, 200)])
  const affected = await query(`${APPT_SELECT} WHERE a.doctor_id=$1 AND a.date BETWEEN $2 AND $3 AND a.status IN ('pending','confirmed') ORDER BY a.date, a.start_time`, [req.doctorId, from, to])
  let cancelled = 0
  if (cancelAffected === true) {
    for (const a of affected) {
      await query(`UPDATE appointments SET status='cancelled' WHERE id=$1 AND status IN ('pending','confirmed')`, [a.id])
      await notify(a.patient_id, 'cancel', 'Appointment cancelled', `${a.code} with ${a.doctor_name} on ${a.date} was cancelled because the doctor is away. Please book another time.`)
      cancelled++
    }
  }
  await audit(req.user.id, 'time_off_added', 'doctor', req.doctorId)
  res.status(201).json({ ...row, affected: cancelAffected === true ? [] : affected.map((a) => ({ id: a.id, code: a.code, date: a.date, start_time: a.start_time, patient_name: a.patient_name })), cancelled })
}))
r.delete('/time-off/:id', wrap(async (req, res) => {
  const gone = await query(`DELETE FROM doctor_time_off WHERE id=$1 AND doctor_id=$2 RETURNING id`, [toId(req.params.id), req.doctorId])
  if (!gone.length) throw new HttpError(404, 'Not found')
  res.json({ ok: true })
}))

r.get('/availability', wrap(async (req, res) => {
  res.json(await query(`SELECT weekday,start_time,end_time,slot_minutes FROM availability WHERE doctor_id=$1 ORDER BY weekday`, [req.doctorId]))
}))

// Replace the whole weekly schedule.
r.put('/availability', wrap(async (req, res) => {
  const rows = req.body?.days
  if (!Array.isArray(rows)) throw new HttpError(400, 'days[] required')
  for (const d of rows) {
    if (!Number.isInteger(d.weekday) || d.weekday < 0 || d.weekday > 6 || !isTime(d.start_time) || !isTime(d.end_time)
      || d.start_time >= d.end_time || ![10, 15, 20, 30, 45, 60].includes(Number(d.slot_minutes)))
      throw new HttpError(400, 'Invalid availability entry')
  }
  if (new Set(rows.map((d) => d.weekday)).size !== rows.length) throw new HttpError(400, 'Duplicate weekday')
  await tx(async (q) => {
    await q('DELETE FROM availability WHERE doctor_id=$1', [req.doctorId])
    for (const d of rows)
      await q('INSERT INTO availability (doctor_id,weekday,start_time,end_time,slot_minutes) VALUES ($1,$2,$3,$4,$5)',
        [req.doctorId, d.weekday, d.start_time, d.end_time, Number(d.slot_minutes)])
  })
  res.json({ ok: true })
}))

export default r
