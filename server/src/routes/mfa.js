import { Router } from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { one, query } from '../db.js'
import { HttpError, wrap, auth, signToken, JWT_SECRET } from '../util.js'
import { rateLimit, loginGuard } from '../security.js'
import { audit } from '../services.js'
import { newSecret, verifyTotp, seal, open, newRecoveryCodes, useRecoveryCode, mfaInfo, isRequiredFor } from '../mfa.js'

const r = Router()
const guard = loginGuard()
const limit = rateLimit({ name: 'mfa', windowMs: 60 * 1000, max: Number(process.env.AUTH_RATE_MAX ?? 20) })
const ISSUER = 'CareBridge'

const uri = (email, secret) => `otpauth://totp/${encodeURIComponent(ISSUER)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(ISSUER)}&algorithm=SHA1&digits=6&period=30`
const needPassword = async (userId, password) => {
  const u = await one('SELECT * FROM users WHERE id=$1', [userId])
  if (!(await bcrypt.compare(String(password ?? ''), u.password_hash))) throw new HttpError(400, 'Password is incorrect')
  return u
}

// Checks a 6-digit code (or a recovery code) for a user whose MFA is enabled. Counts failures against the sign-in lockout.
export async function checkSecondFactor(u, { code, recoveryCode }, ip) {
  await guard.check(ip, u.email)
  const row = await one('SELECT secret_enc, last_step FROM user_mfa WHERE user_id=$1 AND enabled', [u.id])
  if (!row) throw new HttpError(400, 'Two-step sign-in is not set up')
  let ok = false, how = 'code'
  if (recoveryCode) { how = 'recovery'; ok = await useRecoveryCode(u.id, recoveryCode) }
  else {
    const step = verifyTotp(open(row.secret_enc), code, row.last_step)
    if (step !== null) {
      // claim the step atomically so the same code cannot be used twice, even by two requests at once
      ok = (await query('UPDATE user_mfa SET last_step=$1 WHERE user_id=$2 AND last_step < $1 RETURNING user_id', [step, u.id])).length === 1
    }
  }
  if (!ok) { await guard.fail(ip, u.email); await audit(u.id, 'mfa_failed', 'user', u.id); throw new HttpError(401, recoveryCode ? 'That recovery code is not valid' : 'That code is not correct or was already used') }
  await guard.ok(ip, u.email)
  if (how === 'recovery') await audit(u.id, 'mfa_recovery_used', 'user', u.id)
  return how
}

r.get('/', auth(), wrap(async (req, res) => {
  res.json(await mfaInfo(req.user))
}))

// Step 1 of turning it on: re-check the password, create a pending secret (not active until a code is confirmed).
r.post('/setup', limit, auth(), wrap(async (req, res) => {
  const u = await needPassword(req.user.id, req.body?.password)
  if ((await one('SELECT enabled FROM user_mfa WHERE user_id=$1', [u.id]))?.enabled) throw new HttpError(409, 'Two-step sign-in is already on')
  const secret = newSecret()
  await query(`INSERT INTO user_mfa (user_id, secret_enc, enabled, last_step) VALUES ($1,$2,false,0) ON CONFLICT (user_id) DO UPDATE SET secret_enc=$2, enabled=false, last_step=0`, [u.id, seal(secret)])
  res.json({ secret, otpauth: uri(u.email, secret), issuer: ISSUER })
}))

// Step 2: confirm with a code from the app. Returns the recovery codes (shown once) and a fresh token.
r.post('/enable', limit, auth(), wrap(async (req, res) => {
  const row = await one('SELECT secret_enc, enabled FROM user_mfa WHERE user_id=$1', [req.user.id])
  if (!row || row.enabled) throw new HttpError(409, 'Start the setup first')
  const step = verifyTotp(open(row.secret_enc), req.body?.code, 0)
  if (step === null) throw new HttpError(400, 'That code is not correct. Check the time on your phone and try again.')
  await query('UPDATE user_mfa SET enabled=true, enabled_at=now(), last_step=$1 WHERE user_id=$2', [step, req.user.id])
  const recoveryCodes = await newRecoveryCodes(req.user.id)
  await audit(req.user.id, 'mfa_enabled', 'user', req.user.id)
  const u = await one('SELECT * FROM users WHERE id=$1', [req.user.id])
  res.json({ ok: true, recoveryCodes, token: signToken(u) })
}))

r.post('/disable', limit, auth(), wrap(async (req, res) => {
  const u = await needPassword(req.user.id, req.body?.password)
  if (isRequiredFor(u.role)) throw new HttpError(403, 'Two-step sign-in is required for your role and cannot be turned off')
  await checkSecondFactor(u, req.body ?? {}, req.ip)
  await query('DELETE FROM user_mfa WHERE user_id=$1', [u.id])
  await query('DELETE FROM mfa_recovery_codes WHERE user_id=$1', [u.id])
  await audit(u.id, 'mfa_disabled', 'user', u.id)
  res.json({ ok: true })
}))

r.post('/recovery-codes', limit, auth(), wrap(async (req, res) => {
  const u = await needPassword(req.user.id, req.body?.password)
  await checkSecondFactor(u, { code: req.body?.code }, req.ip)
  const recoveryCodes = await newRecoveryCodes(u.id)
  await audit(u.id, 'mfa_recovery_regenerated', 'user', u.id)
  res.json({ recoveryCodes })
}))

// Second step of signing in: the short-lived token from the password step plus a code (or a recovery code).
r.post('/login', limit, wrap(async (req, res) => {
  let claims
  try { claims = jwt.verify(String(req.body?.mfaToken ?? ''), JWT_SECRET) } catch { throw new HttpError(401, 'This sign-in step expired. Please sign in again.') }
  if (claims.purpose !== 'mfa') throw new HttpError(401, 'This sign-in step expired. Please sign in again.')
  const u = await one('SELECT * FROM users WHERE id=$1', [claims.id])
  if (!u || !u.active) throw new HttpError(401, 'This sign-in step expired. Please sign in again.')
  await checkSecondFactor(u, { code: req.body?.code, recoveryCode: req.body?.recoveryCode }, req.ip)
  await audit(u.id, 'login', 'user', u.id)
  const { publicUser } = await import('./auth.js')
  res.json({ token: signToken(u), user: { ...publicUser(u), mfa: await mfaInfo(u) } })
}))

export default r
