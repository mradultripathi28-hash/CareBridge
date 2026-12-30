import { Router } from 'express'
import { query, one } from '../db.js'
import { HttpError, wrap, isDate, weekdayOf, genSlots, todayStr } from '../util.js'

const r = Router()

r.get('/departments', wrap(async (_req, res) => {
  res.json(await query(`SELECT id, name, description FROM departments ORDER BY name`))
}))

const DOCTOR_SELECT = `
  SELECT d.id, u.name, d.speciality, d.bio, d.fee, d.experience_years, d.qualification, d.video_enabled, d.department_id, dep.name AS department
  FROM doctors d JOIN users u ON u.id = d.user_id JOIN departments dep ON dep.id = d.department_id
  WHERE d.active`

r.get('/doctors', wrap(async (req, res) => {
  const dep = Number(req.query.department)
  res.json(dep
    ? await query(`${DOCTOR_SELECT} AND d.department_id = $1 ORDER BY u.name`, [dep])
    : await query(`${DOCTOR_SELECT} ORDER BY u.name`))
}))

r.get('/doctors/:id', wrap(async (req, res) => {
  const d = await one(`${DOCTOR_SELECT} AND d.id = $1`, [Number(req.params.id)])
  if (!d) throw new HttpError(404, 'Doctor not found')
  d.availability = await query(
    `SELECT weekday, start_time, end_time, slot_minutes FROM availability WHERE doctor_id = $1 ORDER BY weekday`, [d.id])
  res.json(d)
}))

// Live slot availability for a doctor on a date (shared with booking validation).
export async function slotsFor(doctorId, date) {
  const av = await one(`SELECT * FROM availability WHERE doctor_id = $1 AND weekday = $2`, [doctorId, weekdayOf(date)])
  if (!av) return []
  if (await one(`SELECT 1 AS x FROM doctor_time_off WHERE doctor_id = $1 AND $2::date BETWEEN from_date AND to_date`, [doctorId, date])) return []
  const booked = new Set((await query(
    `SELECT start_time FROM appointments WHERE doctor_id = $1 AND date = $2 AND status <> 'cancelled'`,
    [doctorId, date])).map((x) => x.start_time))
  const nowHHMM = new Date().toISOString().slice(11, 16)
  return genSlots(av.start_time, av.end_time, av.slot_minutes).map((t) => ({
    time: t,
    available: !booked.has(t) && !(date === todayStr() && t <= nowHHMM),
  }))
}

r.get('/doctors/:id/slots', wrap(async (req, res) => {
  const { date } = req.query
  if (!isDate(date)) throw new HttpError(400, 'date=YYYY-MM-DD is required')
  res.json(await slotsFor(Number(req.params.id), date))
}))

export default r
