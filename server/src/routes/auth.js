import { Router } from 'express'
import bcrypt from 'bcryptjs'
import { createHash } from 'node:crypto'
import { one, query, tx } from '../db.js'
import { cleanListing } from '../listing.js'
import { HttpError, wrap, signToken, auth, JWT_SECRET } from '../util.js'
import { rateLimit, loginGuard } from '../security.js'
import { audit, notify, sendResetLink } from '../services.js'
import { PURPOSES } from '../consent.js'
import jwt from 'jsonwebtoken'
import { mfaInfo } from '../mfa.js'

const r = Router()
const guard = loginGuard()
const authLimit = rateLimit({ name: 'auth', windowMs: 60 * 1000, max: Number(process.env.AUTH_RATE_MAX ?? 20) })
const resetLimit = rateLimit({ name: 'reset', windowMs: 60 * 60 * 1000, max: 5, message: 'Too many reset requests. Try again later.' })
const sha = (s) => createHash('sha256').update(s).digest('hex')
const checkPassword = (p) => {
  const s = String(p ?? '')
  if (s.length < 8) throw new HttpError(400, 'Password must be at least 8 characters')
  if (s.length > 72) throw new HttpError(400, 'Password must be at most 72 characters')
  if (!/[a-zA-Z]/.test(s) || !/\d/.test(s)) throw new HttpError(400, 'Password needs at least one letter and one number')
}
export const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role, abha_number: u.abha_number, abha_address: u.abha_address })

// Public registration here always creates a patient. Doctors apply at /register-doctor; staff and admins are created by admins.
r.post('/register', authLimit, wrap(async (req, res) => {
  const { name, email, phone, password } = req.body ?? {}
  if (!name?.trim() || !/^\S+@\S+\.\S+$/.test(email ?? '')) throw new HttpError(400, 'Name and a valid email are required')
  checkPassword(password)
  const exists = await one('SELECT id FROM users WHERE email = $1', [email.toLowerCase()])
  if (exists) throw new HttpError(409, 'An account with this email already exists')
  const hash = await bcrypt.hash(password, 10)
  const [u] = await query(
    `INSERT INTO users (name,email,phone,password_hash,role) VALUES ($1,$2,$3,$4,'patient') RETURNING *`,
    [name.trim(), email.toLowerCase(), phone ?? null, hash])
  if (req.body?.consent === true) await query(`INSERT INTO consents (user_id, purpose, version, granted) VALUES ($1,'privacy_notice',$2,true)`, [u.id, PURPOSES.privacy_notice.version])
  res.status(201).json({ token: signToken(u), user: publicUser(u) })
}))

// Doctor self sign-up. The account can sign in at once, but it is not listed or bookable until an administrator
// has checked the registration details and approved it. Those details are NOT verified automatically.
r.post('/register-doctor', authLimit, wrap(async (req, res) => {
  const b = req.body ?? {}
  const name = String(b.name ?? '').trim()
  const email = String(b.email ?? '').toLowerCase()
  if (!name || name.length > 100 || !/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, 'Name and a valid email are required')
  if (!/^[0-9+\-\s]{7,20}$/.test(String(b.phone ?? ''))) throw new HttpError(400, 'Enter a valid phone number')
  checkPassword(b.password)
  if (b.consent !== true) throw new HttpError(400, 'Please accept the declaration to continue')
  const f = await cleanListing(b)
  if (await one('SELECT id FROM users WHERE email = $1', [email])) throw new HttpError(409, 'An account with this email already exists')
  const hash = await bcrypt.hash(b.password, 10)
  const u = await tx(async (q) => {
    const [u] = await q(`INSERT INTO users (name,email,phone,password_hash,role) VALUES ($1,$2,$3,$4,'doctor') RETURNING *`,
      [/^dr\.?\s/i.test(name) ? name : `Dr. ${name}`, email, String(b.phone).trim(), hash])
    const [d] = await q(`INSERT INTO doctors (user_id,department_id,speciality,qualification,registration_number,registration_council,bio,fee,experience_years,video_enabled,active,approval)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false,'pending') RETURNING id`,
      [u.id, f.department_id, f.speciality, f.qualification, f.registration_number, f.registration_council, f.bio, f.fee, f.experience_years, f.video_enabled])
    // Same starting hours as an administrator-added doctor; editable from the dashboard.
    for (const wd of [1, 2, 3, 4, 5])
      await q(`INSERT INTO availability (doctor_id,weekday,start_time,end_time,slot_minutes) VALUES ($1,$2,'09:00','13:00',30)`, [d.id, wd])
    await q(`INSERT INTO consents (user_id, purpose, version, granted) VALUES ($1,'privacy_notice',$2,true)`, [u.id, PURPOSES.privacy_notice.version])
    return u
  })
  await audit(u.id, 'doctor_applied', 'user', u.id)
  for (const a of await query(`SELECT id FROM users WHERE role='admin' AND active`))
    await notify(a.id, 'request', 'New doctor application', `${u.name} applied to be listed. Review it under Doctors.`)
  res.status(201).json({ token: signToken(u), user: publicUser(u) })
}))

