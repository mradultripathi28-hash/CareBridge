import { Router } from 'express'
import { query, one } from '../db.js'
import { HttpError, wrap, auth } from '../util.js'
import { getPrefs } from '../messaging/outbox.js'
import { emailConfigured, smsConfigured, normalizePhone } from '../messaging/providers.js'
import { audit } from '../services.js'
import { pushPublicKey, validEndpoint } from '../messaging/push.js'

const r = Router()
r.use(auth())

r.get('/', wrap(async (req, res) => {
  const items = await query(`SELECT id,type,title,body,read,created_at FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 50`, [req.user.id])
  const [{ n }] = await query(`SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND NOT read`, [req.user.id])
  res.json({ unread: n, items })
}))

const prefsView = async (userId) => {
  const p = await getPrefs(userId)
  const u = await one('SELECT phone FROM users WHERE id=$1', [userId])
  return {
    email: p.email_enabled && !p.email_suppressed, emailSuppressed: p.email_suppressed ?? null,
    sms: p.sms_enabled, smsConsentAt: p.sms_consent_at, hasPhone: Boolean(normalizePhone(u?.phone)),
    emailAvailable: emailConfigured(), smsAvailable: smsConfigured(),
  }
}
r.get('/preferences', wrap(async (req, res) => res.json(await prefsView(req.user.id))))

// SMS is opt-in: turning it on records the time of consent and needs a valid phone number on the profile.
// Security e-mail (password reset) is always sent and is not controlled here.
r.put('/preferences', wrap(async (req, res) => {
  const { email, sms } = req.body ?? {}
  if ((email !== undefined && typeof email !== 'boolean') || (sms !== undefined && typeof sms !== 'boolean')) throw new HttpError(400, 'email and sms must be true or false')
  const cur = await getPrefs(req.user.id)
  if (email === true && cur.email_suppressed) throw new HttpError(409, 'Your e-mail address was reported as undeliverable. Ask the clinic to check it.')
  if (sms === true && !cur.sms_enabled) {
    const u = await one('SELECT phone FROM users WHERE id=$1', [req.user.id])
    if (!normalizePhone(u?.phone)) throw new HttpError(400, 'Add a valid mobile number to your profile first')
  }
  const newConsent = sms === true && !cur.sms_enabled
  await query(`INSERT INTO notification_preferences (user_id, email_enabled, sms_enabled, sms_consent_at) VALUES ($1,$2,$3, CASE WHEN $4 THEN now() ELSE NULL END)
               ON CONFLICT (user_id) DO UPDATE SET email_enabled=$2, sms_enabled=$3,
               sms_consent_at=CASE WHEN $4 THEN now() ELSE notification_preferences.sms_consent_at END, updated_at=now()`,
    [req.user.id, email ?? cur.email_enabled, sms ?? cur.sms_enabled, newConsent])
  if (newConsent) await audit(req.user.id, 'consent_sms_granted', 'user', req.user.id)
  if (sms === false && cur.sms_enabled) await audit(req.user.id, 'consent_sms_revoked', 'user', req.user.id)
  res.json(await prefsView(req.user.id))
}))

// Browser push: the public key lets this browser subscribe; a subscription belongs to whoever is signed in on it.
r.get('/push/key', (req, res) => res.json({ key: pushPublicKey() }))

r.post('/push/subscribe', wrap(async (req, res) => {
  if (!pushPublicKey()) throw new HttpError(409, 'Push notifications are not enabled on this site yet')
  const { endpoint, keys } = req.body ?? {}
  const token = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{10,200}={0,2}$/.test(v)
  if (typeof endpoint !== 'string' || !validEndpoint(endpoint) || !token(keys?.p256dh) || !token(keys?.auth)) throw new HttpError(400, 'Unsupported push subscription')
  await query(`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1,$2,$3,$4)
               ON CONFLICT (endpoint) DO UPDATE SET user_id=$1, p256dh=$3, auth=$4`, [req.user.id, endpoint, keys.p256dh, keys.auth])
  // keep the newest ten devices per person
  await query(`DELETE FROM push_subscriptions WHERE user_id=$1 AND id NOT IN (SELECT id FROM push_subscriptions WHERE user_id=$1 ORDER BY id DESC LIMIT 10)`, [req.user.id])
  res.status(201).json({ ok: true })
}))

r.post('/push/unsubscribe', wrap(async (req, res) => {
  await query('DELETE FROM push_subscriptions WHERE endpoint=$1 AND user_id=$2', [String(req.body?.endpoint ?? ''), req.user.id])
  res.json({ ok: true })
}))

r.post('/read-all', wrap(async (req, res) => {
  await query('UPDATE notifications SET read=true WHERE user_id=$1 AND NOT read', [req.user.id])
  res.json({ ok: true })
}))

// Scoped by user_id so one user cannot mark another's notification.
r.patch('/:id/read', wrap(async (req, res) => {
  await query('UPDATE notifications SET read=true WHERE id=$1 AND user_id=$2', [Number(req.params.id), req.user.id])
  res.json({ ok: true })
}))

export default r
