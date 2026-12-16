import { register } from './queue.js'
import './messaging/outbox.js' // registers the message.send handler
import { sendReminders } from './services.js'
import { expireStale } from './payments/attempts.js'

// Job handlers. They must be idempotent: BullMQ retries failed jobs and may, rarely, run one twice.
// Import this file once in every entry point that enqueues or processes jobs.
register('reminders.sweep', async () => ({ appointments: await sendReminders() }))
register('payments.expire', async () => ({ expired: (await expireStale()).length }))