r.post('/login', authLimit, wrap(async (req, res) => {
  const { email, password } = req.body ?? {}
  await guard.check(req.ip, email)
  const u = await one('SELECT * FROM users WHERE email = $1', [String(email ?? '').toLowerCase()])
  // Same message for unknown user / wrong password.
  if (!u || !(await bcrypt.compare(String(password ?? ''), u.password_hash))) {
    await guard.fail(req.ip, email)
    if (u) await audit(u.id, 'login_failed', 'user', u.id)
    throw new HttpError(401, 'Invalid email or password')
  }
  if (!u.active) throw new HttpError(403, 'This account has been deactivated. Contact the clinic.')
  const mfa = await mfaInfo(u)
  if (mfa.enabled) {
    // Password was right; the second step finishes the sign-in. The failure counter is cleared only after that step.
    await audit(u.id, 'login_password_ok', 'user', u.id)
    return res.json({ mfaRequired: true, mfaToken: jwt.sign({ id: u.id, purpose: 'mfa' }, JWT_SECRET, { expiresIn: '5m' }) })
  }
  await guard.ok(req.ip, email)
  await audit(u.id, 'login', 'user', u.id)
  res.json({ token: signToken(u), user: { ...publicUser(u), mfa } })
}))

r.get('/me', auth(), wrap(async (req, res) => {
  const u = await one('SELECT * FROM users WHERE id = $1', [req.user.id])
  if (!u) throw new HttpError(401, 'Account no longer exists')
  res.json({ user: { ...publicUser(u), mfa: await mfaInfo(u) } })
}))

// Patient profile. ABHA fields are format-checked and stored only; they are NOT verified with ABDM.
r.put('/profile', auth('patient'), wrap(async (req, res) => {
  const { phone } = req.body ?? {}
  const digits = String(req.body?.abha_number ?? '').replace(/[\s-]/g, '')
  const address = String(req.body?.abha_address ?? '').trim().toLowerCase()
  if (digits && !/^\d{14}$/.test(digits)) throw new HttpError(400, 'ABHA number must be 14 digits')
  if (address && !/^[a-z0-9._]{4,32}@[a-z]{2,10}$/.test(address)) throw new HttpError(400, 'ABHA address looks like username@abdm')
  if (phone && !/^[0-9+\-\s]{7,20}$/.test(String(phone))) throw new HttpError(400, 'Enter a valid phone number')
  const abha = digits ? `${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6, 10)}-${digits.slice(10)}` : null
  const [u] = await query('UPDATE users SET phone=$1, abha_number=$2, abha_address=$3 WHERE id=$4 RETURNING *', [phone || null, abha, address || null, req.user.id])
  res.json({ user: publicUser(u) })
}))

// Forgot password: always the same response, so it cannot be used to discover which emails have accounts.
r.post('/forgot-password', resetLimit, wrap(async (req, res) => {
  const email = String(req.body?.email ?? '').toLowerCase().trim()
  const u = email ? await one('SELECT id, email, name FROM users WHERE email = $1', [email]) : null
  if (u) {
    await sendResetLink(u)
    await audit(u.id, 'password_reset_requested', 'user', u.id)
  }
  res.json({ ok: true, message: 'If an account exists for that email, a reset link has been sent.' })
}))

r.post('/reset-password', authLimit, wrap(async (req, res) => {
  const { token, password } = req.body ?? {}
  checkPassword(password)
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) throw new HttpError(400, 'This reset link is invalid or has expired')
  const hash = await bcrypt.hash(password, 10)
  // Claim the token atomically so it can be used exactly once.
  const claimed = await one(`UPDATE password_resets SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING user_id`, [sha(token)])
  if (!claimed) throw new HttpError(400, 'This reset link is invalid or has expired')
  await query('UPDATE users SET password_hash = $1, password_changed_at = now() WHERE id = $2', [hash, claimed.user_id])
  await audit(claimed.user_id, 'password_reset', 'user', claimed.user_id)
  res.json({ ok: true })
}))

// Change password while signed in. Signs out every other session by moving password_changed_at forward.
r.post('/change-password', authLimit, auth(), wrap(async (req, res) => {
  const { current, password } = req.body ?? {}
  checkPassword(password)
  const u = await one('SELECT * FROM users WHERE id = $1', [req.user.id])
  if (!(await bcrypt.compare(String(current ?? ''), u.password_hash))) throw new HttpError(400, 'Current password is incorrect')
  const hash = await bcrypt.hash(password, 10)
  await query('UPDATE users SET password_hash = $1, password_changed_at = now() WHERE id = $2', [hash, u.id])
  await audit(u.id, 'password_changed', 'user', u.id)
  const fresh = await one('SELECT * FROM users WHERE id = $1', [u.id])
  res.json({ ok: true, token: signToken(fresh) })
}))

export default r
