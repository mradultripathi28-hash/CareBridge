import { createHash, randomBytes } from 'node:crypto'
import { query, one } from './db.js'
import { requestContext, auditIp } from './context.js'
import { appendAudit } from './auditchain.js'
import { dispatch, CATEGORY } from './messaging/outbox.js'
import { emailConfigured } from './messaging/providers.js'
import { sendPush } from './messaging/push.js'

// ---- Notifications: always stored in-app; e-mail/SMS go through the outbox (src/messaging/outbox.js). ----
// Transactional security e-mail (password reset / staff invite). The default implementation queues it through the
// outbox; the link travels only in the job data, never in the database. Tests replace this function.
// Without a configured e-mail provider nothing is sent, and the link is only printed when NOTIFY_LOG=1 (dev).
export const mailer = {
  async send(to, subject, text) {
    const u = await one('SELECT id FROM users WHERE lower(email)=lower($1)', [to])
    if (!u) return
    if (!emailConfigured() && process.env.NOTIFY_LOG === '1') console.log(`[mail -> ${to}] ${subject}\n${text}`)
    await dispatch({ userId: u.id, category: 'security', security: { subject, text } })
  },
}

// Issues a single-use reset link (30 min; invites get 3 days). Only the SHA-256 of the token is stored.
export async function sendResetLink(u, { invite = false } = {}) {
  const token = randomBytes(32).toString('hex')
  await query('DELETE FROM password_resets WHERE user_id = $1 AND used_at IS NULL', [u.id])
  await query(`INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1,$2, now() + $3::interval)`,
    [u.id, createHash('sha256').update(token).digest('hex'), invite ? '3 days' : '30 minutes'])
  const origin = process.env.CLIENT_ORIGIN ?? 'http://localhost:5173'
  const link = `${origin}/reset-password?token=${token}`
  await mailer.send(u.email, invite ? (u.role === 'patient' ? 'Your CareBridge account' : 'Your CareBridge staff account') : 'Reset your CareBridge password',
    invite
      ? `Hello ${u.name},\n\nAn account was created for you. Choose your password within 3 days:\n${link}`
      : `Hello ${u.name},\n\nUse this link within 30 minutes to choose a new password:\n${link}\n\nIf you did not ask for this, ignore this email.`)
}

// opts: { dedupeKey } so a retried caller cannot message twice; { sms: { template, vars } } to also text (opt-in users only).
export async function notify(userId, type, title, body = '', opts = {}) {
  if (!userId) return
  try {
    await query(`INSERT INTO notifications (user_id,type,title,body) VALUES ($1,$2,$3,$4)`, [userId, type, title, body])
    await dispatch({ userId, category: CATEGORY[type] ?? 'general', title, body, sms: opts.sms, dedupeKey: opts.dedupeKey })
    await sendPush(userId, title)
  } catch (e) {
    // A notification failure must never break the user's action.
    console.error('notify failed:', e.message)
  }
}

export const audit = (userId, action, entity, entityId) => {
  const ctx = requestContext.getStore() // set per HTTP request; absent for background jobs
  return appendAudit({ user_id: userId, action, entity, entity_id: entityId ?? null, request_id: ctx?.requestId ?? null, ip: auditIp(ctx?.ip) })
    .catch((e) => console.error('audit failed:', e.message))
}

// ---- Payment provider abstraction. ----
// "mock" simulates a gateway in test mode. To go live, add a provider (e.g. Razorpay) with the same
// charge() contract and select it via PAYMENT_PROVIDER. Never handle raw card data in this app.
const providers = {
  mock: {
    name: 'mock',
    async charge({ amount, reference }) {
      return { ok: true, txnId: `MOCK-${reference}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`, amount }
    },
  },
}
export function paymentProvider() {
  const p = providers[process.env.PAYMENT_PROVIDER ?? 'mock']
  if (!p) throw new Error('Unknown PAYMENT_PROVIDER')
  return p
}

// ---- Appointment reminders (idempotent via reminder_sent). ----
export async function sendReminders(now = new Date()) {
  const t = new Date(now); t.setUTCDate(t.getUTCDate() + 1)
  const tomorrow = t.toISOString().slice(0, 10)
  const rows = await query(`
    SELECT a.id, a.patient_id, a.start_time, du.name AS doctor_name
    FROM appointments a JOIN doctors d ON d.id = a.doctor_id JOIN users du ON du.id = d.user_id
    WHERE a.date = $1 AND a.status IN ('pending','confirmed') AND NOT a.reminder_sent`, [tomorrow])
  for (const a of rows) {
    // Claim first so concurrent runs cannot double-send.
    const claimed = await query(`UPDATE appointments SET reminder_sent = true WHERE id=$1 AND NOT reminder_sent RETURNING id`, [a.id])
    if (claimed.length) await notify(a.patient_id, 'reminder', 'Appointment tomorrow', `You have an appointment with ${a.doctor_name} tomorrow at ${a.start_time}.`,
      { dedupeKey: `reminder-${a.id}`, sms: { template: 'reminder', vars: [a.doctor_name, a.start_time] } })
  }
  return rows.length
}
