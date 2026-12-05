import { Router } from 'express'
import { query, one, tx } from '../db.js'
import { HttpError, wrap, auth, isDate, isTime, todayStr, APPT_SELECT } from '../util.js'

const r = Router()
r.use(auth('doctor'))

r.use(wrap(async (req, _res, next) => {
  const d = await one('SELECT id FROM doctors WHERE user_id = $1', [req.user.id])
  if (!d) throw new HttpError(403, 'No doctor profile linked to this account')
  req.doctorId = d.id
  next()
}))

r.get('/appointments', wrap(async (req, res) => {
  const { date } = req.query
  if (date && !isDate(date)) throw new HttpError(400, 'Invalid date')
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
