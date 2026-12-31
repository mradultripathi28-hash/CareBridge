import { Router } from 'express'
import { query, one } from '../db.js'
import { HttpError, wrap, auth, toId, isDate, isTime, todayStr, apptCode, APPT_SELECT } from '../util.js'
import { slotsFor } from './public.js'
import { randomBytes } from 'node:crypto'
import { notify, audit } from '../services.js'

const when = (a) => `${a.date} at ${a.start_time}`

const r = Router()

// Allowed status transitions.
// 'completed' is only reachable by finalizing the consultation (which also creates the invoice).
const DOCTOR_FLOW = { pending: ['confirmed', 'cancelled'], confirmed: ['checked-in', 'cancelled'], 'checked-in': [] }

const isDup = (e) => /uniq_live_slot|duplicate key/i.test(e.message)

async function assertSlotFree(doctorId, date, time) {
  if (!isDate(date) || !isTime(time)) throw new HttpError(400, 'Valid date and time are required')
  if (date < todayStr()) throw new HttpError(400, 'Cannot book a past date')
  const slot = (await slotsFor(doctorId, date)).find((s) => s.time === time)
  if (!slot) throw new HttpError(400, 'Doctor is not available at that time')
  if (!slot.available) throw new HttpError(409, 'That slot is no longer available')
}

