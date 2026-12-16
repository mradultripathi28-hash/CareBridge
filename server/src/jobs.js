import { register } from './queue.js'
import './messaging/outbox.js' // registers the message.send handler
import { sendReminders, audit } from './services.js'
import { query } from './db.js'
import { expireStale } from './payments/attempts.js'

// Job handlers. They must be idempotent: BullMQ retries failed jobs and may, rarely, run one twice.
// Import this file once in every entry point that enqueues or processes jobs.
register('reminders.sweep', async () => ({ appointments: await sendReminders() }))
// Optional retention: AUDIT_RETENTION_DAYS (minimum 90). Unset = keep everything. The purge itself is audited.
register('audit.purge', async () => {
  const days = Number(process.env.AUDIT_RETENTION_DAYS ?? 0)
  if (!days) return { purged: 0, skipped: 'retention not configured' }
  const gone = await query(`DELETE FROM audit_log WHERE created_at < now() - ($1 || ' days')::interval RETURNING id`, [String(days)])
  if (gone.length) await audit(null, 'audit_purged', 'audit_log', gone.length)
  return { purged: gone.length }
})
register('payments.expire', async () => ({ expired: (await expireStale()).length }))
