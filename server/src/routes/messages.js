import { Router } from 'express'
import { query, one } from '../db.js'
import { HttpError, wrap, auth } from '../util.js'
import { enqueue } from '../queue.js'
import { audit } from '../services.js'
import '../messaging/outbox.js'
import { emailConfigured, smsConfigured } from '../messaging/providers.js'

// Admin view of e-mail/SMS delivery. Shows who, what kind and what happened, never addresses, phone numbers or message text.
const r = Router()
const STATUSES = ['queued', 'sending', 'sent', 'delivered', 'bounced', 'complained', 'failed', 'skipped']

r.get('/', auth('admin'), wrap(async (req, res) => {
  const where = [], params = []
  if (req.query.status) { if (!STATUSES.includes(String(req.query.status))) throw new HttpError(400, 'Unknown status'); params.push(String(req.query.status)); where.push(`m.status=$${params.length}`) }
  if (req.query.channel) { if (!['email', 'sms'].includes(String(req.query.channel))) throw new HttpError(400, 'Unknown channel'); params.push(String(req.query.channel)); where.push(`m.channel=$${params.length}`) }
  const page = Math.max(1, Number(req.query.page) || 1)
  params.push(50, (page - 1) * 50)
  const items = await query(`SELECT m.id, m.channel, m.category, m.template, m.status, m.skip_reason, m.provider, m.attempts, m.last_error, m.created_at, m.sent_at,
      u.name AS user_name, (m.template <> 'security') AS retryable
    FROM message_outbox m JOIN users u ON u.id=m.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY m.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params)
  const counts = Object.fromEntries((await query('SELECT status, count(*)::int AS n FROM message_outbox GROUP BY status')).map((x) => [x.status, x.n]))
  res.json({ items, counts, page, providers: { email: emailConfigured() ? 'resend' : null, sms: smsConfigured() ? 'msg91' : null } })
}))

// Re-queue a failed message. Reset links cannot be rebuilt (they are not stored): ask the user for a new link instead.
r.post('/:id/retry', auth('admin'), wrap(async (req, res) => {
  const m = await one('SELECT id, status, template FROM message_outbox WHERE id=$1', [Number(req.params.id)])
  if (!m) throw new HttpError(404, 'Message not found')
  if (m.status !== 'failed') throw new HttpError(409, 'Only failed messages can be retried')
  if (m.template === 'security') throw new HttpError(409, 'Reset links are not stored. Ask the user to request a new one.')
  await query(`UPDATE message_outbox SET status='queued', last_error=NULL, updated_at=now() WHERE id=$1 AND status='failed'`, [m.id])
  await audit(req.user.id, 'message_retry', 'message', m.id)
  await enqueue('message.send', { id: m.id }, { jobId: `msg-${m.id}-r${Date.now()}` })
  res.json({ ok: true })
}))
export default r
