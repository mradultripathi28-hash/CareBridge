// A doctor's application to be listed: the fields they fill in at sign-up and can correct until approved.
import { one } from './db.js'
import { HttpError, toId } from './util.js'

export async function cleanListing(b) {
  const text = (k, label, max, required = true) => {
    const v = String(b?.[k] ?? '').trim()
    if (required && !v) throw new HttpError(400, `${label} is required`)
    if (v.length > max) throw new HttpError(400, `${label} is too long (max ${max} characters)`)
    return v
  }
  const out = {
    speciality: text('speciality', 'Speciality', 100),
    qualification: text('qualification', 'Qualification', 100),
    registration_number: text('registration_number', 'Medical registration number', 40),
    registration_council: text('registration_council', 'Medical council', 100),
    bio: text('bio', 'Bio', 1000, false),
    experience_years: Number(b?.experience_years ?? 0),
    fee: Number(b?.fee),
    department_id: toId(b?.department_id),
    video_enabled: b?.video_enabled === true,
  }
  if (!Number.isInteger(out.experience_years) || out.experience_years < 0 || out.experience_years > 70) throw new HttpError(400, 'Years of experience should be a whole number from 0 to 70')
  if (b?.fee === '' || !Number.isInteger(out.fee) || out.fee < 0 || out.fee > 100000) throw new HttpError(400, 'Consultation fee should be a whole number from 0 to 100000')
  if (!(await one('SELECT 1 AS x FROM departments WHERE id=$1', [out.department_id]))) throw new HttpError(400, 'Choose a department')
  return out
}
