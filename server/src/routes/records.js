import { Router } from 'express'
import { query, one, tx } from '../db.js'
import { HttpError, wrap, auth, isDate, apptCode, APPT_SELECT } from '../util.js'
import { notify, audit } from '../services.js'
import { cleanVitals, withBmi, VITALS_COLS, getProfile, allergyHits } from '../healthprofile.js'

const r = Router()

const MAX_TEXT = 4000
const txt = (v, name) => {
  const s = String(v ?? '').trim()
  if (s.length > MAX_TEXT) throw new HttpError(400, `${name} is too long`)
  return s
}

// Loads an appointment the signed-in doctor owns.
async function doctorAppt(req) {
  const a = await one(`${APPT_SELECT} WHERE a.id = $1`, [Number(req.params.id)])
  if (!a || a.doctor_user_id !== req.user.id) throw new HttpError(404, 'Appointment not found')
  return a
}

async function consultationWithItems(appointmentId) {
  const c = await one(`SELECT id, appointment_id, symptoms, diagnosis, notes, treatment_plan,
      to_char(follow_up_date,'YYYY-MM-DD') AS follow_up_date, finalized_at FROM consultations WHERE appointment_id=$1`, [appointmentId])
  if (!c) return null
  c.prescriptions = await query(`SELECT medicine,dosage,frequency,duration,instructions FROM prescription_items WHERE consultation_id=$1 ORDER BY id`, [c.id])
  c.vitals = withBmi(await one(`SELECT ${VITALS_COLS} FROM consultation_vitals WHERE consultation_id=$1`, [c.id]))
  return c
}

r.get('/consultations/appointment/:id', auth('doctor'), wrap(async (req, res) => {
  const a = await doctorAppt(req)
  res.json(await consultationWithItems(a.id))
}))

// Who the doctor is about to see: demographics, allergies, conditions and the last recorded vitals. Audited.
r.get('/records/appointment/:id/patient', auth('doctor'), wrap(async (req, res) => {
  const a = await doctorAppt(req)
  const profile = await getProfile(a.patient_id)
  const last = await one(`SELECT ${VITALS_COLS}, to_char(a.date,'YYYY-MM-DD') AS date
    FROM consultation_vitals v JOIN consultations c ON c.id=v.consultation_id JOIN appointments a ON a.id=c.appointment_id
    WHERE c.patient_id=$1 AND c.finalized_at IS NOT NULL ORDER BY a.date DESC, c.id DESC LIMIT 1`, [a.patient_id])
  await audit(req.user.id, 'read', 'patient_profile', a.patient_id)
  res.json({ name: a.patient_name, profile, last_vitals: withBmi(last) })
}))

function cleanBody(b) {
  const items = Array.isArray(b.prescriptions) ? b.prescriptions : []
  if (items.length > 20) throw new HttpError(400, 'Too many prescription items')
  const prescriptions = items.map((i) => ({
    medicine: txt(i.medicine, 'Medicine'), dosage: txt(i.dosage, 'Dosage'),
    frequency: txt(i.frequency, 'Frequency'), duration: txt(i.duration, 'Duration'), instructions: txt(i.instructions, 'Instructions'),
  }))
  if (prescriptions.some((i) => !i.medicine)) throw new HttpError(400, 'Each prescription item needs a medicine name')
  if (b.follow_up_date && !isDate(b.follow_up_date)) throw new HttpError(400, 'Invalid follow-up date')
  return {
    symptoms: txt(b.symptoms, 'Symptoms'), diagnosis: txt(b.diagnosis, 'Diagnosis'), notes: txt(b.notes, 'Notes'),
    treatment_plan: txt(b.treatment_plan, 'Treatment plan'), follow_up_date: b.follow_up_date || null, prescriptions,
    vitals: cleanVitals(b.vitals),
  }
}