async function insertAppt(patientId, doctorId, date, time, reason, status, mode) {
  await assertSlotFree(doctorId, date, time)
  // Unguessable room id; only revealed to the appointment's patient and doctor via /:id/video.
  const room = mode === 'video' ? randomBytes(12).toString('hex') : null
  try {
    const [a] = await query(
      `INSERT INTO appointments (code,patient_id,doctor_id,date,start_time,reason,status,consult_mode,video_room)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [apptCode(), patientId, doctorId, date, time, String(reason ?? '').slice(0, 500), status, mode, room])
    return one(`${APPT_SELECT} WHERE a.id = $1`, [a.id])
  } catch (e) {
    // The unique index guards against two simultaneous bookings of the same slot.
    if (isDup(e)) throw new HttpError(409, 'That slot was just taken, please pick another')
    throw e
  }
}

// The front desk handles bookings but is not shown why the patient is visiting.
const DESK = ['admin', 'receptionist']
const view = (req, a) => (req.user.role === 'receptionist' ? { ...a, reason: undefined } : a)

// Gives the next waiting-room number for this doctor and day. The unique index settles two desks checking in at once.
async function checkIn(a) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const done = await query(`UPDATE appointments SET status='checked-in', checked_in_at=now(),
        token_no=coalesce(token_no, (SELECT coalesce(max(token_no),0)+1 FROM appointments WHERE doctor_id=$2 AND date=$3))
        WHERE id=$1 AND status='confirmed' RETURNING id`, [a.id, a.doctor_id, a.date])
      if (!done.length) throw new HttpError(409, 'This appointment is no longer waiting for check-in')
      return
    } catch (e) { if (!/uniq_queue_token|duplicate key/i.test(e.message)) throw e }
  }
  throw new HttpError(409, 'Could not give a token number, please try again')
}

// Patient books for themselves; the front desk may book on behalf of a patient (walk-in). Every booking starts pending.
r.post('/', auth('patient', 'admin', 'receptionist'), wrap(async (req, res) => {
  const { doctorId, date, time, reason, patientId } = req.body ?? {}
  const mode = req.body?.mode ?? 'in-person'
  if (!['in-person', 'video'].includes(mode)) throw new HttpError(400, 'mode must be in-person or video')
  const doc = await one('SELECT id, video_enabled FROM doctors WHERE id = $1 AND active', [toId(doctorId)])
  if (!doc) throw new HttpError(404, 'Doctor not found')
  if (mode === 'video' && !doc.video_enabled) throw new HttpError(400, 'This doctor does not offer video consultations')
  let pid = req.user.id, status = 'pending'
  if (DESK.includes(req.user.role)) {
    if (!(await one(`SELECT id FROM users WHERE id = $1 AND role='patient'`, [toId(patientId)]))) throw new HttpError(400, 'Valid patientId required')
    pid = toId(patientId)   // stays pending: only the doctor confirms
  }
  const a = await insertAppt(pid, doc.id, date, time, reason, status, mode)
  await notify(a.patient_id, 'booking', `Appointment ${a.status}`, `${a.code}: ${a.doctor_name}, ${when(a)}.`)
  await notify(a.doctor_user_id, 'booking', 'New appointment', `${a.patient_name}, ${when(a)}.`)
  res.status(201).json(view(req, a))
}))

r.get('/mine', auth('patient'), wrap(async (req, res) => {
  res.json(await query(`${APPT_SELECT} WHERE a.patient_id = $1 ORDER BY a.date DESC, a.start_time DESC`, [req.user.id]))
}))

// Loads an appointment only if the caller is allowed to see it.
async function loadFor(req) {
  const a = await one(`${APPT_SELECT} WHERE a.id = $1`, [Number(req.params.id)])
  if (!a) throw new HttpError(404, 'Appointment not found')
  if (req.user.role === 'patient' && a.patient_id !== req.user.id) throw new HttpError(404, 'Appointment not found')
  if (req.user.role === 'doctor') {
    const d = await one('SELECT id FROM doctors WHERE user_id = $1', [req.user.id])
    if (!d || d.id !== a.doctor_id) throw new HttpError(404, 'Appointment not found')
  }
  return a
}

// Calendar file (.ics) for one appointment, for its own patient or doctor. Times are the clinic's local time
// (CLINIC_UTC_OFFSET_MIN, default +05:30) converted to UTC; visits are assumed to last 30 minutes.
r.get('/:id/calendar.ics', auth('patient', 'doctor'), wrap(async (req, res) => {
  const a = await loadFor(req)
  const off = Number(process.env.CLINIC_UTC_OFFSET_MIN ?? 330)
  const start = new Date(Date.parse(`${a.date}T${a.start_time}:00Z`) - off * 60000)
  const end = new Date(start.getTime() + 30 * 60000)
  const fmt = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const esc = (s) => String(s).replace(/([,;\\])/g, '\\$1').replace(/\r?\n/g, '\\n')
  const who = req.user.role === 'patient' ? `Appointment with ${a.doctor_name}` : `Appointment: ${a.patient_name}`
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CareBridge//EN', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
    `UID:appt-${a.id}@carebridge`, `DTSTAMP:${fmt(new Date())}`, `DTSTART:${fmt(start)}`, `DTEND:${fmt(end)}`,
    `SUMMARY:${esc(who)}`, `DESCRIPTION:${esc(`Booking ${a.code}${a.consult_mode === 'video' ? ' (video consultation)' : ''}`)}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n') + '\r\n'
  res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `attachment; filename="appointment-${a.code}.ics"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' })
  res.send(ics)
}))

// Join details for a video consultation. Only the appointment's own patient and doctor, inside the join window.
// NOTE: the public Jitsi server has no per-user auth, so the unguessable room id is the access control.
// For production, self-host Jitsi with JWT auth (set JITSI_DOMAIN) so rooms are bound to signed tokens.
const JOIN_BEFORE_MIN = 15, JOIN_AFTER_MIN = 90
r.get('/:id/video', auth('patient', 'doctor'), wrap(async (req, res) => {
  const a = await loadFor(req)
  if (a.consult_mode !== 'video') throw new HttpError(400, 'This is not a video appointment')
  if (!['confirmed', 'checked-in'].includes(a.status)) throw new HttpError(409, `Video is available once the appointment is confirmed (currently ${a.status})`)
  if (process.env.VIDEO_JOIN_ANYTIME !== '1') {
    const start = new Date(`${a.date}T${a.start_time}:00`).getTime()   // clinic-local (server) time
    const now = Date.now()
    if (now < start - JOIN_BEFORE_MIN * 60000) throw new HttpError(409, `You can join ${JOIN_BEFORE_MIN} minutes before the start time (${a.date} ${a.start_time})`)
    if (now > start + JOIN_AFTER_MIN * 60000) throw new HttpError(409, 'The video window for this appointment has closed')
  }
  const { video_room: room } = await one('SELECT video_room FROM appointments WHERE id=$1', [a.id])
  const domain = process.env.JITSI_DOMAIN ?? 'meet.jit.si'
  const roomName = `CareBridge-${room}`
  const me = await one('SELECT name FROM users WHERE id=$1', [req.user.id])
  await audit(req.user.id, 'join', 'video_consultation', a.id)
  res.json({ domain, room: roomName, url: `https://${domain}/${roomName}`, displayName: me.name })
}))

