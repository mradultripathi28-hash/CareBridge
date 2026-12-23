import { query, one } from './db.js'
import { HttpError } from './util.js'

// Demographics and the health summary a doctor needs at the start of a visit, plus vitals taken during a consultation.
export const GENDERS = ['female', 'male', 'other', 'undisclosed']
export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']

const txt = (v, max, name) => {
  const s = String(v ?? '').trim()
  if (s.length > max) throw new HttpError(400, `${name} is too long (max ${max} characters)`)
  return s
}
const isoToday = () => new Date().toISOString().slice(0, 10)

export function cleanProfile(b = {}) {
  const dob = String(b.dob ?? '').trim()
  if (dob) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(Date.parse(dob))) throw new HttpError(400, 'Date of birth must be a valid date')
    if (dob > isoToday()) throw new HttpError(400, 'Date of birth cannot be in the future')
    if (dob < new Date(Date.now() - 125 * 365.25 * 864e5).toISOString().slice(0, 10)) throw new HttpError(400, 'Date of birth is not plausible')
  }
  const gender = String(b.gender ?? '').trim().toLowerCase()
  if (gender && !GENDERS.includes(gender)) throw new HttpError(400, `Gender must be one of: ${GENDERS.join(', ')}`)
  const blood = String(b.blood_group ?? '').trim().toUpperCase()
  if (blood && !BLOOD_GROUPS.includes(blood)) throw new HttpError(400, `Blood group must be one of: ${BLOOD_GROUPS.join(', ')}`)
  const ephone = String(b.emergency_phone ?? '').trim()
  if (ephone && !/^[0-9+\-\s]{7,20}$/.test(ephone)) throw new HttpError(400, 'Enter a valid emergency contact phone number')
  return {
    dob: dob || null, gender: gender || null, blood_group: blood || null,
    address: txt(b.address, 300, 'Address'), emergency_name: txt(b.emergency_name, 100, 'Emergency contact name'), emergency_phone: ephone,
    allergies: txt(b.allergies, 500, 'Allergies'), conditions: txt(b.conditions, 500, 'Medical conditions'),
  }
}

export const ageOf = (dob) => {
  if (!dob) return null
  const d = new Date(dob + 'T00:00:00Z'), n = new Date()
  let a = n.getUTCFullYear() - d.getUTCFullYear()
  if (n.getUTCMonth() < d.getUTCMonth() || (n.getUTCMonth() === d.getUTCMonth() && n.getUTCDate() < d.getUTCDate())) a--
  return a
}

const COLS = `to_char(dob,'YYYY-MM-DD') AS dob, gender, blood_group, address, emergency_name, emergency_phone, allergies, conditions, to_char(updated_at,'YYYY-MM-DD') AS updated_on`
const BLANK = { dob: null, gender: null, blood_group: null, address: '', emergency_name: '', emergency_phone: '', allergies: '', conditions: '', updated_on: null }

export async function getProfile(userId) {
  const p = (await one(`SELECT ${COLS} FROM patient_profiles WHERE user_id=$1`, [userId])) ?? BLANK
  return { ...p, age: ageOf(p.dob) }
}

export async function saveProfile(userId, data, byUserId) {
  await query(`INSERT INTO patient_profiles (user_id,dob,gender,blood_group,address,emergency_name,emergency_phone,allergies,conditions,updated_by,updated_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())
    ON CONFLICT (user_id) DO UPDATE SET dob=$2,gender=$3,blood_group=$4,address=$5,emergency_name=$6,emergency_phone=$7,allergies=$8,conditions=$9,updated_by=$10,updated_at=now()`,
    [userId, data.dob, data.gender, data.blood_group, data.address, data.emergency_name, data.emergency_phone, data.allergies, data.conditions, byUserId])
  return getProfile(userId)
}

// ---- vitals ----
const RANGES = { bp_sys: [40, 300, 'Systolic pressure'], bp_dia: [20, 200, 'Diastolic pressure'], pulse: [20, 300, 'Pulse'], spo2: [30, 100, 'Oxygen saturation'],
  temp_c: [30, 45, 'Temperature'], weight_kg: [0.3, 500, 'Weight'], height_cm: [30, 260, 'Height'] }
export function cleanVitals(v) {
  if (!v || typeof v !== 'object') return null
  const out = {}
  for (const [k, [lo, hi, label]] of Object.entries(RANGES)) {
    const raw = v[k]
    if (raw === '' || raw === null || raw === undefined) { out[k] = null; continue }
    const n = Number(raw)
    if (!Number.isFinite(n) || n < lo || n > hi) throw new HttpError(400, `${label} should be between ${lo} and ${hi}`)
    out[k] = n
  }
  if ((out.bp_sys === null) !== (out.bp_dia === null)) throw new HttpError(400, 'Enter both blood pressure numbers, or neither')
  if (out.bp_sys !== null && out.bp_sys <= out.bp_dia) throw new HttpError(400, 'Systolic pressure should be higher than diastolic')
  return Object.values(out).every((x) => x === null) ? null : out
}
export const bmi = (w, h) => (w && h ? Math.round((Number(w) / (Number(h) / 100) ** 2) * 10) / 10 : null)
export const VITALS_COLS = 'bp_sys, bp_dia, pulse, spo2, temp_c::float AS temp_c, weight_kg::float AS weight_kg, height_cm::float AS height_cm'
export const withBmi = (v) => (v ? { ...v, bmi: bmi(v.weight_kg, v.height_cm) } : null)

// ---- allergy cross-check: a plain text match against what the patient wrote. A reminder to look, not clinical decision support. ----
const NOISE = /\b(allergy|allergic|allergies|to|sensitivity|sensitive|intolerance|intolerant|reaction|history|of|and)\b/g
export function allergyTerms(allergies) {
  return String(allergies ?? '').toLowerCase().split(/[,;\n]+/).map((t) => t.replace(NOISE, ' ').replace(/\s+/g, ' ').trim()).filter((t) => t.length >= 3)
}
export function allergyHits(allergies, medicines) {
  const terms = allergyTerms(allergies)
  if (!terms.length) return []
  const hits = []
  for (const m of medicines) {
    const name = String(m).toLowerCase()
    const t = terms.find((term) => name.includes(term))
    if (t) hits.push({ medicine: m, allergy: t })
  }
  return hits
}
