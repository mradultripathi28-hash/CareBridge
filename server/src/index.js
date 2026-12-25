import 'express' // hosts such as Vercel recognise the server entry file by this import
import { assertConfig, isProd } from './config.js'
assertConfig()
const { createApp } = await import('./app.js')
const { seed, bootstrapAdmin } = await import('./seed.js')
const { sendReminders } = await import('./services.js')
const { db } = await import('./db.js')

// Demo accounts only in development, or in production when SEED_DEMO=1 is set on purpose (staging).
if (!isProd || process.env.SEED_DEMO === '1') await seed()
else if (await bootstrapAdmin().catch((e) => { console.error('Refusing to start: ' + e.message); process.exit(1) })) console.log('Created the first administrator from ADMIN_EMAIL. Remove ADMIN_PASSWORD from the environment.')


const port = Number(process.env.PORT ?? 4000)
const server = createApp().listen(port, () => console.log(`API listening on http://localhost:${port}`))

// Recurring jobs (appointment reminders, expiring stale payment attempts).
//  - With REDIS_URL: BullMQ. Run `node src/worker.js` (compose does), or set WORKER_EMBEDDED=1 to run a worker in this process.
//  - Without Redis: a simple in-process hourly timer. Fine for one server in development; NOT reliable on serverless
//    or with several instances. Set CRON_SECRET and call /api/internal/drain from a scheduler there instead.
await import('./jobs.js')
const { hasRedis, closeRedis } = await import('./redis.js')
const { createWorker, schedule, closeQueue } = await import('./queue.js')
let timer, embedded
if (hasRedis()) {
  if (process.env.WORKER_EMBEDDED === '1') { await schedule(); embedded = createWorker(); console.log('Embedded job worker started') }
  else console.log('Jobs are handled by the worker process (node src/worker.js) or /api/internal/drain')
} else {
  if (isProd) console.warn('REDIS_URL is not set: rate limits and lockouts are per instance and background jobs use an in-process timer.')
  const sweep = () => sendReminders().catch((e) => console.error('reminder sweep failed:', e.message))
  sweep()
  timer = setInterval(sweep, 60 * 60 * 1000)
  timer.unref()
}

// Graceful shutdown: stop accepting requests, let in-flight ones finish, close the database.
let closing = false
async function shutdown(sig) {
  if (closing) return
  closing = true
  console.log(`${sig} received, shutting down`)
  clearInterval(timer)
  await embedded?.close().catch(() => {})
  await closeQueue().catch(() => {}); await closeRedis().catch(() => {})
  setTimeout(() => process.exit(1), 10000).unref()
  server.close(async () => { await db.close().catch(() => {}); process.exit(0) })
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('unhandledRejection', (e) => console.error('unhandled rejection:', e))
