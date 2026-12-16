import { UnrecoverableError } from 'bullmq'
import { query, one } from '../db.js'
import { enqueue, register } from '../queue.js'
import { resend, msg91, emailConfigured, smsConfigured, smsTemplateId, normalizePhone } from './providers.js'
import { notificationEmail, securityEmail } from './templates.js'

// Every e-mail/SMS goes through message_outbox: one row per message and channel, with status, attempts, errors and the
// provider's message id. The row never stores an address or the text of a security mail (reset links).
//   queued -> sending -> sent -> delivered | bounced | complained       failed (gave up)      skipped (not sent, with reason)
// Preferences: e-mail is on unless the user turns it off; SMS is OFF until the user opts in (consent time recorded).
// Account-security e-mail ignores the e-mail preference (but not a hard bounce).
export const CATEGORY = { reminder: 'reminder', billing: 'billing', claim: 'claim' }

export async function getPrefs(userId) {
  return (await one('SELECT * FROM notification_preferences WHERE user_id=$1', [userId]))
    ?? { user_id: userId, email_enabled: true, sms_enabled: false, sms_consent_at: null, email_suppressed: null }
}

async function addRow({ userId, channel, category, template, status = 'queued', skip, payload, dedupeKey }) {
  const rows = await query(
    `INSERT INTO message_outbox (user_id,channel,category,template,status,skip_reason,payload,dedupe_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id,status`,
    [userId, channel, category, template, status, skip ?? null, payload ? JSON.stringify(payload) : null, dedupeKey ? `${dedupeKey}:${channel}` : null])
  return rows[0] ?? null // null: the same dedupe key was already used
}

// Decides what to do for one user and message, records it, and queues the sends. Never throws for a skipped channel.
//   title/body       text for the notification e-mail (and the in-app text it mirrors)
//   sms              { template: 'reminder'|'billing', vars: [..] } to also text the user (only with consent)
//   security         { subject, text } for reset/invite mail (kept out of the database)
export async function dispatch({ userId, category = 'general', title, body, sms, security, dedupeKey }) {
  const user = await one('SELECT id, email, phone FROM users WHERE id=$1', [userId])
  if (!user) return []
  const prefs = await getPrefs(userId)
  const out = []
  const queue = async (channel, template, payload) => {
    const row = await addRow({ userId, channel, category, template, payload, dedupeKey })
    if (!row) return out.push({ channel, duplicate: true })
    await enqueue('message.send', security ? { id: row.id, secret: security } : { id: row.id },
      security ? { jobId: `msg-${row.id}`, removeOnComplete: true, removeOnFail: { age: 3600 } } : { jobId: `msg-${row.id}` })
    out.push({ channel, id: row.id, status: 'queued' })
  }
  const skip = async (channel, template, reason) => {
    const row = await addRow({ userId, channel, category, template, status: 'skipped', skip: reason, dedupeKey })
    out.push({ channel, id: row?.id, status: 'skipped', reason })
  }

  // ---- e-mail ----
  const template = security ? 'security' : 'notification'
  if (!user.email) await skip('email', template, 'no_address')
  else if (!emailConfigured()) {
    if (process.env.NOTIFY_LOG === '1' && !security) console.log(`[email -> user ${userId}] ${title}`)
    await skip('email', template, 'provider_not_configured')
  } else if (prefs.email_suppressed) await skip('email', template, 'suppressed_' + prefs.email_suppressed)
  else if (!security && !prefs.email_enabled) await skip('email', template, 'opted_out')
  else await queue('email', template, security ? null : { title, body })

  // ---- SMS (opt-in only, never for security mail) ----
  if (sms && !security) {
    if (!smsConfigured()) await skip('sms', sms.template, 'provider_not_configured')
    else if (!smsTemplateId(sms.template)) await skip('sms', sms.template, 'no_sms_template')
    else if (!prefs.sms_enabled) await skip('sms', sms.template, 'no_consent')
    else if (!normalizePhone(user.phone)) await skip('sms', sms.template, 'no_valid_phone')
    else await queue('sms', sms.template, { vars: sms.vars })
  }
  return out
}