// Save (draft) consultation notes + prescription. Patients cannot see drafts.
r.put('/consultations/appointment/:id', auth('doctor'), wrap(async (req, res) => {
  const a = await doctorAppt(req)
  if (!['confirmed', 'checked-in'].includes(a.status)) throw new HttpError(409, `Cannot document a ${a.status} appointment`)
  const b = cleanBody(req.body ?? {})
  await tx(async (q) => {
    const existing = (await q('SELECT id, finalized_at FROM consultations WHERE appointment_id=$1', [a.id]))[0]
    if (existing?.finalized_at) throw new HttpError(409, 'Consultation is already finalized')
    let id = existing?.id
    if (id) {
      await q(`UPDATE consultations SET symptoms=$1,diagnosis=$2,notes=$3,treatment_plan=$4,follow_up_date=$5 WHERE id=$6`,
        [b.symptoms, b.diagnosis, b.notes, b.treatment_plan, b.follow_up_date, id])
    } else {
      id = (await q(`INSERT INTO consultations (appointment_id,doctor_id,patient_id,symptoms,diagnosis,notes,treatment_plan,follow_up_date)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [a.id, a.doctor_id, a.patient_id, b.symptoms, b.diagnosis, b.notes, b.treatment_plan, b.follow_up_date]))[0].id
    }
    if (b.vitals) {
      const v = b.vitals
      await q(`INSERT INTO consultation_vitals (consultation_id,bp_sys,bp_dia,pulse,spo2,temp_c,weight_kg,height_cm) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT (consultation_id) DO UPDATE SET bp_sys=$2,bp_dia=$3,pulse=$4,spo2=$5,temp_c=$6,weight_kg=$7,height_cm=$8`,
        [id, v.bp_sys, v.bp_dia, v.pulse, v.spo2, v.temp_c, v.weight_kg, v.height_cm])
    } else await q('DELETE FROM consultation_vitals WHERE consultation_id=$1', [id])
    await q('DELETE FROM prescription_items WHERE consultation_id=$1', [id])
    for (const i of b.prescriptions)
      await q(`INSERT INTO prescription_items (consultation_id,medicine,dosage,frequency,duration,instructions) VALUES ($1,$2,$3,$4,$5,$6)`,
        [id, i.medicine, i.dosage, i.frequency, i.duration, i.instructions])
  })
  await audit(req.user.id, 'write', 'consultation', a.id)
  res.json(await consultationWithItems(a.id))
}))

// Finalize: publishes record + prescription to the patient, completes the visit, creates the invoice.
r.post('/consultations/appointment/:id/finalize', auth('doctor'), wrap(async (req, res) => {
  const a = await doctorAppt(req)
  if (!['confirmed', 'checked-in'].includes(a.status)) throw new HttpError(409, `Cannot complete a ${a.status} appointment`)
  const c = await consultationWithItems(a.id)
  if (!c) throw new HttpError(400, 'Save the consultation notes first')
  if (c.finalized_at) throw new HttpError(409, 'Consultation is already finalized')
  if (!c.diagnosis) throw new HttpError(400, 'A diagnosis is required to finalize')

  const invoiceId = await tx(async (q) => {
    // Atomic claim: only one finalize can win.
    const won = await q('UPDATE consultations SET finalized_at = now() WHERE id=$1 AND finalized_at IS NULL RETURNING id', [c.id])
    if (!won.length) throw new HttpError(409, 'Consultation is already finalized')
    await q(`UPDATE appointments SET status='completed' WHERE id=$1`, [a.id])
    const inv = await q(`INSERT INTO invoices (number,appointment_id,patient_id) VALUES ($1,$2,$3) RETURNING id`,
      ['INV-' + apptCode().slice(4), a.id, a.patient_id])
    await q(`INSERT INTO invoice_items (invoice_id,description,amount) VALUES ($1,$2,$3)`, [inv[0].id, `Consultation — ${a.doctor_name}`, a.fee])
    return inv[0].id
  })
  await audit(req.user.id, 'finalize', 'consultation', a.id)
  await notify(a.patient_id, 'record', 'Consultation notes ready', c.prescriptions.length ? 'Your prescription is available in Medical records.' : 'Your visit summary is available in Medical records.')
  await notify(a.patient_id, 'billing', 'New invoice', `An invoice for your visit with ${a.doctor_name} is ready to pay.`)
  res.json({ ok: true, invoiceId })
}))

// ---- Medical records (finalized consultations only) ----
async function loadRecords(whereSql, params) {
  const cons = await query(`
    SELECT c.id, c.appointment_id, c.patient_id, c.symptoms, c.diagnosis, c.notes, c.treatment_plan,
           to_char(c.follow_up_date,'YYYY-MM-DD') AS follow_up_date, to_char(a.date,'YYYY-MM-DD') AS date, a.code,
           du.name AS doctor_name, dep.name AS department, pu.name AS patient_name
    FROM consultations c
    JOIN appointments a ON a.id = c.appointment_id
    JOIN doctors d ON d.id = c.doctor_id JOIN users du ON du.id = d.user_id
    JOIN departments dep ON dep.id = d.department_id
    JOIN users pu ON pu.id = c.patient_id
    WHERE c.finalized_at IS NOT NULL AND ${whereSql} ORDER BY a.date DESC, c.id DESC`, params)
  if (!cons.length) return []
  const ids = cons.map((c) => Number(c.id)).join(',')
  const apptIds = cons.map((c) => Number(c.appointment_id)).join(',')
  const items = await query(`SELECT consultation_id,medicine,dosage,frequency,duration,instructions FROM prescription_items WHERE consultation_id IN (${ids}) ORDER BY id`)
  const labs = await query(`SELECT id,appointment_id,test_name,status,result_text,(file_name IS NOT NULL) AS has_file,file_name FROM lab_requests WHERE appointment_id IN (${apptIds}) ORDER BY id`)
  const vit = await query(`SELECT consultation_id, ${VITALS_COLS} FROM consultation_vitals WHERE consultation_id IN (${ids})`)
  return cons.map((c) => ({
    ...c,
    vitals: withBmi(vit.find((v) => v.consultation_id === c.id) ?? null),
    prescriptions: items.filter((i) => i.consultation_id === c.id),
    labs: labs.filter((l) => l.appointment_id === c.appointment_id),
  }))
}

r.get('/records/mine', auth('patient'), wrap(async (req, res) => {
  res.json(await loadRecords('c.patient_id = $1', [req.user.id]))
}))

// A doctor may view the history of patients they have (had) an appointment with. Every access is audited.
r.get('/records/patient/:patientId', auth('doctor'), wrap(async (req, res) => {
  const pid = Number(req.params.patientId)
  const rel = await one(`SELECT 1 AS x FROM appointments a JOIN doctors d ON d.id=a.doctor_id WHERE d.user_id=$1 AND a.patient_id=$2 LIMIT 1`, [req.user.id, pid])
  if (!rel) throw new HttpError(403, 'You have no appointment with this patient')
  await audit(req.user.id, 'read', 'patient_record', pid)
  res.json(await loadRecords('c.patient_id = $1', [pid]))
}))

export default r