r.patch('/:id/cancel', auth('patient', 'doctor', 'admin', 'receptionist'), wrap(async (req, res) => {
  const a = await loadFor(req)
  if (['completed', 'cancelled'].includes(a.status)) throw new HttpError(409, `Appointment is already ${a.status}`)
  await query(`UPDATE appointments SET status='cancelled' WHERE id=$1`, [a.id])
  // Tell the other side(s) who did not cancel it.
  if (req.user.id !== a.patient_id) await notify(a.patient_id, 'cancel', 'Appointment cancelled', `${a.code} with ${a.doctor_name}, ${when(a)}.`)
  if (req.user.id !== a.doctor_user_id) await notify(a.doctor_user_id, 'cancel', 'Appointment cancelled', `${a.patient_name}, ${when(a)}.`)
  res.json(view(req, await one(`${APPT_SELECT} WHERE a.id = $1`, [a.id])))
}))

r.patch('/:id/reschedule', auth('patient', 'admin', 'receptionist'), wrap(async (req, res) => {
  const a = await loadFor(req)
  if (!['pending', 'confirmed'].includes(a.status)) throw new HttpError(409, 'Only pending or confirmed appointments can be rescheduled')
  const { date, time } = req.body ?? {}
  await assertSlotFree(a.doctor_id, date, time)
  try {
    // The doctor confirmed the old time, not this one, so it goes back to pending.
    await query(`UPDATE appointments SET date=$1, start_time=$2, status='pending' WHERE id=$3`, [date, time, a.id])
  } catch (e) {
    if (isDup(e)) throw new HttpError(409, 'That slot was just taken, please pick another')
    throw e
  }
  await query(`UPDATE appointments SET reminder_sent = false WHERE id=$1`, [a.id])
  const updated = await one(`${APPT_SELECT} WHERE a.id = $1`, [a.id])
  await notify(a.doctor_user_id, 'reschedule', 'Appointment rescheduled', `${a.patient_name} moved to ${when(updated)}. Please confirm the new time.`)
  if (req.user.id !== a.patient_id) await notify(a.patient_id, 'reschedule', 'Appointment rescheduled', `${a.code} is now ${when(updated)}, waiting for the doctor to confirm.`)
  res.json(view(req, updated))
}))

r.patch('/:id/status', auth('doctor', 'admin', 'receptionist'), wrap(async (req, res) => {
  const a = await loadFor(req)
  const next = req.body?.status
  if (next === 'confirmed' && req.user.role !== 'doctor') throw new HttpError(403, 'Only the doctor can confirm an appointment')
  if (!(DOCTOR_FLOW[a.status] ?? []).includes(next)) throw new HttpError(409, `Cannot change status from ${a.status} to ${next}`)
  if (next === 'checked-in' && req.user.role === 'receptionist' && a.date !== todayStr()) throw new HttpError(409, 'Patients can only be checked in on the day of the appointment')
  if (next === 'checked-in') await checkIn(a)
  else await query(`UPDATE appointments SET status=$1 WHERE id=$2`, [next, a.id])
  if (next === 'confirmed') await notify(a.patient_id, 'status', 'Appointment confirmed', `${a.code} with ${a.doctor_name}, ${when(a)}.`)
  res.json(view(req, await one(`${APPT_SELECT} WHERE a.id = $1`, [a.id])))
}))

export default r