const final = (job) => (job?.attemptsMade ?? 0) + 1 >= (job?.opts?.attempts ?? 1)

async function sendOne({ id, secret }, job) {
  // Claim the row; if another worker has it (or it is finished) there is nothing to do. A crashed "sending" row is reclaimed after 5 minutes.
  const [row] = await query(
    `UPDATE message_outbox SET status='sending', attempts=attempts+1, updated_at=now()
     WHERE id=$1 AND (status='queued' OR (status='sending' AND updated_at < now() - interval '5 minutes')) RETURNING *`, [id])
  if (!row) return { noop: true }
  const stop = async (status, reason) => { await query(`UPDATE message_outbox SET status=$2, skip_reason=$3, updated_at=now() WHERE id=$1`, [id, status, reason]); return { [status]: reason } }
  try {
    const user = await one('SELECT email, phone FROM users WHERE id=$1', [row.user_id])
    const prefs = await getPrefs(row.user_id) // re-checked now: the user may have opted out while the job waited
    let result, provider
    if (row.channel === 'email') {
      if (!user?.email) return stop('skipped', 'no_address')
      if (prefs.email_suppressed) return stop('skipped', 'suppressed_' + prefs.email_suppressed)
      if (row.template !== 'security' && !prefs.email_enabled) return stop('skipped', 'opted_out')
      if (!emailConfigured()) return stop('skipped', 'provider_not_configured')
      const msg = row.template === 'security'
        ? (secret ? securityEmail(secret) : null)
        : notificationEmail(row.payload ?? {})
      if (!msg) return stop('failed', 'content_unavailable') // a security mail cannot be rebuilt: ask for a new link instead
      provider = 'resend'; result = await resend.send({ to: user.email, ...msg, idempotencyKey: `carebridge-msg-${id}` })
    } else {
      if (!prefs.sms_enabled) return stop('skipped', 'no_consent')
      const to = normalizePhone(user?.phone)
      if (!to) return stop('skipped', 'no_valid_phone')
      if (!smsConfigured()) return stop('skipped', 'provider_not_configured')
      provider = 'msg91'; result = await msg91.send({ to, templateId: smsTemplateId(row.template), vars: row.payload?.vars ?? [] })
    }
    await query(`UPDATE message_outbox SET status='sent', provider=$2, provider_message_id=$3, last_error=NULL, sent_at=now(), updated_at=now() WHERE id=$1`, [id, provider, result.providerId])
    return { sent: true }
  } catch (e) {
    const retry = e.retryable !== false && !final(job)
    await query(`UPDATE message_outbox SET status=$2, last_error=$3, updated_at=now() WHERE id=$1`, [id, retry ? 'queued' : 'failed', String(e.message).slice(0, 200)])
    if (retry) throw e // BullMQ retries with backoff
    console.error(`message ${id} (${row.channel}) failed: ${String(e.message).slice(0, 100)}`)
    throw new UnrecoverableError(String(e.message).slice(0, 200))
  }
}
register('message.send', sendOne)

// Delivery events from the provider (Resend webhook). Never downgrades a bounce to delivered.
export async function applyDelivery(providerId, event) {
  const [row] = await query('SELECT id, user_id, status FROM message_outbox WHERE provider_message_id=$1', [providerId])
  if (!row) return { outcome: 'unknown_message' }
  if (event === 'delivered') {
    await query(`UPDATE message_outbox SET status='delivered', delivered_at=now(), updated_at=now() WHERE id=$1 AND status IN ('queued','sending','sent')`, [row.id])
  } else if (event === 'bounced' || event === 'complained') {
    await query(`UPDATE message_outbox SET status=$2, updated_at=now() WHERE id=$1`, [row.id, event])
    await query(`INSERT INTO notification_preferences (user_id, email_suppressed) VALUES ($1,$2)
                 ON CONFLICT (user_id) DO UPDATE SET email_suppressed=$2, updated_at=now()`, [row.user_id, event]) // stop mailing a bad or complaining address
  } else return { outcome: 'ignored' }
  return { outcome: event }
}
