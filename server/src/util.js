import jwt from 'jsonwebtoken'
import { one } from './db.js'
import { JWT_SECRET } from './config.js'
import { isRequiredFor } from './mfa.js'

export { JWT_SECRET }

export class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; if (code) this.code = code }
}

export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)

export const signToken = (u) => jwt.sign({ id: u.id, role: u.role }, JWT_SECRET, { expiresIn: '8h' })

// Role-based access control middleware. auth() = any signed-in user.
// The role is re-read from the database on every request, so deleted accounts, role changes and
// password changes/resets take effect immediately (tokens issued before a password change are rejected).
export function auth(...roles) {
  return async (req, _res, next) => {
    try {
      const h = req.headers.authorization ?? ''
      if (!h.startsWith('Bearer ')) throw new HttpError(401, 'Not signed in')
      let claims
      try { claims = jwt.verify(h.slice(7), JWT_SECRET) } catch { throw new HttpError(401, 'Session expired, please sign in again') }
      if (claims.purpose) throw new HttpError(401, 'Session expired, please sign in again') // e.g. the half-finished two-step token
      const u = await one('SELECT id, role, active, floor(extract(epoch from password_changed_at))::bigint AS pca FROM users WHERE id = $1', [claims.id])
      if (!u || !u.active || (u.pca && claims.iat < Number(u.pca))) throw new HttpError(401, 'Session expired, please sign in again')
      req.user = { id: u.id, role: u.role }
      // A role that must use two-step sign-in may not use anything but the sign-in/setup endpoints until it has set it up.
      if (isRequiredFor(u.role) && !req.originalUrl.startsWith('/api/auth/') && !(await one('SELECT 1 AS x FROM user_mfa WHERE user_id=$1 AND enabled', [u.id])))
        throw new HttpError(403, 'Set up two-step sign-in to continue', 'mfa_setup_required')
      if (roles.length && !roles.includes(u.role)) throw new HttpError(403, 'Not allowed')
      next()
    } catch (e) { next(e) }
  }
}

export const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s ?? '') && !Number.isNaN(Date.parse(s))
export const isTime = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s ?? '')
export const weekdayOf = (dateStr) => new Date(dateStr + 'T00:00:00Z').getUTCDay()
export const todayStr = () => new Date().toISOString().slice(0, 10)

export function genSlots(start, end, step) {
  const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
  const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  const out = []
  for (let m = toMin(start); m + step <= toMin(end); m += step) out.push(fmt(m))
  return out
}

export const apptCode = () => 'APT-' + Math.random().toString(36).slice(2, 8).toUpperCase()

// Shared SELECT for appointments with joined names.
export const APPT_SELECT = `
  SELECT a.id, a.code, to_char(a.date,'YYYY-MM-DD') AS date, a.start_time, a.status, a.reason, a.consult_mode, a.token_no, a.checked_in_at, a.called_at,
         a.patient_id, p.name AS patient_name, p.phone AS patient_phone,
         a.doctor_id, d.user_id AS doctor_user_id, du.name AS doctor_name, d.speciality, dep.name AS department, d.fee
  FROM appointments a
  JOIN users p ON p.id = a.patient_id
  JOIN doctors d ON d.id = a.doctor_id
  JOIN users du ON du.id = d.user_id
  JOIN departments dep ON dep.id = d.department_id`

// A request-supplied id as a positive integer, or 0 (which matches no row). Stops NaN or junk reaching a query as a 500.
export const toId = (v) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0 }
